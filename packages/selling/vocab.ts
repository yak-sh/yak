// The words selling adds to an app's store: fundraising's offers, purchases
// and pages (./fundraising.ts).
import type { VocabDoc } from '@yaks/vocab'
import fundraisingJson from './vocab/fundraising.vocab.json' with {
  type: 'json',
}

export let docs: VocabDoc[] = [fundraisingJson as VocabDoc]
