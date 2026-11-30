import { equal, test } from '@yaks/testing'
import { applyBatches, writeBatches } from './batches.ts'
import { Pending } from './log.ts'

test('write batching keeps aliases and their references together in order', () => {
  let rows = [
    { entity: { eid: '$first' }, doc: { title: 'First' } },
    { entity: { eid: '$edge' }, edge: { to: '$last' } },
    { entity: { eid: '$last' }, doc: { title: 'Last' } },
  ]
  equal(writeBatches(rows, 110).map((body) => JSON.parse(body)), [
    rows.slice(0, 1),
    rows.slice(1),
  ])
})

test('an import keeps its remaining batches after the Store parks the first', async () => {
  let rows = Array.from({ length: 2_001 }, (_, i) => ({
    entity: { eid: `$row${i}` },
    doc: { title: 'Queued' },
  }))
  let counts: number[] = []
  let held = new Pending('kept')
  let answer = await applyBatches(rows, {}, (body) => {
    counts.push(JSON.parse(body).length)
    return Promise.reject(held)
  }).catch((error) => error)
  equal(answer, held)
  equal(counts, [2_000, 1])
})
