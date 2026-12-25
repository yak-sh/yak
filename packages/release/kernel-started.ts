// What a newly deployed kernel starts with: recently used app Stores awake, the
// toolkit packages its catalog names compiled before a release names them
// (@yaks/esbuild/app-compiler `toolkitCompiled`), and the apex's pages the old
// kernel drew taken out of Site's cache, which keeps them a day
// (@yaks/serving/kept `APEX`). Reading the directory's current rows works while
// its object is still serving the previous code.
import type { Clock } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import type { Built } from '@yaks/query'
import { SITE_TAG } from '@yaks/serving/kept'
import { wakeRecentStores } from '@yaks/store/store-waking'
import { caught } from '@yaks/workerd/defects'
import { purge, type Purgers } from '@yaks/workerd/purge'
import { toolkitCompiled } from './compiler.ts'

/** What a host lends its new kernel's start. */
export type Starting = Parameters<typeof toolkitCompiled>[0] & {
  /** the app Stores, where the host has them */
  STORE?: Children
  PURGER?: Purgers
  CLOCK?: Clock
}

/** Wake, compile and purge for a new kernel. A purge that fails throws, so its
 * caller can try again; a package that fails to compile is reported, and the
 * first release that names it compiles it. */
export let kernelStarted = async (
  env: Starting,
  query: (line: Built) => Promise<Bundle[]>,
): Promise<void> => {
  await Promise.all([
    env.STORE && wakeRecentStores(
      env.STORE,
      query,
      (error, store) => caught(error, { request: 'deploy store wake', store }),
      env.CLOCK?.now(),
      env.CLOCK,
    ),
    toolkitCompiled(env).catch((error) =>
      caught(error, { request: 'deploy toolkit compile' })
    ),
    purge(env.PURGER, [SITE_TAG]),
  ])
}
