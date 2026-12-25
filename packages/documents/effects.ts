// The `@yaks/documents` effects facet: what an upload holds, as effect work. The
// metadata embedded in its bytes is kept, and each attachment's cited text is
// read once through the converter its host lends (./document-index.ts), and
// none where it lends none.
import type { Blobs } from '@yaks/blob'
import { type Handlers, maintenance } from '@yaks/effects'
import type { Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { kernelDoc } from '@yaks/platform/app-vocab'
import { extractMetadata, type PdfReader } from './metadata-effect.ts'
import { type Converter, extraction, uploaded } from './document-index.ts'
import { seeable, supported } from './documents.ts'

/** What a host lends a store that reads its uploads. */
export type Lent = {
  store?: { graph?: Graph }
  /** Read an upload's text, to be cited page by page. */
  converter?: Converter
  /** Parse a PDF's metadata outside the process that owns the graph. */
  pdfMetadata?: PdfReader
  /** The upload door's bytes, where they are apart from the host's artifacts. */
  uploads?: () => Blobs | Promise<Blobs>
}

// An app may have declared a `metadata` of its own before the platform did.
let metadataId = kernelDoc.$defs!.metadata.$id

/** `metadata_extract`, in a store whose `metadata` is the platform's, and
 * `document_extract`, where the host lends a converter. */
export let effects = (
  host: Host,
  { store, converter, pdfMetadata, uploads }: Lent = {},
): Handlers => {
  let graph = () => store?.graph ?? host.graph
  let blobs = () => uploads ? uploads() : host.artifacts
  return {
    ...graph().vocab.def('metadata')?.$id == metadataId
      ? {
        metadata_extract: maintenance(extractMetadata(blobs, pdfMetadata)),
      }
      : {},
    ...converter
      ? {
        document_extract: maintenance(
          extraction(
            graph(),
            uploaded(blobs, converter),
            converter.pictures ? seeable : supported,
          ),
        ),
      }
      : {},
  }
}
