import { ram } from '@yaks/ram'
import { group } from './mod.ts'
import {
  options as trackerOptions,
  store as trackerStore,
  vocab as trackerVocab,
} from './hosted/core.ts'
import { door as trackerDoor } from './hosted/door.ts'
import { appReports } from './intake.ts'
import { batch as trackerBatch } from './hosted/queue.ts'
import { scopeOf } from './hosted/worker.ts'
import type { Bundle } from '@yaks/graph'

/** The hosted tracker with a graph per scope, no network or durable objects. */
export let hostedTracker = (
  secret: string,
  repair: (
    scope: string,
    reports: ReturnType<typeof appReports>,
  ) => Promise<unknown>,
) => {
  let trackers = new Map<string, ReturnType<typeof trackerStore>>()
  let tracker = (scope: string) => {
    let held = trackers.get(scope)
    if (!held) {
      trackers.set(
        scope,
        held = trackerStore(ram(trackerVocab, trackerOptions), {
          sink: () => {},
        }),
      )
    }
    return held
  }
  return {
    TRACKER: {
      fetch: (request: Request) => {
        let scope = scopeOf(new URL(request.url))
        if (!scope) {
          return Promise.resolve(
            Response.json({ error: 'tracker scope required' }, {
              status: 400,
            }),
          )
        }
        return trackerDoor(tracker(scope), scope, secret)(request)
      },
    },
    ERRORS: {
      send: async (rows: Bundle[]) => {
        let { scope } = trackerBatch(rows)
        let target = tracker(scope)
        await target.ingest(rows)
        let reports = appReports(rows)
        if (reports.length) {
          await repair(scope, reports)
        }
        for (let row of rows.filter((row) => row.error)) {
          await group(
            target.graph,
            row.entity.eid,
          )
        }
      },
    },
    clear: () => trackers.clear(),
  }
}
