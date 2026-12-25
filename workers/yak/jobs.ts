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
}

/** Run a platform job by name, marked in the logs with its row: a reset isolate
 * leaves the start mark, which says what was running. */
export let job = (env: Env, name: string, row: Bound): Promise<undefined> => {
  let run = () => jobs[name](env, row)
  return env.CF_ALARM_LOGS_TOKEN
    ? marked(name, run, console.log, { row: row.entity.eid })
    : run()
}
