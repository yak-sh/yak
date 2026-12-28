import { operatorConfig } from '../operator-config.ts'
import { operatorStores, type Stores } from '../operator-durable.ts'
import { load, vocabFacets } from '../testing-load.ts'

/** The Operator's own SQLite store, with no host-specific tools or models. */
export let { open: operatorStore, vocab: operatorVocab }: Pick<
  Stores,
  'open' | 'vocab'
> = operatorStores({
  config: operatorConfig(),
  load,
  vocabFacets,
  embedder: { provider: 'fixture', model: 'fixture' },
})
