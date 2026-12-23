// The `yak/app` effects facet: what it runs on any host, a store's builders
// kept with their provenance once a release brings them, metadata from
// upload bytes, and cited text where the host lends a document converter.
import type { Bundle } from '@yaks/graph'
import { effectInvocation, type Handlers } from '@yaks/effects'
import { line } from '@yaks/query'
import type { Host } from '@yaks/host'
import { preserve } from '@yaks/builders'
import { SANDBOX_IMAGE } from './config.ts'
import { maintenance, type Options } from './lent.ts'
import { extractMetadata } from './metadata-effect.ts'
import { extraction, uploaded } from './document-index.ts'
import { kernelDoc } from './app-vocab.ts'

let metadataId = kernelDoc.$defs!.metadata.$id

// Where this store's uploads are.
let kept = (host: Host, store: Options['store']) =>
  store.uploadBlobs ? store.uploadBlobs() : host.artifacts

export let effects = (host: Host, { store }: Options): Handlers => ({
  ...((store.graph ?? host.graph).vocab.def('metadata')?.$id == metadataId)
    ? {
      metadata_extract: maintenance(
        extractMetadata(
          () => kept(host, store),
          store.pdfMetadata,
        ),
      ),
    }
    : {},
  ...store.converter
    ? {
      document_extract: maintenance(
        extraction(
          store.graph ?? host.graph,
          uploaded(() => kept(host, store), store.converter),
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
        ...await graph.storage.tx((tx) =>
          preserve(tx, builder, graph.vocab, SANDBOX_IMAGE)
        ),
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
