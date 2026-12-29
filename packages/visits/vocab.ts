// Visitor counts and the admin Funnel’s ad reports.
import type { VocabDoc } from '@yaks/vocab'
import statsJson from './vocab/stats-tools.vocab.json' with { type: 'json' }

import adsJson from './vocab/ad-report.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [statsJson as VocabDoc, adsJson as VocabDoc]
