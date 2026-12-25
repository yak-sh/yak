// `built.current`, `build.outdated` and `build.cost` are each written twice, as
// SQL and as a read in memory, so both stores are asked the same questions. A
// build's cost walks whole transcripts, which a whole read leaves out: a
// listing of an app's 17 builds read 119,401 rows to give each its cost (bug
// 10bd02a0). A query naming `build.cost` still reads it.
import { line } from '@yaks/query'
import { graph, type Storage } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { storage } from '@yaks/sqlite'
import type { Vocab } from '@yaks/vocab'
import { equal, test } from '@yaks/testing'
import { mem } from '../sqlite/testing.ts'
import { workshop } from './testing.ts'
import { computed, derived } from './vocab.ts'

let stores: Record<string, (vocab: Vocab) => Storage> = {
  sql: (vocab) => {
    let db = storage(mem(), vocab, { derived: derived(vocab) })
    db.install()
    return db
  },
  memory: (vocab) => ram(vocab, { computed: computed(vocab) }),
}

// Build `b` has a current take, a take of other inputs and an unchosen one, and
// spent through a call and a session; `old` is behind its definition and stale.
let built = async (store: string) => {
  let vocab = workshop()
  let g = graph({ storage: stores[store](vocab), vocab })
  let take = (eid: string, build: string, inputs: string) => ({
    entity: { eid },
    built: { build, inputs, call: 'code' },
    chosen: {},
  })
  await g.apply([
    { entity: { eid: 'd' }, builder: { definition: '2' } },
    {
      entity: { eid: 'b' },
      build: { builder: 'd', definition: '2', inputs: 'i' },
    },
    {
      entity: { eid: 'old' },
      build: { builder: 'd', definition: '1', inputs: 'i', stale: true },
    },
    take('now', 'b', 'i'),
    take('before', 'b', 'h'),
    take('vanished', 'old', 'i'),
    { ...take('unchosen', 'b', 'i'), chosen: null },
    { entity: { eid: 'code' }, call: { source: 'b' }, cost: { dollars: 1 } },
    { entity: { eid: 'model' }, call: { source: 'b' } },
    { entity: { eid: 's' }, session: { source: 'model' } },
    ...[0.25, 0.5].map((dollars, i) => ({
      entity: { eid: `e${i}` },
      entry: { session: 's', seq: i + 1 },
      cost: { dollars },
    })),
  ], { trusted: true })
  return g
}

for (let store in stores) {
  test(`${store}: only the chosen take of matching inputs is current`, async () => {
    let g = await built(store)
    let found = await g.read(line`.built.current=true`)
    equal(found.map((b) => b.entity.eid), ['now'])
  })

  test(`${store}: a build behind its definition is outdated`, async () => {
    let g = await built(store)
    let found = await g.read(line`.build.outdated=true`)
    equal(found.map((b) => b.entity.eid), ['old'])
  })

  test(`${store}: a whole build leaves its cost out`, async () => {
    let g = await built(store)
    let [row] = await g.get(['b'], ['build'])
    equal('cost' in (row.build as object), false)
    let [listed] = await g.read(line`.entity.eid=b .build`)
    equal('cost' in (listed.build as object), false)
    let [projected] = await g.read(line`.entity.eid=b .fields=build`)
    equal('cost' in (projected.build as object), false)
  })

  test(`${store}: a query naming build.cost sums its calls and their sessions`, async () => {
    let g = await built(store)
    let [row] = await g.read(line`.entity.eid=b .fields=build.cost`)
    equal((row.build as { cost: number }).cost, 1.75)
    let [priced] = await g.read(line`.build.cost>1 .fields=build,build.cost`)
    equal((priced.build as { cost: number }).cost, 1.75)
  })
}
