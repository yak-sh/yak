// The `@yaks/directory/vocab` facet: the words of the store that keeps the
// directory, the edge purges it owes and the delivery a trash mark owes.
import type { VocabDoc } from '@yaks/vocab'
import { docs as directory } from './directory-vocab.ts'
import { docs as pages } from './pages-vocab.ts'
import trashJson from './vocab/trash.vocab.json' with { type: 'json' }
export let docs: VocabDoc[] = [...directory, ...pages, trashJson as VocabDoc]
