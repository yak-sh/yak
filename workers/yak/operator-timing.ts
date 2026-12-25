// The kernel lends its bounded tracker queue for Operator turn timing.
import {
  measuredModel as measuring,
  recordTurns as record,
  turnsEnded as ended,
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
  recordTurns(env, [[turn, parts]])

export let recordTurns = (
  env: Env,
  measured: [turn: Turn, parts: Part[]][],
): void => record(boundedEnv(env), measured)

export let turnsEnded = (
  env: Env,
  turns: [turn: Turn, at: number][],
  end?: number,
): void => ended(boundedEnv(env), turns, end)

export let measuredModel = (env: Env, model: Model, provider: string): Model =>
  measuring(boundedEnv(env), model, provider)
