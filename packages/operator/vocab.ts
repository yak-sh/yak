import type { VocabDoc } from '@yaks/vocab'
import operatorJson from './vocab/operator.vocab.json' with { type: 'json' }

export let operatorDoc: VocabDoc = operatorJson as VocabDoc

/** What the `@yaks/operator/vocab` facet declares to whoever lists it. */
export let docs: VocabDoc[] = []

/** The Operator store's own words, taken by name: `operator` and `taken` are
 * other packages' words anywhere else. */
export let named: VocabDoc[] = [operatorDoc]

/** Every word of {@link named}, as the Operator store's config names them. */
export let words: string[] = Object.keys(operatorDoc.$defs ?? {})
