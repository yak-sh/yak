import type { VocabDoc } from '@yaks/vocab'
import numbers from './vocab/number-tools.vocab.json' with { type: 'json' }

/** The number tools a host can lend to a space. */
export let docs: VocabDoc[] = [numbers as VocabDoc]
