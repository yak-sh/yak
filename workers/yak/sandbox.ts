// The sandboxes of yaks.app's spaces (@yaks/platform/workbench), over this
// Worker's directory and its spend counter.
import { refusedSpend } from '@yaks/billing/standing'
import { workbenches } from '@yaks/platform/workbench'
import * as dir from './directory.ts'
import { bound, type Env } from './env.ts'
import { countedSpend } from './meter.ts'
import { meta } from './speaks.ts'

export let {
  awake,
  signed,
  lent,
  swapped,
  workbench,
  bench,
  destroyed,
  destroyedAll,
  purgedAll,
  storeWorkspace,
  machineSandbox,
  linkedBox,
} = workbenches({
  directory: (env) =>
    dir.directory(bound(env.DIRECTORY, dir.fetch, env as Env)),
  meta,
  stamp: (env, entities) => dir.stamp(env, { entities }),
  count: (env, space, seconds, now) =>
    countedSpend(env, space, 0, seconds, now),
  refused: (space, env, more, now) =>
    refusedSpend(space, 'seconds', env, more, now),
})
