// Whereabouts (@yaks/directory/whereabouts) and rough places
// (@yaks/directory/located), over this Worker's directory.
import { locatingIn } from '@yaks/directory/located'
import { type Kept, whereaboutsIn } from '@yaks/directory/whereabouts'
import type { Bundle } from '@yaks/graph'
import type { Host } from '@yaks/platform/host'
import type { Line } from '@yaks/query'
import { KERNEL } from '@yaks/store/meta'
import { directory, fetch } from './directory.ts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'

/** The directory, read and written as the kernel. */
export let kept = (env: Pick<Env, 'STORE'>): Promise<Kept> => {
  let store = meta(env)
  return Promise.resolve({
    read: (q) => store.query(q as Line) as Promise<Bundle[]>,
    apply: (bundles) => store.apply(bundles, KERNEL),
    whereabouts: directory({ fetch: (req) => fetch(req, env) }).whereabouts,
  })
}

export let {
  present,
  whereaboutsOf,
  seen,
  whereaboutsItem,
  whereaboutsShow,
} = whereaboutsIn<Pick<Env, 'STORE'> & Host>({ kept })

export let { connected, billedTo } = locatingIn<Pick<Env, 'STORE'>>({ kept })
