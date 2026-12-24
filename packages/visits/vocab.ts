// The declaration of `app_stats`, plugin @yaks/visits's: who visited an app.
import type { VocabDoc } from '@yaks/vocab'
import statsJson from './vocab/stats-tools.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [statsJson as VocabDoc]
