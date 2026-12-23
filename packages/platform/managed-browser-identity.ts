// The ids a managed browser run is kept under, each derived from who runs it.
import type { Site } from '@yaks/browser/site'
import { identityEid } from '@yaks/graph'
import { apex, type Host } from './host.ts'
import { EXTENSION_ID, extensionSite } from './managed-browser-sites.ts'
import type { Lease } from './managed-browser-wire.ts'

type Member = Pick<Lease, 'space' | 'person'>

export let browserId = (s: unknown): s is string =>
  typeof s == 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s)

/** The sign-in state one person keeps for a connection in a space. */
export let browserRevision = (connection: string, who: Member): string =>
  identityEid('browser_sign_in', [connection, who.space, who.person])

/** An extension run is its person's in its space, apart from any connection:
 * it signs in to nothing. */
export let extensionRun = (who: Member): string =>
  identityEid('browser_extension', [who.space, who.person])

export let extensionLogin = (env: Host, who: Member): {
  connection: string
  row: undefined
  site: Site
  name: string
} => ({
  connection: extensionRun(who),
  row: undefined,
  site: extensionSite(apex(env)),
  name: EXTENSION_ID,
})
