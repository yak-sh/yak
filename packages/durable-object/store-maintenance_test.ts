import { equal, test } from '@yaks/testing'
import {
  and,
  as,
  col,
  count,
  eq,
  fn,
  insert,
  isNull,
  join,
  lit,
  op,
  or,
  render,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import { bounded } from './ceiling.ts'
import { storage } from './store.ts'
import { asked, durable, shop } from './testing.ts'
import { driver, type DurableStorage } from './sql.ts'
import { meta } from '@yaks/sqlite'

// The file's own key/value as the store reads it: a change made here is one
// the store's connection sees, where a raw statement goes behind it.
let marks = (file: DurableStorage) => meta(driver(file))

let counting = (name: string) =>
  select({ cols: [as(count(), 'n')], from: table(name) })
let schema = (name: string) =>
  select({
    cols: [col('name')],
    from: table('sqlite_schema'),
    where: eq(col('name'), val(name)),
  })
let strays = select({
  cols: [as(count(), 'n')],
  from: table('entity'),
  where: isNull(col('archetype')),
})
let due = select({
  cols: [col('v')],
  from: table('server_meta'),
  where: eq(col('k'), val('archetype:pending')),
})

// Workerd counts index writes too, and bills a count(*) every row it counts.
// Stock SQLite's changes() and rows returned say neither, so this boundary
// supplies them while keeping the queries in process.
let metered = () => {
  let file = durable(), exec = file.sql.exec
  let rows = (s: Stmt) => exec(render(s).sql).toArray()
  let written = 0, read = 0
  file.sql.exec = (q, ...bindings) => {
    let counted = /^select count\(\*\) as "n" from "(\w+)"$/i.exec(q)
    let cursor = exec(q, ...bindings)
    let cost = 0
    let index = /^create (?:unique )?index .* on "?([\w]+)"?/i.exec(q)
    if (index) {
      cost = Number(rows(counting(index[1]))[0].n)
    } else if (/^(insert|update|delete)\b/i.test(q)) {
      let target =
        /^(?:insert (?:or \w+ )?into|update|delete from) "?([\w]+)"?/i
          .exec(q)?.[1]
      let indexes = target
        ? rows(select({
          cols: [col('name')],
          from: table('sqlite_schema'),
          where: and(
            eq(col('type'), lit('index')),
            eq(col('tbl_name'), lit(target)),
          ),
        })).length
        : 0
      cost = Number(rows(select({ cols: [as(fn('changes'), 'n')] }))[0].n) *
        (1 + indexes)
    }
    let rowsRead = counted
      ? Number(rows(counting(counted[1]))[0].n)
      : cursor.toArray().length
    written += cost
    read += rowsRead
    return { ...cursor, rowsRead, rowsWritten: cost }
  }
  return { file, written: () => written, read: () => read }
}

let f = metered()
let now = 1_000, failures: Error[] = []
bounded(f.file, {
  now: () => now,
  windows: [{ ms: 60_000, read: 50e6, written: 30_000 }],
  report: (e) => {
    failures.push(e)
  },
})
let initial = storage(f.file, shop, { deferred: false })
initial.install()
initial.raise(['doc', 'updated'])
for (let from = 1; from <= 12_000; from += 500) {
  f.file.beneath(
    insert(
      'entity',
      ...Array.from(
        { length: 500 },
        (_, i) => ({ id: from + i, eid: `old-${from + i}` }),
      ),
    ),
  )
  f.file.beneath(
    insert(
      'doc',
      ...Array.from(
        { length: 500 },
        (_, i) => ({ entity: from + i, title: `old-${from + i}` }),
      ),
    ),
  )
}
asked(f.file, { t: 'drop', kind: 'index', name: 'entity_archetype_num' })
marks(f.file).del('schema')
let before = f.written()
let opened = storage(f.file, shop, { deferred: true })
opened.install()
let openingWrites = f.written() - before

test('a populated object opens without spending its write window on classification or indexes, and reads while work is owed', () => {
  equal(openingWrites < 1000, true)
  let beforeRead = f.written()
  equal(opened.read('.doc.title=old-12000')[0].doc, { title: 'old-12000' })
  equal(opened.rows('.doc&.count')[0].n, 12_000)
  equal(f.written(), beforeRead)
  equal(failures, [])
})

test('classification and indexes resume after reopening and leave ordinary writes their window', async () => {
  let store = opened, windows = 0
  for (let pass = 0; pass < 100; pass++) {
    let wait = store.upkeep()
    if (wait == null) break
    if (wait) {
      now += wait
      windows++
    }
    if (pass == 5) {
      store = storage(f.file, shop, { deferred: true })
      store.install()
      await store.tx((tx) => {
        tx.patch([{ entity: { eid: 'new' }, doc: { title: 'new' } }])
        equal(tx.read('.doc.title=old-12000')[0].doc, { title: 'old-12000' })
      })
    }
  }
  equal(windows > 0, true)
  equal(failures, [])
  equal(
    asked(f.file, strays)[0].n,
    0,
  )
  equal(
    asked(f.file, schema('entity_archetype_num')).length,
    1,
  )
  equal(store.read('.doc.title=new')[0].doc, { title: 'new' })
})

let retired = durable()
let legacy = storage(retired, shop, { deferred: false })
legacy.install()
await legacy.tx((tx) =>
  tx.patch([{ entity: { eid: 'former' }, product: { price: 1 } }])
)
let descriptor = asked(
  retired,
  select({
    cols: [col('eid', 'e'), col('id', 'e')],
    from: table('entity', 'e'),
    joins: [
      join(
        table('entity', 'owner'),
        eq(col('archetype', 'owner'), col('id', 'e')),
      ),
    ],
    where: eq(col('eid', 'owner'), val('former')),
  }),
)[0]
let canonical = String(descriptor.eid)
// Legacy descriptors used the SHA of the joined table names as their eid.
let { sha256 } = await import('@yaks/graph/sha256')
asked(retired, {
  t: 'update',
  table: 'entity',
  set: { eid: val(sha256('product')) },
  where: eq(col('id'), val(Number(descriptor.id))),
})
asked(retired, { t: 'drop', kind: 'table', name: 'product' })
marks(retired).del('schema')
let recovering = storage(retired, shop, { deferred: true })
recovering.install()

test('deferred classification preserves legacy descriptor identities and retires missing component sets', () => {
  for (
    let n = 0;
    n < 20 && recovering.upkeep() != null;
    n++
  ) { /* finish each unit */ }
  equal(
    asked(
      retired,
      select({
        cols: [col('eid')],
        from: table('entity'),
        where: eq(col('id'), val(Number(descriptor.id))),
      }),
    )[0].eid,
    canonical,
  )
  equal(
    asked(
      retired,
      select({
        cols: [col('entity')],
        from: table('retired'),
        where: eq(col('entity'), val(Number(descriptor.id))),
      }),
    ).length,
    1,
  )
  equal(
    asked(retired, strays)[0].n,
    0,
  )
  equal(recovering.read('.entity.eid=former')[0].product, undefined)
})

let ordinary = durable()
let ordinaryStore = storage(ordinary, shop)
ordinaryStore.install()
ordinary.beneath(insert('entity', { id: 1, eid: 'legacy' }))
marks(ordinary).del('schema')
let reopenedOrdinary = storage(ordinary, shop)
reopenedOrdinary.install()

test('a host without a maintenance lifecycle completes its ordinary installation', () => {
  equal(
    asked(ordinary, strays)[0].n,
    0,
  )
  equal(
    asked(
      ordinary,
      select({
        cols: [col('v')],
        from: table('server_meta'),
        where: or(
          eq(col('k'), val('archetype:pending')),
          op('like', col('k'), val('owed:index:%')),
        ),
      }),
    ),
    [],
  )
  equal(reopenedOrdinary.upkeep(), null)
})

// A reference added to a component that already has rows: its index is owed.
let referred = durable(), maker = storage(referred, shop, { deferred: false })
maker.install()
await maker.tx((tx) =>
  tx.patch([
    { entity: { eid: 'maker' }, product: { price: 1 } },
    { entity: { eid: 'made' }, product: { price: 2, maker: 'maker' } },
  ])
)
asked(referred, { t: 'drop', kind: 'index', name: 'product_maker' })
marks(referred).del('schema')
let owing = storage(referred, shop, { deferred: true })
owing.install()

test('a read does not force a reference index the object still owes, and uses it once built', () => {
  let made = () => owing.read('.product.maker=maker').map((r) => r.entity.eid)
  equal(made(), ['made'])
  while (owing.upkeep() != null) { /* build what is owed */ }
  equal(made(), ['made'])
})

// A spine past what any window may write: its owed index can never be paced
// in, so it is taken (never refused, never told as a runaway), and no look at
// it reads the spine whole.
let big = metered(), bigNow = 1_000, stops: Error[] = []
let grown = storage(big.file, shop, { deferred: false })
grown.install()
await grown.tx((tx) =>
  tx.patch(Array.from({ length: 500 }, (_, i) => ({
    entity: { eid: `big-${i}` },
    doc: { title: `big-${i}` },
  })))
)
asked(big.file, { t: 'drop', kind: 'index', name: 'entity_archetype_num' })
marks(big.file).del('schema')
bounded(big.file, {
  now: () => bigNow,
  windows: [{ ms: 60_000, read: 50e6, written: 100 }],
  report: (e) => {
    stops.push(e)
  },
})
let spine = storage(big.file, shop, { deferred: true })
spine.install()
// Its rows are classified already: only the index is owed.
marks(big.file).del('archetype:pending')

test('an index no window can hold is taken, told nothing, and looking at it reads a row, not the spine', () => {
  let before = big.read()
  for (let n = 0; n < 10 && spine.upkeep(false) != null; n++) spine.upkeep()
  equal(spine.upkeep(false), null)
  equal(big.read() - before < 100, true)
  equal(
    asked(big.file, schema('entity_archetype_num')).length,
    1,
  )
  equal(spine.read('.doc.title=big-499')[0].doc, { title: 'big-499' })
  equal(stops, [])
})

// A classified spine under its pointer index: a schema change reads only the
// owners whose pointer is missing or names a table the file no longer holds.
let reinstalled = async (stray?: number, cursor?: string) => {
  let f = metered(), first = storage(f.file, shop, { deferred: false })
  first.install()
  await first.tx((tx) =>
    tx.patch(Array.from({ length: 2000 }, (_, i) => ({
      entity: { eid: `kept-${i}` },
      doc: { title: `kept-${i}` },
    })))
  )
  if (stray) {
    f.file.beneath(insert('entity', { id: stray, eid: `stray-${stray}` }))
    f.file.beneath(insert('doc', { entity: stray, title: `stray-${stray}` }))
  }
  marks(f.file).del('schema')
  let store = storage(f.file, shop, { deferred: true }), before = f.read()
  store.install()
  if (cursor) {
    marks(f.file).set('archetype:pending', cursor)
  }
  let pending = asked(f.file, due).length
  for (let n = 0; n < 20 && store.upkeep() != null; n++) { /* finish */ }
  let unpointed = asked(f.file, strays)[0].n
  return { store, pending, unpointed, read: f.read() - before }
}
let unread = await reinstalled(), strayed = await reinstalled(90_000)
let passing = await reinstalled(undefined, '512')

test('a schema change leaves a classified spine unread', () => {
  equal([unread.pending, unread.unpointed, unread.read < 500], [0, 0, true])
  equal(unread.store.read('.doc.title=kept-1999')[0].doc, {
    title: 'kept-1999',
  })
})

test('a schema change classifies a stray without reading the spine', () => {
  equal([strayed.pending, strayed.unpointed, strayed.read < 500], [1, 0, true])
  equal(strayed.store.read('.doc.title=stray-90000')[0].doc, {
    title: 'stray-90000',
  })
})

test('a pass part way through a classified spine stops paging it', () => {
  equal([passing.pending, passing.unpointed, passing.read < 500], [1, 0, true])
})
