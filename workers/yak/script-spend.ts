// Lend the scripts a space runs (@yaks/billing/script-spend) this Worker's
// ledger and clock.
import * as spend from '@yaks/billing/script-spend'
import type { ScriptBill } from '@yaks/billing/script-spend'
import type { ScriptTrace } from '@yaks/code-mode/worker-loader'
import type { Env } from './env.ts'
import { ledger } from './model-spend.ts'

export { RUNS, type ScriptBill, tooManyRuns } from '@yaks/billing/script-spend'

let clock = (env: Env) => () => env.CLOCK?.now() ?? Date.now()

export let reserveScript = (env: Env, bill: ScriptBill) =>
  spend.reserveScript(ledger(env), bill, clock(env))
export let settleScript = (env: Env, call: string, events: ScriptTrace[]) =>
  spend.settleScript(ledger(env), call, events)
export let browseScript = <T>(
  env: Env,
  bill: ScriptBill,
  work: () => Promise<T>,
): Promise<T> => spend.browseScript(ledger(env), bill, work, clock(env))
