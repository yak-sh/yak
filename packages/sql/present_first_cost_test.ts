// A shape's required component is tested on each candidate's key before the
// candidate's entity is read, in an app store's renamed tables as in plain
// ones: `.alias.name !key&.count` read five rows for each of 33,907 nameless
// aliases to count one name (bug 171a9054).
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { aliasDoc } from '@yaks/alias'
import { graph } from '@yaks/graph'
import { keyDoc, keyKeywords } from '@yaks/key'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { stepping } from '../sqlite/testing.ts'

let vocab = loadVocab([archetypeDoc, keyDoc, aliasDoc], [keyKeywords])
let meter = stepping(), store = storage(meter.driver, vocab)
let g = graph({ storage: store, vocab, plugins: [archetypes()] })
await g.install()
let N = 2000
await g.apply([
  ...Array.from({ length: N }, (_, i) => ({
    entity: { eid: `nameless${i}` },
    alias: {},
  })),
  { entity: { eid: 'named' }, alias: { name: 'named' } },
  { entity: { eid: 'keyed' }, alias: { name: 'keyed' }, key: { value: 'k' } },
])
let q = '.alias.name !key&.count'
store.rows(q)

test('a count of a required property reads its row before the entity', () => {
  let start = meter.steps()
  equal(store.rows(q), [{ value: '', n: 1 }])
  let steps = meter.steps() - start
  // Read after its entity, each nameless alias cost 18 steps; before, 8.
  ok(steps < 10 * N, `${steps} VM steps`)
})
