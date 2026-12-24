// The deploy's compile step (@yaks/platform/app-compiler), its seconds counted
// in this Worker's directory.
import { refusedSpend } from '@yaks/billing/standing'
import * as compiler from '@yaks/platform/app-compiler'
import type { Env } from './env.ts'
import { countedSpend } from './meter.ts'

let count: compiler.Count = (env, ...spent) =>
  countedSpend(env as Env, ...spent)

let refused: compiler.Refused = (space, env) =>
  refusedSpend(space, 'seconds', env)

export let compiled = compiler.compiled(count, refused)
export let compileEntry = compiler.compileEntry(count, refused)
