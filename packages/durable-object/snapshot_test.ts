// A snapshot against the store as it stood when the snapshot began, with every
// kind of write landing between its pages, and what a write meets when the
// snapshot has to give way.
import { equal, ok, test } from '@yaks/testing'
import {
  as,
  cast,
  col,
  type Driver,
  eq,
  type Expr,
  fn,
  gt,
  type Insert,
  lit,
  op,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import { system } from '@yaks/fp'
import { unseat } from '@yaks/sqlite'
import { plan, ROWID } from './copy.ts'
import { driver } from './sql.ts'
import { durable } from './testing.ts'
import {
  type Abandoned,
  type Bounds,
  expired,
  restored,
  type Snapshot,
  snapshot,
  swept,
} from './snapshot.ts'

let big = (n: string) => cast(lit(n), 'integer')

let put = (d: Driver, into: string, row: Expr[], or?: Insert['or']) =>
  d.query({ t: 'insert', or, into, rows: [row] })
let set = (d: Driver, name: string, to: Record<string, Expr>, where?: Expr) =>
  d.query({ t: 'update', or: 'replace', table: name, set: to, where })
let cut = (d: Driver, from: string, where?: Expr) =>
  d.query({ t: 'delete', from, where })

let make: Stmt[] = [
  {
    t: 'create table',
    name: 'item',
    cols: [
      { name: 'id', type: 'integer', pk: true, autoincrement: true },
      { name: 'code', type: 'text', unique: true },
      { name: 'body' },
      { name: 'real', type: 'real' },
    ],
  },
  {
    t: 'create table',
    name: 'part',
    cols: [
      {
        name: 'item',
        type: 'integer',
        ref: { table: 'item', cols: ['id'], onDelete: 'cascade' },
      },
      { name: 'slot', notNull: true, default: lit(1) },
      { name: 'body' },
    ],
    keys: [{ unique: ['item', 'slot'] }],
  },
  {
    t: 'create table',
    name: 'word',
    cols: [{ name: 'k', type: 'text', pk: true, notNull: true }, { name: 'v' }],
    withoutRowid: true,
  },
  { t: 'create table', name: 'loose', cols: [{ name: 'v' }] },
  // Where a store notes that its schema moved.
  {
    t: 'create table',
    name: 'server_meta',
    cols: [{ name: 'k', type: 'text', pk: true }, { name: 'v' }],
  },
  { t: 'create table', name: 'log', cols: [{ name: 'said' }] },
  {
    t: 'create trigger',
    name: 'item_logged',
    timing: 'after',
    event: 'update',
    on: 'item',
    body: [{ t: 'insert', into: 'log', rows: [[col('code', 'old')]] }],
  },
]

let values: Expr[] = [
  lit(null),
  lit(''),
  lit('i7'),
  lit('é \n "x"'),
  big('9223372036854775807'),
  big('-9223372036854775808'),
  cast(lit(5), 'real'),
  lit(0.1),
  cast(lit('9e999'), 'real'),
  val(new Uint8Array([0, 255, 9])),
  val(new Uint8Array()),
  fn('zeroblob', lit(3000)),
]

let store = () => {
  let storage = durable(), d = driver(storage)
  for (let s of make) d.query(s)
  for (let i = 1; i <= 24; i++) {
    let v = values[i % values.length]
    put(d, 'item', [lit(i), lit(`c${i}`), v, lit(i)])
    put(d, 'part', [lit(i), lit(1), v])
    put(d, 'word', [lit(`k${i}`), v])
    put(d, 'loose', [v])
  }
  cut(d, 'item', eq(col('id'), lit(24)))
  return { d, storage }
}

// Every value of every table, with its storage class, as text.
let dump = (d: Driver) =>
  Object.fromEntries(
    plan(d).tables.map((t) => [
      t.name,
      d.query(select({
        cols: [t.key ?? ROWID, ...t.cols].flatMap((c, i) => [
          as(fn('typeof', col(c)), `t${i}`),
          as(fn('quote', col(c)), `q${i}`),
        ]),
        from: table(t.name),
        order: [col(t.key ?? ROWID)],
      })),
    ]),
  )

// Always followed by triggers, a row or so to a page.
let busy: Partial<Bounds> = { whole: 0, page: 1 }

let taken = (s: Snapshot) => {
  if (s.refused != null) throw new Error(s.refused)
  return s.body
}

// The stream with a write run as each line is handed on.
let between = (body: ReadableStream<Uint8Array>, write: () => void) => {
  let reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    pull: async (to) => {
      let { done, value } = await reader.read()
      if (done || !value) return to.close()
      write()
      to.enqueue(value)
    },
  }, { highWaterMark: 0 })
}

let into = async (body: ReadableStream<Uint8Array>) => {
  let to = driver(durable())
  return { to, ...await restored(to, body) }
}

let failed = async (body: ReadableStream<Uint8Array>) => {
  try {
    await into(body)
  } catch (e) {
    return (e as Abandoned).why
  }
}

// Whether any of a snapshot's tables or triggers are left.
let left = (d: Driver) =>
  d.query(select({ cols: [col('name')], from: table('sqlite_schema') }))
    .filter((o) => String(o.name).startsWith('_yaks_snapshot')).length

let writes: Record<string, (d: Driver, n: number) => void> = {
  insert: (d, n) => {
    put(d, 'item', [lit(null), lit(`new${n}`), lit(n), lit(null)])
    put(d, 'loose', [lit(n)])
    put(d, 'word', [lit(`a${n}`), lit(n)])
  },
  'an update twice': (d, n) => {
    for (let v of ['once', 'twice']) {
      set(d, 'item', { body: lit(v) }, eq(col('id'), lit(n)))
      set(d, 'word', { v: lit(v) }, eq(col('k'), lit(`k${n}`)))
    }
  },
  'a delete and its cascade': (d, n) =>
    void cut(d, 'item', eq(col('id'), lit(24 - n))),
  'a delete and the key again': (d, n) => {
    cut(d, 'word', eq(col('k'), lit(`k${n}`)))
    put(d, 'word', [lit(`k${n}`), lit('again')])
  },
  'a key move': (d, n) => {
    set(d, 'loose', { [ROWID]: lit(100 + n) }, eq(col(ROWID), lit(n)))
    set(d, 'word', { k: lit(`z${n}`) }, eq(col('k'), lit(`k${n}`)))
  },
  'a key move over another row': (d, n) => {
    set(d, 'loose', { [ROWID]: lit(24 - n) }, eq(col(ROWID), lit(n)))
    set(d, 'word', { k: lit(`k${24 - n}`) }, eq(col('k'), lit(`k${n}`)))
  },
  'a replace over a unique column': (d, n) => {
    put(d, 'item', [lit(500 + n), lit(`c${n}`), lit(1), lit(1)], 'replace')
    set(d, 'item', { code: lit(`c${n + 3}`) }, eq(col('id'), lit(n + 9)))
  },
  'a replace whose null takes a default': (d, n) =>
    void put(d, 'part', [lit(n), lit(null), lit('new')], 'replace'),
  'an insert ignored': (d, n) => {
    put(d, 'item', [lit(n), lit('x'), lit(1), lit(1)], 'ignore')
    set(d, 'item', { body: lit('later') }, eq(col('id'), lit(n)))
  },
  'a rolled back write': (d, n) => {
    try {
      d.tx!(() => {
        cut(d, 'loose', gt(col(ROWID), lit(n)))
        put(d, 'word', [lit('gone'), lit(1)])
        throw new Error('undone')
      })
    } catch { /* undone on purpose */ }
    set(d, 'loose', { v: lit('after') }, eq(col(ROWID), lit(n + 5)))
  },
}

for (let [name, write] of Object.entries(writes)) {
  let { d } = store(), was = dump(d), n = 0
  test(`a snapshot reads as it began through ${name}`, async () => {
    let body = taken(await snapshot(d, { bounds: busy }))
    let { to } = await into(between(body, () => ++n < 12 && write(d, n)))
    ok(n > 12)
    equal(dump(to), was)
    equal(left(d), 0)
    ok(JSON.stringify(dump(d)) != JSON.stringify(was))
  })
}

// The same with every write mixed, at places a fixed sequence picks.
for (let seed of [1, 2]) {
  let { d } = store(), was = dump(d), all = Object.values(writes), x = seed
  let pick = (n: number) => (x = x * 48271 % 2147483647) % n
  test(`a snapshot reads as it began through mixed writes ${seed}`, async () => {
    let body = taken(await snapshot(d, { bounds: busy }))
    let mixed = () => {
      try {
        d.tx!(() => all[pick(all.length)](d, 1 + pick(20)))
      } catch (e) {
        if (!/constraint/i.test(String(e))) throw e
      }
    }
    equal(dump((await into(between(body, mixed))).to), was)
  })
}

{
  let { d, storage } = store(), was = dump(d)
  storage.kv.put('mark', { at: 1 })
  test('a small store is read in one turn, with no trigger', async () => {
    let body = taken(
      await snapshot(d, { beside: () => storage.kv.get('mark') }),
    )
    equal(left(d), 0)
    storage.kv.put('mark', { at: 2 })
    cut(d, 'word')
    let { to, beside } = await into(body)
    equal(beside, { at: 1 })
    equal(dump(to), was)
    // The counter goes on past the highest row, which was deleted.
    put(to, 'item', [lit(null), lit('next'), lit(1), lit(1)])
    equal(
      to.query(
        select({ cols: [as(fn('max', col('id')), 'id')], from: table('item') }),
      ),
      [{ id: 25 }],
    )
  })
}

// A store whose file may grow only a few pages past what it holds.
let nearFull = () => {
  let s = store()
  put(s.d, 'loose', [fn('zeroblob', lit(96_000))])
  s.d.query({ t: 'create table', name: 'earlier', cols: [{ name: 'v' }] })
  return s
}
let tight = (s: ReturnType<typeof store>, pages: number) => {
  let [{ page_count }] = s.storage.beneath({ t: 'pragma', name: 'page_count' })
  s.storage.beneath({
    t: 'pragma',
    name: 'max_page_count',
    value: Number(page_count) + pages,
  })
}
let both = (d: Driver) =>
  d.tx!(() => {
    put(d, 'earlier', [lit('keep')])
    set(d, 'loose', { v: lit('new') }, gt(fn('length', col('v')), lit(9000)))
  })
let landed = (d: Driver) => [
  d.query(select({ from: table('earlier') })),
  d.query(select({
    cols: [col('v')],
    from: table('loose'),
    where: eq(col('v'), lit('new')),
  })),
]

{
  let s = nearFull()
  tight(s, 2)
  let limit = s.storage.sql.databaseSize + 8192
  test('a store near its limit starts no snapshot and takes its writes', async () => {
    let { refused } = await snapshot(s.d, {
      bounds: { ...busy, limit, spare: 0, originals: 100_000 },
    })
    equal(refused, 'the store has too little room left')
    equal(left(s.d), 0)
    both(s.d)
    equal(landed(s.d), [[{ v: 'keep' }], [{ v: 'new' }]])
  })
}

for (
  let [why, bounds] of [
    ['bytes', { originals: 50_000 }],
    ['rows', { rows: 0 }],
  ] as const
) {
  let s = nearFull()
  let body = taken(await snapshot(s.d, { bounds: { ...busy, ...bounds } }))
  // Too little room for the original, were it copied.
  tight(s, 2)
  test(`past its cap of ${why} a snapshot gives way and both writes land`, async () => {
    both(s.d)
    equal(landed(s.d), [[{ v: 'keep' }], [{ v: 'new' }]])
    equal(await failed(body), 'originals')
    equal(left(s.d), 0)
  })
}

{
  let { d } = store()
  // Together the row and its original's own columns pass what a row may hold.
  put(d, 'item', [
    lit(900),
    lit('large'),
    fn('zeroblob', lit(8 * 1024 * 1024 - 40)),
    lit(1),
  ])
  let body = taken(await snapshot(d, { bounds: busy }))
  test('a row too large to keep beside its key gives the snapshot up', async () => {
    set(d, 'item', { body: lit('small') }, eq(col('id'), lit(900)))
    equal(await failed(body), 'originals')
  })
}

let ends: Record<string, [string, (d: Driver) => void]> = {
  'a table made': ['schema', (d) => {
    d.query({ t: 'create table', name: 'more', cols: [{ name: 'v' }] })
  }],
  'a column dropped': ['schema', (d) => unseat(d, [['item', 'real']])],
  'a table dropped and made again': ['schema', (d) => {
    d.query({ t: 'drop', kind: 'table', name: 'loose' })
    d.query(make.find((s) => 'name' in s && s.name == 'loose')!)
  }],
  'a restarted object': ['swept', (d) => swept(d)],
}
for (let [name, [why, act]] of Object.entries(ends)) {
  let { d } = store(), body = taken(await snapshot(d, { bounds: busy })), n = 0
  test(`${name} abandons a snapshot`, async () => {
    equal(await failed(between(body, () => ++n == 3 && act(d))), why)
    equal(left(d), 0)
  })
}

{
  let { d } = store(), at = Date.now(), clock = { ...system, now: () => at }
  let body = taken(
    await snapshot(d, { bounds: { ...busy, ms: 60_000 }, clock }),
  )
  test('a snapshot nobody reads expires, and one stands at a time', async () => {
    equal(
      (await snapshot(d, { bounds: busy, clock })).refused,
      'another snapshot is under way',
    )
    ok(Math.abs(expired(d, at)! - at - 60_000) < 1000)
    at += 61_000
    equal(expired(d, at), null)
    equal(left(d), 0)
    equal(await failed(body), 'swept')
  })
}

{
  let { d } = store(), at = Date.now() - 120_000
  taken(
    await snapshot(d, {
      bounds: { ...busy, ms: 60_000 },
      clock: {
        ...system,
        now: () => at,
      },
    }),
  )
  test('past its time a snapshot keeps nothing more', () => {
    set(d, 'loose', { v: op('||', col('v'), lit('x')) })
    equal(d.query(select({ from: table('_yaks_snapshot_original') })), [])
  })
}

{
  let { d } = store()
  let body = taken(await snapshot(d, { bounds: busy }))
  test('a reader that stops leaves nothing in the store', async () => {
    let reader = body.getReader()
    await reader.read()
    await reader.cancel()
    equal(left(d), 0)
  })
}

// More tables than get their triggers in one turn, and a write in each pause.
let many = (write: (d: Driver, n: number) => void) => {
  let { d } = store(), n = 0
  for (let i = 0; i < 40; i++) {
    d.query({ t: 'create table', name: `t${i}`, cols: [{ name: 'v' }] })
    put(d, `t${i}`, [lit(i)])
  }
  let clock = {
    ...system,
    pause: () => Promise.resolve(write(d, ++n)),
  }
  return { d, clock, turns: () => n }
}

{
  let was: ReturnType<typeof dump> | undefined
  let { d, clock, turns } = many((d, n) => {
    put(d, 't39', [lit(n)])
    put(d, 'log', [lit(n)])
    set(d, 'loose', { v: lit(n) }, eq(col(ROWID), lit(n)))
    was = dump(d)
  })
  test('writes land while triggers are made, and the instant is after them', async () => {
    let body = taken(await snapshot(d, { bounds: busy, clock }))
    ok(turns() > 1)
    let n = 0
    let { to } = await into(between(body, () => {
      put(d, 'log', [lit('later')])
      put(d, 't0', [lit('later')])
      set(d, 't39', { v: lit(++n) })
    }))
    equal(dump(to), was)
    equal(left(d), 0)
  })
}

{
  let { d, clock } = many((d, n) => {
    if (n == 2) d.query({ t: 'drop', kind: 'table', name: 't39' })
  })
  test('a schema change while triggers are made refuses the snapshot', async () => {
    let { refused } = await snapshot(d, { bounds: busy, clock })
    equal(refused, 'its schema changed as the snapshot began')
    equal(left(d), 0)
  })
}

{
  let { d } = store()
  cut(d, 'word')
  let body = taken(await snapshot(d, { bounds: busy }))
  test('rows put in a table that began empty are left out', async () => {
    let write = () => {
      cut(d, 'word')
      put(d, 'word', [lit('new'), lit(1)])
    }
    equal(dump((await into(between(body, write))).to).word, [])
  })
}
