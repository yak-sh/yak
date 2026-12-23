import { graph, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { localDirectory } from './directory-local.ts'
import { platformDoc } from './vocab.ts'

let vocab = loadVocab(platformDoc)
let directory = localDirectory(graph({ vocab, storage: ram(vocab) }))
let eid = mint()

await directory.stamp({
  entities: [{ entity: { eid }, space: { slug: 'local' } }],
})

test('a local directory reads and counts its spaces without a Worker', async () => {
  equal((await directory.read(line`.space`))[0]?.entity.eid, eid)
  equal(await directory.count(line`.space`), 1)
})
