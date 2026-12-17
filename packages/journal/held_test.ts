// The changes held per component are counted by a walk of short statements,
// each a seek or a bounded range of the index on `component`, and the walk
// counts what one `group by` over every change would.
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { as, col, fn, insert, lit, select, type Stmt, table } from '@yaks/sql'
import { stepping } from '../sqlite/testing.ts'
import { ddl } from './log.ts'
import { counting, heldBy, heldNow } from './held.ts'
import { journalDoc } from './vocab.ts'

let vocab = loadVocab([journalDoc])

let journal = (spread: Record<string, number>) => {
  let { driver, steps } = stepping()
  driver.query({
    t: 'create table',
    name: 'entity',
    cols: [{ name: 'id', type: 'integer', pk: true }, { name: 'eid' }],
  })
  for (let s of ddl(vocab)) driver.query(s)
  driver.query(insert('entity', { id: 1, eid: 'e1' }))
  driver.query(insert('journal_tx', { id: 1, ts: '2026-12-17' }))
  // interleaved, so each component's ids are not one run
  let rows = Object.entries(spread).flatMap(([component, n]) =>
    Array.from({ length: n }, (_, i) => ({ i, component }))
  ).sort((a, b) => a.i - b.i).map(({ component }) => ({
    tx: 1,
    ordinal: 0,
    entity: 1,
    component,
    operation: 'upsert',
  }))
  for (let at = 0; at < rows.length; at += 400) {
    driver.query(insert('journal_change', ...rows.slice(at, at + 400)))
  }
  return { driver, steps }
}

let grouped = (rows: (s: Stmt) => Record<string, unknown>[]) =>
  Object.fromEntries(
    rows(select({
      cols: [as(col('component'), 'c'), as(fn('count', lit('*')), 'n')],
      from: table('journal_change'),
      group: [col('component')],
    })).map((r) => [String(r.c), Number(r.n)]),
  )

test('the walk counts what one group by counts, across its steps', async () => {
  let spread = { doc: 7, entity: 3, page: 6, task: 1 }
  let { driver } = journal(spread)
  let rows = (s: Stmt) => driver.query(s)
  equal(grouped(rows), spread)
  equal(heldNow(rows, vocab, 3), spread)
  equal(heldNow(rows, vocab), spread)
  equal(await heldBy((s) => Promise.resolve(rows(s)), vocab, 2), spread)
})

test('an empty journal holds nothing', () => {
  let { driver } = journal({})
  equal(heldNow((s) => driver.query(s), vocab, 2), {})
})

test('no statement of the walk reads more than its step', () => {
  let { driver, steps } = journal({ doc: 3000, page: 3000 })
  let most = 0, asked = 0
  let walk = counting(500)
  let at = walk.next()
  while (!at.done) {
    let before = steps()
    let answer = driver.query(at.value)
    most = Math.max(most, steps() - before)
    asked++
    at = walk.next(answer)
  }
  equal(at.value, [{ c: 'doc', n: 3000 }, { c: 'page', n: 3000 }])
  // a component, then 7 steps of it, twice, and the seek that finds no more
  equal(asked, 2 * (1 + 7) + 1)
  let whole = steps()
  driver.query(select({
    cols: [as(col('component'), 'c'), as(fn('count', lit('*')), 'n')],
    from: table('journal_change'),
    group: [col('component')],
  }))
  ok(most * 4 < steps() - whole, `a step took ${most} VM steps`)
})
