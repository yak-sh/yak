// A page of one tool's turn parts in time order seeks `turn_part`'s
// (name, at) index: the tracker read 109,845 parts to answer 40 when the
// page walked every part by time and tested each one's name (bug db50c6bb).
import { archetypeDoc } from '@yaks/archetype'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import timingDoc from '../timing/vocab.json' with { type: 'json' }
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

let vocab = loadVocab([archetypeDoc, timingDoc])
let { driver, steps } = stepping()
let store = storage(driver, vocab, { counts: 'eager' })
store.install()
let parts = (name: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    entity: { eid: `${name}-${i}` },
    turn_part: {
      turn: 't',
      phase: 'tool',
      name,
      at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    },
  }))
seed(store, [...parts('rare', 40), ...parts('common', 4000)])

let read = async (name: string) => {
  let q = `.turn_part.name=${name}&.order=turn_part.at&.limit=40`
  await store.rows(q)
  let start = steps()
  let rows = await store.rows(q)
  return { n: rows.length, cost: steps() - start }
}

test("a rare tool's parts in time order cost what a common tool's do", async () => {
  let rare = await read('rare'), common = await read('common')
  equal([rare.n, common.n], [40, 40])
  ok(rare.cost < common.cost * 1.5, `${rare.cost} rare, ${common.cost} common`)
})
