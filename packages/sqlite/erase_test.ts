import { type Comp, graph, type Storage } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { col, eq, scan, select, type Stmt, table, val } from '@yaks/sql'
import { blobKeywords, blobs, blobSchema, memoryBlobs } from '@yaks/blob'
import { blobRead, sqliteBlobs } from '@yaks/blob/sqlite'
import { packedScalar, packedText, packSchema, repack } from '@yaks/blob/packs'
import { address } from '@yaks/blob/store'
import { ddl } from '@yaks/journal'
import { history } from '@yaks/journal/graph'
import { loadVocab } from '@yaks/vocab'
import { age } from './archive-live.ts'
import { open } from './db.ts'
import {
  erase,
  eraseTrash,
  type Erasing,
  type Keeper,
  sweep,
  warm,
} from './erase.ts'
import { storage } from './mod.ts'
import { unit } from './unit.ts'
import { writtenDdl } from './written.ts'

let vocab = loadVocab([{
  $defs: {
    entity: { component: true, type: 'object', properties: {} },
    created: {
      component: true,
      type: 'object',
      properties: { at: { type: 'string', format: 'date-time' } },
    },
    answer: {
      component: true,
      type: 'object',
      properties: { ms: { type: 'number' }, value: { type: 'object' } },
    },
    said: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string', store: 'blob' } },
    },
    aside: {
      component: true,
      journal: false,
      type: 'object',
      properties: { body: { type: 'string', store: 'blob' } },
    },
    gone: {
      component: true,
      type: 'object',
      properties: { size: { type: 'number' } },
    },
  },
}], [blobKeywords])

let holders = [
  { comp: 'said', prop: 'body' },
  { comp: 'aside', prop: 'body' },
]
let fields = [...holders, { comp: 'answer', prop: 'value' }]
let own = 'What a command printed long ago. '.repeat(5)
let quoted = 'What a document quotes as well. '.repeat(5)
let dead = 'What a deleted command printed. '.repeat(5)
let unkept = 'What a row without versions held. '.repeat(5)
let value = { rows: 'as data '.repeat(20) }
let deadValue = { rows: 'deleted rows '.repeat(20) }

let make = async () => {
  let store = memoryBlobs()
  let driver = open(':memory:')
  packedScalar(driver, store.now!)
  let kept = packedText(driver, store.now!)
  let opts = {
    derived: blobRead(vocab, {}, true),
    kept,
    history: history({ versions: true })!,
  }
  let db = storage(driver, vocab, opts)
  db.install()
  for (let s of [...blobSchema(), ...packSchema(), ...ddl(vocab)]) {
    driver.query(s)
  }
  let g = graph({
    storage: db,
    vocab,
    plugins: [
      blobs(
        vocab,
        sqliteBlobs(db.statements, {}, undefined, { read: true, write: true }),
      ),
    ],
  })
  let row = (eid: string, body: string, answer?: Comp) => ({
    entity: { eid },
    created: { at: '2026-11-01T00:00:00.000Z' },
    said: { body },
    ...answer && { answer },
  })
  await g.apply([
    row('a', own, { ms: 5, value }),
    { ...row('b', quoted, { ms: 6 }), aside: { body: unkept } },
    row('d', dead, { ms: 7, value: deadValue }),
    row('doc', quoted),
  ], { trusted: true })
  for (let s of writtenDdl(['said', 'answer', 'aside'])) driver.query(s)
  await g.apply([{ entity: { eid: 'd' }, $delete: true }])
  let packing = {
    driver,
    db,
    store,
    kept,
    holders,
    query: '.answer',
    now: () => Date.parse('2026-12-20T00:00:00.000Z'),
    least: 10,
  }
  while (await age(packing));
  let o: Erasing = { driver, vocab, opts }
  let expire = async (eids: string[]) => {
    let live = eids.filter((eid) => eid != 'd')
    let patches = live.map((eid) => ({
      entity: { eid },
      said: { body: null },
      answer: { value: null },
      ...eid == 'b' && { aside: { body: null } },
      gone: { size: 1 },
    }))
    await (db as Storage).tx((tx) =>
      erase(
        o,
        eids,
        fields,
        (sizes) => ({
          entity: { eid: '' },
          gone: { size: sizes['said.body'] },
        }),
        () => void tx.book!(patches),
      )
    )
  }
  let addresses = () =>
    ['blob_text', 'blob_packed'].flatMap((t) =>
      scan(driver, t, undefined, ['sha']).map((r) => String(r.sha))
    )
  // Everything the file and its packs still hold, as one text.
  let everything = () =>
    JSON.stringify(
      ['blob_text', '_yaks_trash', 'said$versions', 'answer$versions'].map(
        (t) => scan(driver, t),
      ),
    ) + scan(driver, 'blob_packed').map((r) => kept(String(r.sha))).join()
  return { driver, store, db, g, o, expire, addresses, everything }
}

let one = await make()
await one.expire(['a', 'b', 'd'])
let swept = await sweep(one.driver, holders)
while (
  await repack(one.driver, one.store, (body) => unit(one.driver, body))
);
test('erased values leave the row, its versions, its saved deletions and packs', async () => {
  equal(swept?.freed, 3)
  equal(
    [own, dead, unkept].map((t) => one.addresses().includes(address(t))),
    [false, false, false],
  )
  let left = one.everything()
  equal(
    [own, dead, 'as data as data'].map((t) => left.includes(t)),
    [false, false, false],
  )
  equal(await sweep(one.driver, holders), undefined)
})

test('the rest of each row stays, and a text something else names stays', () => {
  let [a, doc] = one.db.get(['a', 'doc'], ['answer', 'said'])
  equal((a.answer as Comp).ms, 5)
  equal((doc.said as Comp).body, quoted)
})

test('clearing an old value saves no copy of it, and the row reads as marked', () => {
  equal(one.db.trash(['a', 'b']), [])
  equal(one.db.get(['a'], ['gone'])[0].gone, { size: 1 })
  equal(one.db.rows('.gone .fields=entity.eid').length, 2)
})

test('a saved deletion reads back without the value, saying how long it was', () => {
  let [saved] = one.db.trash(['d']).flatMap((t) => t.bundles)
  equal((saved.answer as Comp).ms, 7)
  equal((saved.said as Comp | undefined)?.body, undefined)
  equal((saved.gone as Comp).size, dead.length)
})

let raced = await make()
await raced.expire(['a'])
await raced.g.apply([{ entity: { eid: 'late' }, said: { body: own } }])
test('a text named again before the sweep stays', async () => {
  equal((await sweep(raced.driver, holders))?.freed, 0)
  let [late] = raced.db.get(['late'], ['said'])
  equal((late.said as Comp).body, own)
})

// A sweep that others write during. `during` runs at each look, told whether
// the write lock is held; the looks it answers are what the sweep asked.
let busy = async (
  during: (
    write: (text: string) => void,
    look: number,
    query: (s: Stmt) => unknown,
  ) => void,
  eids = ['a'],
  opts: Parameters<typeof sweep>[2] = {},
) => {
  let it = await make()
  await it.expire(eids)
  let { driver } = it, locked = false
  let looks: { locked: boolean; ids?: number[] }[] = []
  let query = driver.query.bind(driver)
  driver.query = (s) => {
    let rows = query(s)
    // In memory a unit is a savepoint, where a file's takes the write lock.
    if (s.t == 'savepoint') locked = true
    if (s.t == 'release' || s.t == 'rollback') locked = false
    return rows
  }
  let write = (text: string) =>
    void query({
      t: 'update',
      table: 'said',
      set: { body: val(address(text)) },
    })
  let keeper: Keeper = {
    erase: () => [],
    naming: (_, ids) => {
      looks.push({ locked, ids })
      during(write, looks.length, query)
      return []
    },
  }
  let did = await sweep(driver, holders, { ...opts, also: [keeper] })
  return { did, looks, addresses: it.addresses() }
}

let early = await busy((write, look) => look == 1 && write(own))
test('what others wrote during a sweep is asked about before the lock', () => {
  equal(early.did?.freed, 0)
  equal(early.addresses.includes(address(own)), true)
  equal(early.looks.some((l) => l.locked), false)
})

let between = await busy((write, look) => {
  if (look == 1) write(quoted)
  if (look == 2) write(own)
})
test('a write between the last look and the lock is asked about under it', () => {
  equal(between.did?.freed, 0)
  equal(between.addresses.includes(address(own)), true)
})

// A deletion of `a` saved as naming its old text.
let save = (query: (s: Stmt) => unknown) =>
  void query({
    t: 'insert',
    into: '_yaks_trash',
    cols: ['batch', 'entity', 'at', 'body'],
    q: select({
      cols: [
        val('later'),
        col('id'),
        val('2026-12-20'),
        val(JSON.stringify({ $text: { 'said.body': address(own) } })),
      ],
      from: table('entity'),
      where: eq(col('eid'), val('a')),
    }),
  })

let saved = await busy((write, look, query) => {
  if (look == 1) write(quoted)
  if (look != 2) return
  write(quoted)
  save(query)
})
test('a deletion saved between the last look and the lock keeps its text', () => {
  equal(saved.did?.freed, 0)
  equal(saved.addresses.includes(address(own)), true)
})

let reused = await busy((write, look, query) => {
  if (look == 1) write(quoted)
  if (look != 2) return
  write(quoted)
  query({ t: 'delete', from: '_yaks_trash' })
  save(query)
})
test("a deletion saved under a purged one's rowid keeps its text", () => {
  equal(reused.did?.freed, 0)
  equal(reused.addresses.includes(address(own)), true)
})

let many = await busy(
  (write, look) => look == 1 && write(quoted),
  ['a', 'b', 'd'],
  { window: 1, behind: 0 },
)
test('a write during a sweep is asked about once, not again each window', () => {
  equal(many.did?.freed, 3)
  equal(many.looks.length, 2)
})

let roomy = await make()
await roomy.expire(['a', 'b', 'd'])
let waits: { locked: boolean; texts: number }[] = []
let roomySwept = await sweep(roomy.driver, holders, {
  window: 1,
  room: async () => {
    await Promise.resolve()
    waits.push({
      locked: !!roomy.driver.inTransaction?.(),
      texts: roomy.addresses().length,
    })
  },
})
test('a sweep waits for room before each window, holding no lock', () => {
  equal(waits.length, roomySwept?.read)
  equal(waits.some((w) => w.locked), false)
  equal(waits[0].texts - roomy.addresses().length, 3)
  equal(roomySwept?.freed, 3)
})

// A keeper that says what it gained since a look. It gains the old text, and a
// row is written, while the sweep first asks it about everything.
let gaining = await make()
await gaining.expire(['a'])
let gained: string[] = [], perEntity = 0
let gainer: Keeper = {
  erase: () => [],
  naming: (_, ids) => {
    if (ids) perEntity++
    else {
      gained.push(address(own))
      gaining.driver.query({
        t: 'update',
        table: 'said',
        set: { body: val(address(quoted)) },
      })
    }
    return []
  },
  namingSince: () => {
    let from = gained.length
    return (values) => gained.slice(from).filter((v) => values.includes(v))
  },
}
let gainedSwept = await sweep(gaining.driver, holders, { also: [gainer] })
test('a keeper is asked only for what it gained since the last look', () => {
  equal(gainedSwept?.freed, 0)
  equal(gaining.addresses().includes(address(own)), true)
  equal(perEntity, 0)
})

let kept = await make()
await kept.expire(['a'])
let journal: Keeper = { erase: () => [], naming: () => [address(own)] }
test('a text another keeper names stays', async () => {
  equal((await sweep(kept.driver, holders, { also: [journal] }))?.freed, 0)
  equal(kept.addresses().includes(address(own)), true)
})

let roomyTrash = await make()
test('erasing saved deletions waits for room before it writes, holding no lock', async () => {
  let locked: boolean[] = []
  let walk = (check: boolean) =>
    eraseTrash(roomyTrash.o, {
      before: '2026-12-01',
      check,
      goes: (saved) => !!saved.answer && !saved.gone,
      fields,
      mark: (sizes) => ({ gone: { size: Math.max(...Object.values(sizes)) } }),
      room: () => void locked.push(!!roomyTrash.driver.inTransaction?.()),
    })
  equal((await walk(true)).rows, 1)
  equal(locked, [])
  equal((await walk(false)).rows, 1)
  equal(locked, [false])
})

let trashed = await make()
let walk = (before: string, check = false) =>
  eraseTrash(trashed.o, {
    before,
    check,
    goes: (saved) => !!saved.answer && !saved.gone,
    fields,
    mark: (sizes) => ({ gone: { size: Math.max(...Object.values(sizes)) } }),
  })
test('a saved deletion loses its value once old, in its versions too', async () => {
  equal((await walk('2026-10-01')).rows, 0)
  let counted = await walk('2026-12-01', true)
  equal(counted.rows, 1)
  equal(trashed.everything().includes(dead), true)
  // The first walk stopped short of a row still too young, so this finds it.
  equal(await walk('2026-12-01'), counted)
  await sweep(trashed.driver, holders)
  while (
    await repack(trashed.driver, trashed.store, (b) => unit(trashed.driver, b))
  );
  let left = trashed.everything()
  equal([dead, 'deleted rows deleted'].map((t) => left.includes(t)), [
    false,
    false,
  ])
  equal(left.includes(own), true)
  let [saved] = trashed.db.trash(['d']).flatMap((t) => t.bundles)
  equal((saved.answer as Comp).ms, 7)
})

let ahead = await make()
ahead.db.raise()
ahead.driver.query({
  t: 'create table',
  name: 'vector',
  cols: [{
    name: 'owner',
    type: 'integer',
    pk: true,
    ref: { table: 'entity', cols: ['id'] },
  }],
})
ahead.driver.query({
  t: 'create trigger',
  name: 'vector_gone',
  timing: 'after',
  event: 'insert',
  on: 'gone',
  body: [{
    t: 'delete',
    from: 'vector',
    where: eq(col('owner'), col('entity', 'new')),
  }],
})
let asked: Stmt[] = []
let before = ahead.everything()
let query = ahead.driver.query
ahead.driver.query = (s) => {
  asked.push(s)
  return query(s)
}
// A patch's own keys name its tables, and `entity` is always one of them.
warm(ahead.o, ['a', 'b', 'd'], [
  'entity',
  'said',
  'answer',
  'gone',
  'no_such_table',
])
ahead.driver.query = query

test('reading ahead of an erase writes nothing, and reads what a trigger looks up', () => {
  equal(asked.filter((s) => s.t != 'select' && s.t != 'pragma'), [])
  ok(JSON.stringify(asked).includes('"name":"vector"'))
  // The spine is read by eid, once: it has no column called `entity`.
  let spine = asked.filter((s) =>
    s.t == 'select' && (s.from as { name?: string })?.name == 'entity'
  )
  equal(spine.length, 1)
  equal(ahead.everything(), before)
})
