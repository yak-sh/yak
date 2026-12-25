// The work a directory of apps owes its releases (./effects.ts), apart from the
// app tools ./vocab.ts declares beside it, so the `build` Worker
// (./build-worker.ts) bundles none of what their descriptions quote.
import type { VocabDoc } from '@yaks/vocab'
import json from './vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [json as VocabDoc]
