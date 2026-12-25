// The `@yaks/documents` graph facet: a document's pages kept with it, in a store whose
// words have them (./document-graph.ts).
import type { Plugin } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { documentPages } from './document-graph.ts'
import type { Converter } from './document-index.ts'
import { seeable, supported } from './documents.ts'

export let plugins = (
  host: Pick<Host, 'vocab'>,
  { converter }: { converter?: Converter } = {},
): Plugin[] =>
  host.vocab.comp('document_page')
    ? [documentPages(converter?.pictures ? seeable : supported)]
    : []
