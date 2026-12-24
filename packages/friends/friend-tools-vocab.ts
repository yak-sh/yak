import type { VocabDoc } from '@yaks/vocab'
import friends from './vocab/friend-tools.vocab.json' with { type: 'json' }

/** The friend tools a host can lend to an account. */
export let docs: VocabDoc[] = [friends as VocabDoc]
