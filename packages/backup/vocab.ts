import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }

/** The recorded head of a backup witness. */
export let docs: VocabDoc[] = [doc as VocabDoc]
