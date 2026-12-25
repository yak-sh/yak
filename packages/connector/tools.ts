// The `@yaks/connector/tools` facet: `feedback` and `about`
// (./support-tools.ts), the pair that lists and runs commands
// (./command-tools.ts), and `guide` (./guide-tools.ts), each over the reach a host lends its caller.
import type { Runs } from '@yaks/graph/tools'
import type { App, Space } from '@yaks/platform/directory-types'
import { type ReachingCommands, runs as commands } from './command-tools.ts'
import { type Guiding, runs as guide } from './guide-tools.ts'
import { runs as support, type Supporting } from './support-tools.ts'

export let runs = <A extends { space: Space; app: App }>(
  host: unknown,
  options: { reach: Supporting & ReachingCommands<A> & Guiding },
): Runs => ({
  ...support(host, options),
  ...commands(host, options),
  ...guide(host, options),
})
