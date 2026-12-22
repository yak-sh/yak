import { equal, test } from '@yaks/testing'
import {
  col,
  type CreateTable,
  eq,
  gt,
  lit,
  op,
  render,
  select,
  table,
  val,
} from '@yaks/sql'
import {
  align,
  arrived,
  chunks,
  copied,
  ending,
  first,
  overwritten,
  page,
  plan,
  planFor,
  raised,
  reread,
  stale,
  tallied,
} from './copy.ts'
import { driver } from './sql.ts'
import { durable } from './testing.ts'
import { open } from '@yaks/sqlite/db'
import { assertThrows } from '@std/assert'

let native = open(':memory:')
let managed = driver(durable())
let noted: CreateTable = {
  t: 'create table',
  name: 'note',
  cols: [{ name: 'body', check: gt(col('body'), lit(0)) }],
}
let note = { name: 'note', sql: render(noted).sql, cols: ['body'] }
for (let d of [native, managed]) d.query(noted)

for (let [name, d] of [['native', native], ['durable', managed]] as const) {
  test(`a copied page rolls back every row on failure with ${name} storage`, () => {
    assertThrows(() => arrived(d, note, [[1, 1], [2, -1]]))
    equal(d.query(select({ cols: [col('body')], from: table('note') })), [])
    arrived(d, note, [[1, 1], [2, 2]])
    equal(d.query(select({ cols: [col('body')], from: table('note') })), [{
      body: 1,
    }, { body: 2 }])
  })
}

let source = () => {
  let d = driver(durable())
  d.query({
    t: 'create table',
    name: 'parent',
    cols: [
      { name: 'id', type: 'integer', pk: true, autoincrement: true },
      { name: 'v' },
    ],
  })
  d.query({
    t: 'create table',
    name: 'child',
    cols: [
      { name: 'of', type: 'integer', ref: { table: 'parent', cols: ['id'] } },
      { name: 'blob' },
    ],
  })
  d.query({
    t: 'create table',
    name: 'text_src',
    cols: [
      { name: 'entity', type: 'integer', pk: true },
      { name: 'title', type: 'text' },
    ],
  })
  d.query({
    t: 'create view',
    name: 'text_view',
    q: select({ cols: [col('entity'), col('title')], from: table('text_src') }),
  })
  d.query({
    t: 'create virtual table',
    name: 'text_fts',
    using: 'fts5',
    args: ['title', ['content', 'text_view'], ['content_rowid', 'entity']],
  })
  d.query({
    t: 'create index',
    name: 'child_of',
    on: 'child',
    cols: [col('of')],
  })
  d.query({
    t: 'create trigger',
    name: 'parent_counted',
    timing: 'after',
    event: 'insert',
    on: 'parent',
    body: [{
      t: 'insert',
      into: 'child',
      rows: [[col('id', 'new'), lit(null)]],
    }],
  })
  // A counter past the rows that remain.
  d.query({
    t: 'insert',
    into: 'parent',
    cols: ['id', 'v'],
    rows: [[val(7), val('kept')]],
  })
  d.query({ t: 'delete', from: 'child' })
  d.query({ t: 'delete', from: 'parent' })
  d.query({
    t: 'insert',
    into: 'parent',
    cols: ['id', 'v'],
    rows: [[val(3), val('kept')]],
  })
  d.query({
    t: 'insert',
    into: 'child',
    cols: ['of', 'blob'],
    rows: [[val(3), val(new Uint8Array([0, 255, 9]))]],
  })
  d.query({
    t: 'insert',
    into: 'text_src',
    cols: ['entity', 'title'],
    rows: [[val(1), val('findable words')]],
  })
  return d
}

let copyOf = (from: ReturnType<typeof driver>) => {
  let to = driver(durable()), p = plan(from)
  copied(to, p)
  let here: Record<string, unknown> = {}
  for (let t of p.tables) {
    let held = raised(), after = first(t)
    while (true) {
      let next = page(from, t, after, held, 2)
      held = next.held
      if (next.last == null) break
      arrived(to, t, next.rows)
      after = next.last
    }
    here[t.name] = held
  }
  ending(to, p)
  let there = Object.fromEntries(p.tables.map((t) => [t.name, tallied(to, t)]))
  return { to, here, there, p }
}

test('a copy holds the same rows, rowids and blobs, firing nothing', () => {
  let from = source()
  let { to, here, there } = copyOf(from)
  equal(there, here)
  let all = (d: typeof to, name: string, cols: string[]) =>
    d.query(select({ cols: cols.map((c) => col(c)), from: table(name) }))
  for (
    let [name, ...cols] of [
      ['parent', 'id', 'v'],
      ['child', 'of', 'blob'],
      ['text_src', 'entity', 'title'],
    ]
  ) equal(all(to, name, cols), all(from, name, cols))
})

test('a copy leaves its triggers, counters and full-text index working', () => {
  let { to } = copyOf(source())
  // The counter stands past the rows it once gave out.
  to.query({ t: 'insert', into: 'parent', cols: ['v'], rows: [[val('next')]] })
  let [{ id }] = to.query(select({
    cols: [col('id')],
    from: table('parent'),
    where: eq(col('v'), val('next')),
  }))
  equal(id, 8)
  // The trigger came across, and fired for that row only.
  equal(
    to.query(select({ cols: [col('of')], from: table('child') })).map((r) =>
      r.of
    ),
    [3, 3, 8],
  )
  equal(
    to.query(select({
      cols: [col('rowid')],
      from: table('text_fts'),
      where: op('match', col('text_fts'), val('findable')),
    })).length,
    1,
  )
})

test('a second look sends only what changed, deletions included', () => {
  let from = source()
  let { to, p } = copyOf(from)
  equal(stale(to, p, chunks(from, p)), [])
  from.query({
    t: 'update',
    table: 'parent',
    set: { v: val('changed') },
    where: eq(col('id'), val(3)),
  })
  from.query({ t: 'delete', from: 'text_src' })
  let differ = stale(to, p, chunks(from, p))
  equal(differ.map((c) => c.table).sort(), ['parent', 'text_src'])
  for (let c of differ) overwritten(to, p, c, reread(from, p, c))
  // Sending a row again fired the far end's trigger, and the next look finds it.
  let fired = stale(to, p, chunks(from, p))
  equal(fired.map((c) => c.table), ['child'])
  for (let c of fired) overwritten(to, p, c, reread(from, p, c))
  equal(stale(to, p, chunks(from, p)), [])
})

test('a prepared copy catches up when tables and indexes change while the source serves', () => {
  let from = source()
  let { to } = copyOf(from)
  from.query({
    t: 'alter table',
    table: 'child',
    add: { name: 'label', type: 'text' },
  })
  from.query({
    t: 'create table',
    name: 'late',
    cols: [{ name: 'v', type: 'text' }],
  })
  from.query({
    t: 'create index',
    name: 'late_v',
    on: 'late',
    cols: [col('v')],
  })
  from.query({ t: 'insert', into: 'late', cols: ['v'], rows: [[val('new')]] })
  let p = plan(from)
  let ranges = chunks(from, p)
  equal(align(to, p), false)
  let differ = stale(to, p, ranges)
  equal(differ.map((c) => c.table), ['child', 'late'])
  for (let c of differ) overwritten(to, p, c, reread(from, p, c))
  equal(stale(to, p, ranges), [])
  ending(to, p)
  equal(plan(to).sequences, p.sequences)
  equal(align(to, p), true)
})

test('one table of the plan is had alone, and nothing the plan leaves out', () => {
  let from = source(), p = plan(from)
  for (let t of p.tables) equal(planFor(from, t.name), t)
  equal(planFor(from, 'text_fts_data'), null)
  equal(planFor(from, 'text_fts'), null)
  equal(planFor(from, 'nothing'), null)
})

test('a page draws from its store only the rows that fit its bytes', () => {
  let storage = durable(), drawn = 0, exec = storage.sql.exec
  storage.sql.exec = (query, ...bindings) => {
    let cursor = exec(query, ...bindings)
    drawn = Math.max(drawn, JSON.stringify(cursor.toArray()).length)
    return cursor
  }
  let d = driver(storage)
  d.query({ t: 'create table', name: 'big', cols: [{ name: 'body' }] })
  d.query({
    t: 'insert',
    into: 'big',
    cols: ['body'],
    rows: Array.from({ length: 40 }, () => [val('x'.repeat(10_000))]),
  })
  let t = planFor(d, 'big')!, after = first(t), pages: number[] = []
  drawn = 0
  while (true) {
    let next = page(d, t, after, raised(), 2000, 25_000)
    pages.push(next.rows.length)
    if (next.ended) break
    after = next.last
  }
  equal(pages, Array(13).fill(3).concat([1]))
  equal(drawn < 4 * 10_100, true)
})
