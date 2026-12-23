// What a page is told of its own reports (@yaks/platform/app-errors), over
// the repairs this Worker's Operator stores have underway.
import { repairStatus as statuses } from '@yaks/platform/app-errors'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import type { Who } from './session.ts'

export let repairStatus = (
  env: Env,
  space: Space,
  who: Who,
  app?: string,
  report?: { reportKey: string; index: number },
) =>
  statuses(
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
