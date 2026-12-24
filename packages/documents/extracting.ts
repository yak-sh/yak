// An upload's cited text as effect work: each attachment read once through the
// converter its host lends (./document-index.ts), and none where it lends none.
import type { Handlers } from '@yaks/effects'
import type { Host } from '@yaks/host'
import { type Lent, maintenance, uploadsOf } from '@yaks/platform/lent'
import { type Converter, extraction, uploaded } from './document-index.ts'

/** What a host lends a store that reads its uploads. */
export type Reading = Lent & {
  /** Read an upload's text, to be cited page by page. */
  converter?: Converter
}

export let extracting = (
  host: Host,
  { store }: { store: Reading },
): Handlers =>
  store.converter
    ? {
      document_extract: maintenance(
        extraction(
          store.graph ?? host.graph,
          uploaded(uploadsOf(host, store), store.converter),
        ),
      ),
    }
    : {}
