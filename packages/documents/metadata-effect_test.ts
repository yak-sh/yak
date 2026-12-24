// Upload bytes scanned for their metadata, on any host that runs this package's
// effects.
import { equal, test } from '@yaks/testing'
import { faults } from '@yaks/api'
import { addressOf, memoryBlobs } from '@yaks/blob'
import { effects as pool } from '@yaks/effects'
import { effectDoc } from '@yaks/effects/vocab'
import { graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { kernelDoc } from '@yaks/platform/app-vocab'
import { bare } from '@yaks/platform/lent'
import { ram } from '@yaks/ram'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { extracting } from './extracting.ts'
import { metadataBackfill } from './metadata-effect.ts'

// A row written before the scan existed. Replaying backfill after the scan
// should see the completed empty component and skip it. A row naming bytes
// the store lacks settles too, and is reported.
test('backfill scans existing upload bytes through the durable effect pool', async () => {
  let vocab = loadVocab([metaDoc, kernelDoc, effectDoc])
  let storage = ram(vocab)
  let before = graph({ storage, vocab })
  let data = new TextEncoder().encode('A file with no embedded tags')
  let eid = await addressOf(data)
  let gone = await addressOf(new TextEncoder().encode('A missing file'))
  await before.apply([
    { entity: { eid }, blob: { bytes: data.length } },
    { entity: { eid: gone }, blob: { bytes: 14 } },
  ])
  let blobs = memoryBlobs()
  await blobs.put(eid, data)
  let fx = pool(vocab, {
    singleOwner: true,
    defer: true,
    write: (rows) => g.apply(rows, { trusted: true }),
  })
  let g = graph({ storage, vocab, plugins: [fx] })
  let { metadata_extract } = extracting(
    { graph: g, artifacts: blobs } as Host,
    {
      store: bare('archive', {}),
    },
  )
  fx.handle({ metadata_extract })
  let missing = await g.read(metadataBackfill.find)
  equal(missing.map((row) => row.entity.eid).sort(), [eid, gone].sort())
  await g.apply(missing.flatMap(metadataBackfill.move), { trusted: true })
  let reported: string[] = []
  let quiet = faults((err) => reported.push((err as Error).message))
  await fx.work(g).finally(quiet)
  equal((await g.get([eid, gone], ['metadata'])).map((row) => row.metadata), [
    {},
    {},
  ])
  equal(reported, [`missing blob ${gone}`])
  equal(await g.read(metadataBackfill.find), [])
  await fx.stop()
})
