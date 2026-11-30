import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }

/** Historical and genealogical research entities. */
export let researchDoc: VocabDoc = doc

/** The package's vocabulary documents. */
export let docs: VocabDoc[] = [researchDoc]
