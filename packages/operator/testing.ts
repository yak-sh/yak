/**
 * The Operator's in-memory fixture: its own plan, composed with its own
 * packages alone, over rows in memory. What a host lends (yaks.app's admin
 * tools, its Worker's doors) is composed by that host's fixture with
 * ./operator-in-memory.ts.
 *
 * @module
 */
import { operatorConfig } from './operator-config.ts'
import { operatorMemories, type OperatorMemory } from './operator-in-memory.ts'
import { inMemory, planFor, wordsFor } from './operator-plan.ts'
// Written from the config by workers/yak/gen.ts, as the Worker's loaders are.
import { load, vocabFacets } from './testing-load.ts'

export {
  callable,
  operatorModel,
  overheard,
  promptOf,
} from './operator-in-memory.ts'

let config = operatorConfig()
// A store speaks its whole config's words, those of what memory leaves out too.
let words = wordsFor(config, vocabFacets)

/** A store of the Operator's over memory. */
export let operatorMemory: OperatorMemory = operatorMemories(
  await planFor(inMemory(config), load, words)(),
)
