// The sandboxes of yaks.app's spaces (@yaks/sandbox/workbench), over this
// Worker's directory and its spend counter.
import { refusedSpend } from '@yaks/billing/standing'
import { granted, Refused } from '@yaks/egress'
import { keyring } from '@yaks/identity/grants'
import type { Space } from '@yaks/platform/directory-types'
import { apex, spaceHost } from '@yaks/platform/host'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { sandboxBusy } from '@yaks/platform/plan-words'
import {
  AWAKE,
  BUILD_SECONDS,
  CODERS_AWAKE,
  MACHINES_AWAKE,
  paid,
  planName,
} from '@yaks/platform/plans'
import { WOKE } from '@yaks/platform/stages'
import { workbenches } from '@yaks/sandbox/workbench'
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
} = workbenches<Space>({
  grants: (env) =>
    keyring(
      env.OAUTH_KV,
      dir.directory(bound(env.DIRECTORY, dir.fetch, env as Env)),
    ),
  meta,
  stamp: (env, entities) => dir.stamp(env, { entities }),
  count: (env, space, seconds, now) =>
    countedSpend(env, space, 0, seconds, now),
  refused: (space, env, more, now) =>
    refusedSpend(space, 'seconds', env, more, now),
  directory: PLATFORM_STORE,
  apex,
  spaceHost,
  egress: { granted, Refused },
  woke: WOKE,
  plans: {
    build: BUILD_SECONDS,
    awake: (space) => AWAKE[space.tier ?? 'free'],
    machines: MACHINES_AWAKE,
    coders: CODERS_AWAKE,
    paid: (space) => paid(space.tier),
    name: (space) => planName(space.tier),
    busy: sandboxBusy,
  },
})
