// The caller's verified identity and authority on an app request.
import type { ServiceAuthority } from '@yaks/connections'
import type { Withholds } from '@yaks/model'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
import type { Role } from './directory-types.ts'

export type Who = {
  /** The bearer covers this app's data and optionally its commands. */
  appToken?: { readOnly: boolean }
  /** A customer operation, never merchant store membership. */
  service?: ServiceAuthority
  /** Explicit platform administrative access, vouched by the kernel. */
  administrative?: boolean
  person: string | null
  /** Display name, when it arrived with this person’s routing snapshot. */
  title?: string | null
  skin?: string
  sidecar?: SidecarFold
  /** Earlier guest instruments this person claimed, freshly read from the directory. */
  browsers?: string[]
  /** The writer credited for work authorized by this person. */
  actor?: string
  /** The agent this person's credential is held by (a connector client, the
   * CLI), by its name; absent for the person at their own browser. */
  agent?: string
  /** The outputs that agent's calls may start no model for. */
  withholds?: Withholds
  role: Role | null
  friend?: boolean
  roles?: string[]
  /** An Operator panel admitted to the content conversation for this app. */
  contentApp?: string
  /** The instrument the kernel verified, independent of the person's level. */
  via?: string
  /** How that instrument first came to the app, as its cookie said when the
   * app's worker was handed the visit (@yaks/platform/arrival `packed`). */
  arrived?: string
  /** The role above is held by a grant on the one app this request is for,
   * not by a seat on the space's roster (T-37615). A guest of one app reads
   * and writes that app's data and sees its page exactly as a member does, and
   * reaches nothing else in the space — its files included, since writing an
   * app's bytes stays a member's act (apps.ts, public/docs/sharing.md). */
  guest?: boolean
  /** A stranger at a private published app, served it from its sample or
   * from a store of their own (@yaks/platform/visits): `kept` once that store
   * became an app of theirs. Their role is that store's, and it never reaches
   * the floors only an owner stands on (graph.ts `VISITING`). */
  visit?: { kept: boolean }
  /** The app's own worker came back for this person, holding the grant the
   * kernel sealed when it handed them to it: the app chose to serve them, so
   * they are its customer, whatever their standing in its store. A customer
   * uses the services the app calls as themselves (service-call.ts
   * `serviceUser`); it opens nothing of the app's store. */
  customer?: true
  /** The unix second the credential this caller came in on dies at: the
   * cookie's `exp`, or a page token's. A sandboxed app's page token is minted
   * to die with it (page-token.ts). */
  until?: number
  /** The revocable browser credential behind a page token. */
  session?: string
  /** The caller came in on a sign-in lent to one render (lib/token.ts
   * `render`), which names no session row, and neither does its page token. */
  render?: true
  /** That render is a look (look.ts), asked for by this platform admin: the
   * page reads as the person sees it and changes nothing. */
  look?: string
  /** Whether the app's access lets this caller in, where a door that admits
   * strangers to some commands asks (@yaks/platform/app-command `admits`). */
  reads?: boolean
  /** The passes this browser holds on the app, working now, by their `pass`
   * rows' eids (@yaks/platform/passes): what a caller who holds nothing else
   * reads and uploads there. */
  passes?: string[]
}
