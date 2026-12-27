// yaks.app's Operator's stores (@yaks/operator/operator-durable): its config,
// how its facets load in a Worker, and the model every store's vectors are
// made by.
import { operatorStores } from '@yaks/operator/operator-durable'
import { operatorConfig } from './config.ts'
import { EMBEDDER } from './embedding-model.ts'
import { load, vocabFacets } from './operator-load.ts'

export let {
  vocab: operatorVocab,
  numbers: NUMBERS,
  reading: operatorReading,
  plan: operatorPlan,
  memory: memoryPlan,
  compose: operatorCompose,
  open: operatorStore,
} = operatorStores({
  config: operatorConfig,
  load,
  vocabFacets,
  embedder: EMBEDDER,
})
