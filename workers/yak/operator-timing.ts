// The kernel lends its bounded tracker queue for Operator turn timing.
import {
  measuredModel as measuring,
  recordTurn as record,
  turnEnded as ended,
} from '@yaks/operator/operator-measure'
import type { Part, Turn } from '@yaks/operator/operator-timing'
import type { Model } from '@yaks/model'
import { boundedEnv } from './bounded-env.ts'
import type { Env } from './env.ts'

export {
  calledFor,
  modelStarting,
  partOf,
  recording,
  stagedFor,
  stagedSince,
  timed,
  toolCalled,
  toolStaged,
  turnAt,
  waitedSince,
} from '@yaks/operator/operator-measure'

export let recordTurn = (env: Env, turn: Turn, ...parts: Part[]): void =>
  record(boundedEnv(env), turn, ...parts)

export let turnEnded = (env: Env, turn: Turn, at: number, end?: number): void =>
  ended(boundedEnv(env), turn, at, end)

export let measuredModel = (env: Env, model: Model, provider: string): Model =>
  measuring(boundedEnv(env), model, provider)
