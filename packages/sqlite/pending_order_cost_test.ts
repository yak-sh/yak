import { archetypeDoc } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { labelStored, loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

let vocab = labelStored(loadVocab([archetypeDoc, {
  $defs: {
    entity: { component: true, properties: { num: { type: 'number' } } },
    refused: {
      component: true,
      properties: { at: { type: 'number', index: true } },
    },
    counted: { component: true },
    other: { component: true },
  },
}]))

let report = async (pending: number, most: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab, { number: true, counts: 'lazy' })
  store.install()
  seed(store, [
    ...Array.from({ length: 3_000 }, (_, i) => ({
      entity: { eid: `other-${i}`, num: i + 1 },
      other: {},
    })),
    ...Array.from({ length: 1_000 }, (_, i) => ({
      entity: { eid: `counted-${i}`, num: i + 3_001 },
      refused: { at: i },
      counted: {},
    })),
    ...Array.from({ length: pending }, (_, i) => ({
      entity: { eid: `pending-${i}`, num: i + 4_001 },
      refused: { at: pending - i },
    })),
  ])
  let g = graph({ vocab, storage: store })
  let from = steps()
  let rows = await g.read(
    line`.refused !counted * .order=refused.at .limit=${most}`,
  )
  return { names: rows.map((r) => r.entity.eid), steps: steps() - from }
}

let quiet = await report(2, 500)
let busy = await report(70, 3)

test('an ordered report reads its two uncounted refusals among a thousand counted', () => {
  equal(quiet.names, ['pending-1', 'pending-0'])
  ok(quiet.steps < 2_000, `ordered two refusals in ${quiet.steps} SQLite steps`)
})

test('a full page takes the oldest pending refusals', () => {
  equal(busy.names, ['pending-69', 'pending-68', 'pending-67'])
})
