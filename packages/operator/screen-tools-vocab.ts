import type { VocabDoc } from '@yaks/vocab'
import screen from './vocab/screen-tools.vocab.json' with { type: 'json' }

/** The screen tools a host can lend to an account. */
export let docs: VocabDoc[] = [screen as VocabDoc]
