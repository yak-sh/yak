// The `@yaks/connector/tools` facet: `feedback` and `about`
// (./support-tools.ts), and the pair that lists and runs commands
// (./command-tools.ts), each over the reach a host lends its caller.
import type { Runs } from '@yaks/graph/tools'
import type { App, Space } from '@yaks/platform/directory-types'
import { type ReachingCommands, runs as commands } from './command-tools.ts'
import { runs as support, type Supporting } from './support-tools.ts'

export let runs = <A extends { space: Space; app: App }>(
  host: unknown,
  options: { reach: Supporting & ReachingCommands<A> },
): Runs => ({ ...support(host, options), ...commands(host, options) })
