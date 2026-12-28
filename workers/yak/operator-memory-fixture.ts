import {
  operatorMemories,
  type OperatorMemory,
} from '@yaks/operator/operator-in-memory'
import { memoryPlan } from './operator-store.ts'

/** The hosted Operator's store in memory, including the platform's admin tools. */
export let operatorMemory: OperatorMemory = operatorMemories(await memoryPlan())
