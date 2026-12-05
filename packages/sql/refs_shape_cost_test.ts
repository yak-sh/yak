// A backlink test beside a shape drives from the backlinks: the few entities
// that point at the target are sought by key and their shape tested, rather
// than every owner of the shape read from the archetype index and each asked
// whether it points there. `.key .refs=X !alias` on jeff/youtube-archive read
// 138,779 rows to return 3 (bug 3ceb7cd3).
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
  { entity: { eid: 'hub' }, alias: { name: 'hub' } },
  { entity: { eid: 'target' }, alias: { name: 'target' } },
])
await g.apply([
  ...Array.from({ length: N }, (_, i) => ({
    entity: { eid: `k${i}` },
    key: { of: i < 3 ? 'target' : 'hub', value: `v${i}` },
  })),
])
let q = '.key .refs=target !alias'
store.rows(q)

test('a backlink beside a shape reads the backlinks, not the shape', () => {
  let start = meter.steps()
  equal(store.rows(q).map((r) => r.eid).sort(), ['k0', 'k1', 'k2'])
  let steps = meter.steps() - start
  ok(steps < N, `${steps} VM steps`)
})
