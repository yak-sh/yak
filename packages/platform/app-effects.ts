// The `yak/app` effects facet: what it runs on any host, a store's builders
// kept with their provenance once a release brings them. The rest of what
// yak/app declares (a document's text, a hearing, an upload's bytes, a death
// told to the space, a sale refunded, a notice posted) is Cloudflare work, so
// yaks.app's own facet runs those beside these (workers/yak
// facets/app-effects.ts) and a host without it owes them no run.
import type { Bundle } from '@yaks/graph'
import { effectInvocation, type Handlers } from '@yaks/effects'
import { line } from '@yaks/query'
import type { Host } from '@yaks/host'
import { preserve } from '@yaks/builders'
import { maintenance, type Options } from './lent.ts'
import { extractMetadata } from './metadata-effect.ts'
import { kernelDoc } from './app-vocab.ts'

let metadataId = kernelDoc.$defs!.metadata.$id

export let effects = (host: Host, { store }: Options): Handlers => ({
  ...((store.graph ?? host.graph).vocab.def('metadata')?.$id == metadataId)
    ? {
      metadata_extract: maintenance(
        extractMetadata(
          () => store.uploadBlobs ? store.uploadBlobs() : host.artifacts,
          store.pdfMetadata,
        ),
      ),
    }
    : {},
  builder_install: maintenance(async () => {
    let graph = store.graph ?? host.graph
    if (!graph.vocab.comp('builder')) return
    let writes: Bundle[] = []
    for (let builder of await graph.read('.builder&*')) {
      writes.push(
        ...await graph.storage.tx((tx) => preserve(tx, builder, graph.vocab)),
      )
    }
    if (writes.length) await graph.apply(writes, { trusted: true })
  }),
})

// Existing content goes through the same durable scan as newly added blobs.
export let metadataBackfill = {
  mark: 'yak/store/upload-metadata/2',
  stores: 'apps',
  live: 'apps',
  core: ['metadata'] as string[],
  find: line`.blob !metadata`,
  move: ({ entity }: Bundle) =>
    /^[a-f0-9]{64}$/.test(entity.eid)
      ? [effectInvocation('metadata_extract', entity.eid)]
      : [],
} as const
