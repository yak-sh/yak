// The work @yaks/billing's schedules ask of this Worker (@yaks/billing/effects
// `Upkeep`): it needs the phone companies, the vault and the letters, whose
// keys stay here. Each failure is answered as data, so another Worker may ask.
import type { Upkeep } from '@yaks/billing/effects'
import { ended } from '@yaks/workerd/ended'
import type { Env } from './env.ts'
import { waits } from './wake.ts'

export let upkeep = (env: Env): Upkeep => ({
  month: (line, at) =>
    ended(async () => {
      let { month } = await import('./number-upkeep.ts')
      await month(env, line, new Date(at))
    }, waits),
  release: (row, at) =>
    ended(async () => {
      let { finishRelease } = await import('./number-release.ts')
      await finishRelease(env, row, new Date(at))
    }, waits),
  trials: (at) =>
    ended(async () => {
      let { trials } = await import('./trial.ts')
      let n = await trials(env, new Date(at))
      if (n) console.log(`yak-trial: ${n} spaces`)
    }, waits),
})
