// The deploy's compile step (@yaks/platform/app-compiler), its seconds counted
// in this Worker's directory.
import * as compiler from '@yaks/platform/app-compiler'
import type { Env } from './env.ts'
import { countedSpend } from './meter.ts'

let count: compiler.Count = (env, ...spent) =>
  countedSpend(env as Env, ...spent)

export let compiled = compiler.compiled(count)
export let compileEntry = compiler.compileEntry(count)
