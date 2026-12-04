// Reading a component's changes by its name seeks them, however many changes
// other components have recorded.
import { whole } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { insert } from '@yaks/sql'
import { stepping } from '../sqlite/testing.ts'
import { storage } from '../sqlite/mod.ts'
import { storage as reading } from '../sqlite/read-store.ts'
import { backed } from './backed.ts'
import { ddl } from './log.ts'
import { journalDoc } from './vocab.ts'

let vocab = loadVocab([journalDoc, {
  $defs: Object.fromEntries(['doc', 'step'].map((name) => [name, {
    component: true,
    type: 'object',
    properties: {},
  }])),
}])
let fixture = (others: number) => {
  let { driver: sql, steps } = stepping()
  let store = storage(sql, vocab)
  store.install()
  store.raise()
  for (let s of ddl(vocab)) sql.query(s)
  sql.query(insert('entity', { id: 1, eid: 'e1' }))
  sql.query(insert('journal_tx', { id: 1, ts: '2026-11-17T00:00:00Z' }))
  let record = (component: string) => ({
    tx: 1,
    ordinal: 0,
    entity: 1,
    component,
    operation: 'upsert',
  })
  sql.query(insert('journal_change', record('step')))
  for (let at = 0; at < others; at += 500) {
    let n = Math.min(500, others - at)
    sql.query(insert('journal_change', ...Array(n).fill(record('doc'))))
  }
  let reader = reading(sql, vocab, { backed: backed(vocab) })
  return (q: string) => {
    let before = steps()
    let rows = reader.read(whole(q))
    return { rows: rows.length, steps: steps() - before }
  }
}
let small = fixture(1), large = fixture(4096)

for (
  let q of [
    '._change.component=step',
    '._change.component=step ._change.tx._tx.at>=2026-11-01 ._change.tx._tx.at<=2026-11-30 .limit=300',
  ]
) {
  test(`${q} seeks the component's changes`, () => {
    let a = small(q), b = large(q)
    equal(a.rows, 1)
    equal(b.rows, 1)
    ok(b.steps < a.steps + 200, `${a.steps} steps small; ${b.steps} large`)
  })
}
