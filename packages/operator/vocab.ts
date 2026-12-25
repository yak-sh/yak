import type { VocabDoc } from '@yaks/vocab'
import toolsJson from './vocab/operator-tools.vocab.json' with { type: 'json' }
import operatorJson from './vocab/operator.vocab.json' with { type: 'json' }

import screensJson from './vocab/screen-tools.vocab.json' with { type: 'json' }

export let operatorDoc: VocabDoc = operatorJson as VocabDoc

/** What the `@yaks/operator/vocab` facet declares to whoever lists it. */
export let docs: VocabDoc[] = []

/** The Operator store's own words, taken by name: `operator` and `taken` are
 * other packages' words anywhere else. Beside them, the tools that reach a
 * space's Operator and its screens (./tools.ts), which need the reach a host
 * lends. */
export let named: VocabDoc[] = [
  operatorDoc,
  toolsJson as VocabDoc,
  screensJson as VocabDoc,
]

/** Every word of {@link operatorDoc}, as the Operator store's config names them. */
export let words: string[] = Object.keys(operatorDoc.$defs ?? {})
