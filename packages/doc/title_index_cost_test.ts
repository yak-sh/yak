// A title asked beside other alternatives, `(.wake.target=T|.doc.title=X)`, is
// one seek of each, not a walk of every entity newest first testing each one:
// on the box's 8.8M entities that walk ran past 20 s (bugs f350fcd2,
// 8a7b8be3).
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { storage } from '@yaks/sqlite'
import { seed, stepping } from '@yaks/sqlite/testing'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from './comp.ts'

let ref = { type: 'string', ref: 'entity', index: true }
let vocab = loadVocab([archetypeDoc, provenanceDoc, docDoc, {
  $defs: { wake: { component: true, properties: { target: ref } } },
}])
let at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
let ASK = '(.wake.target=t|.doc.title=Soup)&.order=-created.at&.limit=20'

// What the ask finds, and what it cost, beside `others` titled rows newer
// than both it finds.
let asked = async (others: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  seed(store, [
    { entity: { eid: 't' } },
    { entity: { eid: 'woken' }, wake: { target: 't' }, created: { at: at(0) } },
    {
      entity: { eid: 'soup' },
      doc: { title: 'Soup' },
      created: { at: at(1) },
    },
    ...Array.from({ length: others }, (_, i) => ({
      entity: { eid: `page-${i}` },
      doc: { title: `Page ${i}` },
      created: { at: at(2 + i) },
    })),
  ])
  let start = steps()
  let rows = await store.rows(ASK)
  return { eids: rows.map((r) => r.eid), cost: steps() - start }
}
let few = await asked(30), many = await asked(3000)

test('a title beside other alternatives costs what it finds', () => {
  equal(many.eids, ['soup', 'woken'])
  equal(few.eids, many.eids)
  ok(many.cost < few.cost * 1.5, `${many.cost} beside 3,000, ${few.cost} 30`)
})
