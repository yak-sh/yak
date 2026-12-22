import { archetypeDoc } from '@yaks/archetype'
import { adminDoc } from '@yaks/admin/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

// The platform's admin actions are nearly all one operation, recorded over
// months; a window of a day of that operation read every action of it before
// testing when each was created (bugs 56c9acc6, 7eecd554).
let vocab = loadVocab([
  archetypeDoc,
  pick(provenanceDoc, ['created']),
  pick(adminDoc, ['admin_action']),
])
let { driver, steps } = stepping()
let store = storage(driver, vocab, { counts: 'lazy' })
store.install()

let at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
seed(
  store,
  Array.from({ length: 4096 }, (_, i) => ({
    entity: { eid: `action-${i}` },
    created: { at: at(i) },
    admin_action: { operation: i % 1024 ? 'operator_copy' : 'graves' },
  })),
)

let window = `.admin_action.operation=operator_copy .created.at>=${
  at(4000)
} .created.at<${at(4010)}`

test('a window of a crowded operation is counted from its window', async () => {
  let start = steps()
  let rows = await store.rows(`${window} .count`)
  let cost = steps() - start
  equal(rows.map((row) => row.n), [10])
  ok(cost < 8000, `${cost} VM steps to count 10 of 4096 actions`)
})

test('a tally over a window sums to its count', async () => {
  let rows = await store.rows(`${window} .tally=admin_action.operation`)
  equal(rows.map((row) => [row.value, row.n]), [['operator_copy', 10]])
})

test('a window of a crowded operation is paged from its window', async () => {
  let start = steps()
  let rows = await store.rows(`${window} .limit=100`)
  let cost = steps() - start
  equal(rows.length, 10)
  ok(cost < 8000, `${cost} VM steps to page 10 of 4096 actions`)
})

test('a rare operation over a wide window is sought by its operation', async () => {
  let start = steps()
  let rows = await store.rows(
    `.admin_action.operation=graves .created.at>=${at(0)} .created.at<${
      at(4096)
    } .count`,
  )
  let cost = steps() - start
  equal(rows.map((row) => row.n), [4])
  ok(cost < 8000, `${cost} VM steps to count 4 of 4096 actions`)
})
