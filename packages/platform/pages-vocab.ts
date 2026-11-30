// The directory's owed edge purges (workers/yak facets/pages-graph.ts): the
// purge a write owes, kept as stored work until it lands.
import type { VocabDoc } from '@yaks/vocab'
import pagesJson from './vocab/pages.vocab.json' with { type: 'json' }
export let docs: VocabDoc[] = [pagesJson as VocabDoc]
