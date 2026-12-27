// The ids a managed browser run is kept under, each derived from who runs it.
import type { Site } from '@yaks/browser/site'
import { identityEid } from '@yaks/graph'
import { EXTENSION_ID, extensionSite } from './managed-sites.ts'
import type { Lease } from './managed-wire.ts'

type Member = Pick<Lease, 'space' | 'person'>

export let browserId = (s: unknown): s is string =>
  typeof s == 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s)

/** The sign-in state one person keeps for a connection in a space. */
export let browserRevision = (connection: string, who: Member): string =>
  identityEid('browser_sign_in', [connection, who.space, who.person])

/** Where the vault keeps the sign-in state of a {@link browserRevision}. */
export let savedId = (revision: string): string =>
  identityEid('browser_sign_in', [revision])

/** Where the vault keeps a run's cookies while it is open. */
export let checkpointId = (run: string): string =>
  identityEid('browser_checkpoint', [run])

/** An extension run is its person's in its space, apart from any connection:
 * it signs in to nothing. */
export let extensionRun = (who: Member): string =>
  identityEid('browser_extension', [who.space, who.person])

export let extensionLogin = (apex: string, who: Member): {
  connection: string
  row: undefined
  site: Site
  name: string
} => ({
  connection: extensionRun(who),
  row: undefined,
  site: extensionSite(apex),
  name: EXTENSION_ID,
})
