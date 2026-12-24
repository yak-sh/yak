// What an upload holds, as effect work: the metadata embedded in its bytes, and
// its cited text, each attachment read once through the
// converter its host lends (./document-index.ts), and none where it lends none.
import { type Handlers, maintenance } from '@yaks/effects'
import type { Host } from '@yaks/host'
import { type Lent, uploadsOf } from '@yaks/platform/lent'
import { kernelDoc } from '@yaks/platform/app-vocab'
import { extractMetadata, type PdfReader } from './metadata-effect.ts'
import { type Converter, extraction, uploaded } from './document-index.ts'

/** What a host lends a store that reads its uploads. */
export type Reading = Lent & {
  /** Read an upload's text, to be cited page by page. */
  converter?: Converter
  /** Parse a PDF's metadata outside the process that owns the graph. */
  pdfMetadata?: PdfReader
}

// An app may have declared a `metadata` of its own before the platform did.
let metadataId = kernelDoc.$defs!.metadata.$id

export let extracting = (
  host: Host,
  { store }: { store: Reading },
): Handlers => ({
  ...(store.graph ?? host.graph).vocab.def('metadata')?.$id == metadataId
    ? {
      metadata_extract: maintenance(
        extractMetadata(uploadsOf(host, store), store.pdfMetadata),
      ),
    }
    : {},
  ...store.converter
    ? {
      document_extract: maintenance(
        extraction(
          store.graph ?? host.graph,
          uploaded(uploadsOf(host, store), store.converter),
        ),
      ),
    }
    : {},
})
