// A build's cost sums its calls' and their sessions' entries, which a whole
// read leaves out: a listing of an app's 17 builds read 119,401 rows to give
// each its cost (bug 10bd02a0). A query naming `build.cost` still reads it.
import { line } from '@yaks/query'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { equal, test } from '@yaks/testing'
import { mem } from '../sqlite/testing.ts'
import { workshop } from './testing.ts'
import { derived } from './vocab.ts'

let built = async () => {
  let vocab = workshop()
  let db = storage(mem(), vocab, { derived: derived(vocab) })
  db.install()
  let g = graph({ storage: db, vocab })
  await g.apply([
    { entity: { eid: 'b' }, build: { key: 'k' } },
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

test('a whole build leaves its cost out', async () => {
  let g = await built()
  let [row] = await g.get(['b'], ['build'])
  equal('cost' in (row.build as object), false)
  let [listed] = await g.read(line`.build`)
  equal('cost' in (listed.build as object), false)
})

test('a query naming build.cost sums its calls and their sessions', async () => {
  let g = await built()
  let [row] = await g.read(line`.entity.eid=b .fields=build.cost`)
  equal((row.build as { cost: number }).cost, 1.75)
})

test('a projected whole build leaves cost out unless the query names it', async () => {
  let g = await built()
  let [listing] = await g.read(line`.build .limit=64 .fields=build,failed`)
  equal(listing.build as object, { key: 'k', outdated: false })
  let [priced] = await g.read(line`.build .limit=64 .fields=build,build.cost`)
  equal((priced.build as { cost: number }).cost, 1.75)
})
