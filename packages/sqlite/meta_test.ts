// The store's own key/value, and the epoch minted on top of it.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertNotEquals } from '@std/assert'
import { META, schema } from './ddl.ts'
import { added, eids, EPOCH, epoch, epochAt, meta, under } from './meta.ts'
import { objects, storage } from './mod.ts'
import {
  col,
  type Driver,
  eq,
  insert,
  render,
  select,
  table,
  val,
} from '@yaks/sql'
import { mem, shop } from './testing.ts'
import type { Bundle } from '@yaks/graph'

// A store over a fresh database, installed — what a host has after boot.
let installed = (d: Driver = mem()) => {
  storage(d, shop).install()
  return d
}

// The table as the live database holds it, straight out of its schema.
let master = (d: Driver) => objects(d, { name: META })[0]?.sql

test('the meta table is raised with the spine', () => {
  assert(
    schema(shop).some((s) =>
      render(s).sql.includes(`create table if not exists "${META}"`)
    ),
    'no meta table in the schema',
  )
  assert(master(installed()), 'the installed database has no meta table')
})

// A store of 93,000 eids ran out of memory reading them all at once (bug
// bc056c72): no statement answers more than a page of them.
test('the spine is walked a page at a time, each eid once', () => {
  let d = installed()
  assertEquals([...eids(d)], [])
  let held = Array.from({ length: 4000 }, (_, i) => `e${i}`)
  d.query(insert('entity', ...held.map((eid) => ({ eid }))))
  let most = 0
  let query: Driver['query'] = (s) => {
    let rows = d.query(s)
    most = Math.max(most, rows.length)
    return rows
  }
  assertEquals([...eids({ ...d, query })], held)
  d.query(insert('entity', { eid: 'last' }))
  assertEquals([...eids({ ...d, query })], [...held, 'last'])
  assertEquals(most, 2000)
})

test('meta: set, get, overwrite, delete', () => {
  let m = meta(installed())
  assertEquals(m.get('sweep'), undefined)
  m.set('sweep', '2026-09-15T00:00:00Z')
  assertEquals(m.get('sweep'), '2026-09-15T00:00:00Z')
  m.set('sweep', 'later')
  assertEquals(m.get('sweep'), 'later')
  m.del('sweep')
  assertEquals(m.get('sweep'), undefined)
  m.del('sweep') // clearing what is not there is a no-op, not an error
})

test('meta: keys are independent and values keep their text', () => {
  let m = meta(installed())
  m.set('a', '1')
  m.set('b', '')
  assertEquals([m.get('a'), m.get('b')], ['1', ''])
  m.del('a')
  assertEquals([m.get('a'), m.get('b')], [undefined, ''])
})

test('meta: a value with a quote rides as a bind, not a literal', () => {
  let m = meta(installed())
  m.set("it's", "o'clock")
  assertEquals(m.get("it's"), "o'clock")
})

test('epoch: minted by install, stable, and its own per store', () => {
  let d = installed()
  let minted = meta(d).get(EPOCH)
  assert(minted, 'install minted no epoch')
  assertEquals(epoch(d), minted) // a second ask reads, never re-mints
  storage(d, shop).install() // and a second install leaves it alone
  assertEquals(meta(d).get(EPOCH), minted)
  assertNotEquals(epoch(installed()), minted) // a different store, its own
})

test('epoch: mints on a store whose row was stripped', () => {
  let d = installed()
  meta(d).del(EPOCH)
  assertEquals(meta(d).get(EPOCH), undefined)
  let again = epoch(d)
  assert(again)
  assertEquals(meta(d).get(EPOCH), again)
})

test('install adopts a server_meta the host already raised', () => {
  let d = mem()
  // The fleet's live table, as src/db.ts writes it.
  d.query({
    t: 'create table',
    name: 'server_meta',
    ifNot: true,
    cols: [
      { name: 'k', type: 'text', pk: true },
      { name: 'v', type: 'text', notNull: true },
    ],
  })
  d.query(insert('server_meta', { k: 'epoch', v: 'held' }))
  let before = master(d)
  storage(d, shop).install()
  // Same table, untouched — not a second one, not a rewritten one.
  assertEquals(master(d), before)
  // And the rows it already held are still the store's answers.
  assertEquals(epoch(d), 'held')
  assertEquals(meta(d).get(EPOCH), 'held')
})

test('a key read again follows each write and rollback', () => {
  let d = installed()
  let m = meta(d)
  m.set(EPOCH, 'one')
  assertEquals(epochAt(d), 'one')
  m.set(EPOCH, 'two')
  assertEquals(epochAt(d), 'two')
  d.query({ t: 'savepoint', name: 'held' })
  m.set(EPOCH, 'three')
  assertEquals(epochAt(d), 'three')
  d.query({ t: 'rollback', to: 'held' })
  d.query({ t: 'release', name: 'held' })
  assertEquals(epochAt(d), 'two')
})

test('a write to one key leaves every other read held', () => {
  let d = installed()
  let m = meta(d)
  m.set('a', '1')
  m.set('owed:x', '{}')
  assertEquals([m.get('a'), under(d, 'owed:')], ['1', [['owed:x', '{}']]])
  let reads = 0
  let query = d.query
  d.query = (s) => (s.t == 'select' && reads++, query(s))
  m.set('b', '2')
  assertEquals([m.get('a'), m.get('b'), under(d, 'owed:')], [
    '1',
    '2',
    [['owed:x', '{}']],
  ])
  assertEquals(reads, 0)
  m.del('owed:x')
  assertEquals(under(d, 'owed:'), [])
  assertEquals(reads, 1)
})

test('a long value is read from the table each time, and short ones stay held', () => {
  let d = installed()
  let m = meta(d)
  let long = 'x'.repeat(300_000)
  m.set('short', '1')
  m.set('long', 'was short')
  m.set('long', long)
  let reads = 0
  let query = d.query
  d.query = (s) => (s.t == 'select' && reads++, query(s))
  assertEquals([m.get('long') == long, m.get('long') == long], [true, true])
  assertEquals(reads, 2)
  assertEquals(m.get('short'), '1')
  assertEquals(reads, 2)
})

test('a batch refreshes each key and the ranges it changed', () => {
  let d = installed()
  let m = meta(d)
  m.set('owed:a', 'old')
  assertEquals(m.get('owed:a'), 'old')
  assertEquals(under(d, 'owed:'), [['owed:a', 'old']])
  d.query({ t: 'savepoint', name: 'held' })
  m.setAll({ 'owed:a': 'new', 'owed:b': '' })
  assertEquals(m.get('owed:a'), 'new')
  assertEquals(under(d, 'owed:'), [['owed:a', 'new'], ['owed:b', '']])
  d.query({ t: 'rollback', to: 'held' })
  d.query({ t: 'release', name: 'held' })
  assertEquals(m.get('owed:a'), 'old')
  assertEquals(under(d, 'owed:'), [['owed:a', 'old']])
})

// Every eid a file gains moves its count, however it was written, raw SQL
// included; a write to an entity it holds, or a row deleted, leaves it.
test('the count of eids a file gained moves with each new one', () => {
  let d = installed()
  let s = storage(d, shop)
  let wrote = (b: Bundle) => s.tx((tx) => tx.patch([b]))
  let spine = () =>
    d.query(select({ cols: [col('id')], from: table('entity') })).length
  assertEquals(added(d), 0)
  wrote({ entity: { eid: 'a' }, doc: { title: 'A' } })
  wrote({ entity: { eid: 'b' }, doc: { title: 'B' } })
  let n = added(d)
  assertEquals(n, spine())
  wrote({ entity: { eid: 'a' }, doc: { title: 'A2' } })
  assertEquals(added(d), n)
  d.query(insert('entity', { eid: 'c' }))
  d.query({
    t: 'update',
    table: 'entity',
    set: { eid: val('d') },
    where: eq(col('eid'), val('c')),
  })
  assertEquals(added(d), n + 2)
  d.query({ t: 'delete', from: 'entity', where: eq(col('eid'), val('d')) })
  assertEquals(added(d), n + 2)
})
