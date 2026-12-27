// A declared rule naming a component the graph lacks never fires there.

import { assertEquals } from '@std/assert'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { graphTests } from './testing.ts'
import { graph } from './mod.ts'

let library: VocabDoc = {
  $defs: {
    book: { component: true },
    // `shelf` is a property here, and nowhere a component.
    loan: { component: true, properties: { shelf: { type: 'string' } } },
    seen: { component: true },
    requires_shelf: { rule: true, match: '.shelf .book, +!seen' },
    writes_stamp: { rule: true, match: '.book, +!stamp' },
  },
}
let alone = loadVocab(library)
let whole = loadVocab([library, {
  $defs: { shelf: { component: true }, stamp: { component: true } },
}])

await graphTests(async ({ test, store, adapter }) => {
  let lacking = graph({
    vocab: alone,
    storage: await store(alone),
    provenance: false,
  })
  test('a rule requiring or writing an undeclared component is inert', async () => {
    let [b] = await lacking.apply([{ entity: { eid: 'e' }, book: {} }])
    assertEquals([b.book, b.seen, b.stamp], [{}, undefined, undefined])
  })

  // Evaluating plans is optional in the storage contract.
  if (adapter == 'd1') return
  let full = graph({
    vocab: whole,
    storage: await store(whole),
    provenance: false,
  })
  test('the same rules fire where the components are declared', async () => {
    let [b] = await full.apply([{ entity: { eid: 'e' }, book: {}, shelf: {} }])
    assertEquals([b.seen, b.stamp], [{}, {}])
  })
})
