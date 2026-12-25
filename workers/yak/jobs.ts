import { ledgerOf } from './visit.ts'
// The platform's own jobs, which only the directory runs: each sweep its wake
// row's kind names, and a held number's month. A platform facet's rule asks
// for one by name (@yaks/platform/lent `job`), and the directory's Store lends
// them with its bindings (graph.ts `Stored`). Each job is imported when it
// first runs, so composing a store never loads one.
import type { Bound } from '@yaks/graph'
import { marked } from '@yaks/cloudflare/alarm-logs'
import type { Env } from './env.ts'
import { reporting } from './wake.ts'

/** A platform job: the row whose rule asked for it, run with the directory's
 * bindings. */
export type Job = (env: Env, row: Bound) => Promise<undefined>

let jobs: Record<string, Job> = {
  // The trash sweep: abandonments with no person and unreferenced file pins.
  trash: (env, row) =>
    reporting(env, row, async (spent) => {
      let { collected } = await import('./erase.ts')
      return await collected(env, new Date(row.Now.at), spent)
    }),
  // The hourly meter: each store's counts, read into the directory, every
  // model call's hold its caller died holding released (model-spend.ts
  // `expired`), and each bought number's calls charged, let go only the ways
  // its space allows, and its texts pointed here (number-upkeep.ts). The user
  // agents an ad's click left with no sign-up are dropped (arrivals.ts
  // `forgotten`).
  meter: (env, row) =>
    reporting(env, row, async () => {
      let now = new Date(row.Now.at)
      let { expired } = await import('./model-spend.ts')
      let n = await expired(env, now)
      if (n) console.log(`yak-meter: ${n} expired model holds released`)
      let { metered } = await import('./usage.ts')
      await metered(env, now)
      let { allowed, minutes, orders, pointed } = await import(
        './number-upkeep.ts'
      )
      let met = (await import('./phone-slow.ts')).tally()
      await orders(env, now, met)
      await minutes(env, now, met)
      await allowed(env, now, met)
      await pointed(env, met)
      await met.settle(env, now.getTime())
      let { expireReferences } = await import('@yaks/selling/reference-files')
      await expireReferences(env.BLOBS, now.getTime())
      let { forgotten } = await import('@yaks/visits/arrivals')
      await forgotten(ledgerOf(env), now)
    }),
  phone_release: async (env, row) => {
    let { finishRelease } = await import('./number-release.ts')
    await finishRelease(env, row.entity.eid, new Date(row.Now.at))
  },
  // A held number's month (number-upkeep.ts `month`).
  lines: async (env, row) => {
    let { month } = await import('./number-upkeep.ts')
    await month(env, row.entity.eid, new Date(row.Now.at))
  },
  // The trial sweep (trial.ts): trials begun and kept, and their notes sent.
  plan_trial: (env, row) =>
    reporting(env, row, async () => {
      let { trials } = await import('./trial.ts')
      let n = await trials(env, new Date(row.Now.at))
      if (n) console.log(`yak-trial: ${n} spaces`)
    }),
}

/** Run a platform job by name, marked in the logs with its row: a reset isolate
 * leaves the start mark, which says what was running. */
export let job = (env: Env, name: string, row: Bound): Promise<undefined> => {
  let run = () => jobs[name](env, row)
  return env.CF_ALARM_LOGS_TOKEN
    ? marked(name, run, console.log, { row: row.entity.eid })
    : run()
}
