// The `@yaks/release/vocab` facet: the work a directory of apps owes its
// releases (./effects.ts).
import type { VocabDoc } from '@yaks/vocab'
import json from './vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [json as VocabDoc]
