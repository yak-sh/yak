// The `@yaks/member/tools` facet: who a space or an app is for
// (./space-tools.ts), and one app's roles (./app-role-tools.ts), each over the
// reach a host lends its caller.
import type { Runs } from '@yaks/graph/tools'
import { type RoleReach, runs as roles } from './app-role-tools.ts'
import type { Named } from './seats.ts'
import { type Reach, runs as seats } from './space-tools.ts'

export let runs = (
  host: unknown,
  options: { reach: Reach<Named, Named> & RoleReach },
): Runs => ({ ...seats(host, options), ...roles(host, options) })
