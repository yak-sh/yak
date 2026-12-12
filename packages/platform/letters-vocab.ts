// yaks.app's letters to its members (./member-letters.ts): a letter, the
// marks that send it, and a person's unsubscribe.
import type { VocabDoc } from '@yaks/vocab'
import lettersJson from './vocab/letters.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [lettersJson as VocabDoc]
