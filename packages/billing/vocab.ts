// The meter's words: what a space used this month and what is held of it.
import type { VocabDoc } from '@yaks/vocab'
import meterJson from './vocab/meter.vocab.json' with { type: 'json' }
export let docs: VocabDoc[] = [meterJson as VocabDoc]
