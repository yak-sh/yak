import type { VocabDoc } from '@yaks/vocab'
import operators from './vocab/operator-tools.vocab.json' with { type: 'json' }

/** The Operator and conversation tools a host can lend to a person. */
export let docs: VocabDoc[] = [operators as VocabDoc]
