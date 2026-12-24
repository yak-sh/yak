import { graph, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { localDirectory } from './directory-local.ts'
import { platformDoc } from '@yaks/platform/vocab'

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

let app = mint()
await directory.stamp({
  entities: [
    { entity: { eid: app }, app: { slug: 'example', space: eid } },
    { entity: { eid: mint() }, deploy: { app, version: 1, source: 'release' } },
  ],
})

test('a local directory batches the reads for an app’s retained releases', async () => {
  let { sources, deploys, drafts } = await directory.pins({ eid: app })
  equal({ sources, deploys, drafts }, {
    sources: ['release'],
    deploys: 1,
    drafts: [],
  })
})
