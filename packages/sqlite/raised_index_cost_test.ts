// A component's first write makes its indexes with its table, and a store that
// looked at its file before then seeks them: a person's messages,
// `(.knock.target=P|.knock.from=P)&.doc`, are read from the knocks' indexes,
// not by walking every titled row of the directory (bug 73244693).
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

let ref = { type: 'string', ref: 'entity' }
let vocab = loadVocab([archetypeDoc, provenanceDoc, {
  $defs: {
    knock: { component: true, properties: { target: ref, from: ref } },
    doc: { component: true, properties: { body: { type: 'string' } } },
  },
}])
let at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()
let MESSAGES =
  '(.knock.target=p|.knock.from=p)&.knock.from&.doc&.order=-created.at&.limit=40'

// The cost of a person's messages beside `titled` other titled rows, the
// store having looked at its file before its first knock.
let messages = async (titled: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  seed(store, [{ entity: { eid: 'p' } }, { entity: { eid: 'f' } }])
  await store.rows('.entity.eid=p')
  seed(
    store,
    Array.from({ length: titled }, (_, i) => ({
      entity: { eid: `titled-${i}` },
      doc: { body: 'a page' },
      created: { at: at(i) },
    })),
  )
  await store.rows('.doc&.limit=1')
  seed(
    store,
    Array.from({ length: 6 }, (_, i) => ({
      entity: { eid: `said-${i}` },
      knock: i % 2 ? { target: 'p', from: 'f' } : { target: 'f', from: 'p' },
      doc: { body: `hello ${i}` },
      created: { at: at(i) },
    })),
  )
  let start = steps()
  let rows = await store.rows(MESSAGES)
  return { eids: rows.map((r) => r.eid), cost: steps() - start }
}
let few = await messages(30), many = await messages(3000)

test("a person's messages cost what they are, not every titled row", () => {
  equal(many.eids, [5, 4, 3, 2, 1, 0].map((i) => `said-${i}`))
  equal(few.eids, many.eids)
  ok(many.cost < few.cost * 1.5, `${many.cost} beside 3,000, ${few.cost} 30`)
})
