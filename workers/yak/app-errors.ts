// A space's tracker (@yaks/tracker/space-tracker) over this Worker's request
// tally and failure reporter, and what a page is told of its own reports, over
// the repairs this Worker's Operator stores have underway.
import { spaceTracker } from '@yaks/tracker/space-tracker'
import type { Space } from '@yaks/platform/directory-types'
import { caught } from '@yaks/workerd/defects'
import { elapsed, recall, writing } from '@yaks/workerd/hops'
import type { Env } from './env.ts'
import type { Who } from '@yaks/platform/caller'

export let tracked = spaceTracker({ caught, elapsed, recall, writing })
export let { errorsAt, metIn } = tracked

export let repairStatus = (
  env: Env,
  space: Space,
  who: Who,
  app?: string,
  report?: { reportKey: string; index: number },
) =>
  tracked.repairStatus(
    env,
    space,
    who,
    async (ids) => {
      let { storeRepairs } = await import('./build-door.ts')
      return await storeRepairs(env, space, who, ids)
    },
    app,
    report,
  )
