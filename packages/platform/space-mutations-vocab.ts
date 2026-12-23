import type { VocabDoc } from '@yaks/vocab'
import spaces from './vocab/space-mutations.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [spaces as VocabDoc]
