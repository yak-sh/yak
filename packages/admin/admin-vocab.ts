import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab/admin.vocab.json' with { type: 'json' }

export let adminDoc: VocabDoc = doc as VocabDoc

/** The `yak/admin` vocab facet: what the platform's admin reads of budgets
 * and fees. */
export let docs: VocabDoc[] = [adminDoc]
