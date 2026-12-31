// The caller's verified identity and authority on an app request.
import type { Bundle } from '@yaks/graph'
import type { Withholds } from '@yaks/model'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
import { APP_ROLES, FRIEND_READER, MADE_UP, PASSES } from './names.ts'
import type { Role } from './directory-types.ts'
import { agentEid, agentRow, instrumentEid } from './instrument.ts'

/** The authority retained by a service order or delayed operation. */
export type ServiceAuthority = {
  person: string
  app: string
  space: string
  service: string
  connection: string
  operation: string
  /** The source app's worker vouched for the person as its customer when
   * this call began, which stands for their use of a private source app. */
  customer?: true
}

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
  /** Guest instruments this caller may read as. An explicit empty list claims none. */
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
  /** A person an app test made up, standing only on the test's branch. */
  madeUp?: true
  /** An Operator panel admitted to the content conversation for this app. */
  contentApp?: string
  /** The instrument the kernel verified, independent of the person's level. */
  via?: string
  /** How that instrument first came to the app, as its cookie said when the
   * app's worker was handed the visit (@yaks/visits/arrival `packed`). */
  arrived?: string
  /** The role above is held by a grant on the one app this request is for,
   * not by a seat on the space's roster (T-37615). A guest of one app reads
   * and writes that app's data and sees its page exactly as a member does, and
   * reaches nothing else in the space — its files included, since writing an
   * app's bytes stays a member's act (apps.ts, public/docs/sharing.md). */
  guest?: boolean
  /** A stranger at a private published app, served it from its sample or
   * from a store of their own (@yaks/visits/visits): `kept` once that store
   * became an app of theirs. Their role is that store's, and it never reaches
   * the floors only an owner stands on (graph.ts `VISITING`). */
  visit?: { kept: boolean }
  /** The app's own worker came back for this person, holding the grant the
   * kernel sealed when it handed them to it: the app chose to serve them, so
   * they are its customer, whatever their standing in its store. A customer
   * uses the services the app calls as themselves (@yaks/selling/service-call
   * `serviceUser`); it opens nothing of the app's store. */
  customer?: true
  /** The unix second the credential this caller came in on dies at: the
   * cookie's `exp`, or a page token's. A sandboxed app's page token is minted
   * to die with it (page-token.ts). */
  until?: number
  /** The revocable browser credential behind a page token. */
  session?: string
  /** The caller came in on a sign-in lent to one render (@yaks/platform/seal
   * `render`), which names no session row, and neither does its page token. */
  render?: true
  /** That render is a look (look.ts), asked for by this platform admin: the
   * page reads as the person sees it and changes nothing. */
  look?: string
  /** Whether the app's access lets this caller in, where a door that admits
   * strangers to some commands asks (@yaks/connector/app-command `admits`). */
  reads?: boolean
  /** The passes this browser holds on the app, working now, by their `pass`
   * rows' eids (@yaks/member/pass-links): what a caller who holds nothing else
   * reads, changes and uploads there. */
  passes?: string[]
  /** One of those passes lets its holder change rows, which the store holds
   * to the rows it names. */
  passWrites?: boolean
  /** The working passes of a caller who holds a role here already. They stand
   * by that role; the passes are told to the app's worker, which may serve
   * what a pass is for (a household's own replies), and change nothing. */
  holds?: string[]
}

/** A signed-out caller. */
export let nobody: Who = { person: null, role: null }

/** The headers an app is handed in the cookie's place. */
export let vouched = (who: Who): Record<string, string> => ({
  ...(who.person ? { 'x-yak-person': who.person } : {}),
  ...(who.person && who.actor ? { 'x-yak-actor': who.actor } : {}),
  ...(who.role ? { 'x-yak-role': who.role } : {}),
  ...(who.roles ? { [APP_ROLES]: who.roles.join(',') } : {}),
  ...(who.via ? { 'x-yak-via': instrumentEid(who.via) } : {}),
  ...(who.browsers ? { 'x-yak-browsers': who.browsers.join(',') } : {}),
  ...(who.administrative ? { 'x-yak-administrative': '1' } : {}),
  ...(who.friend ? { [FRIEND_READER]: '1' } : {}),
  ...(who.visit ? { 'x-yak-visit': '1' } : {}),
  ...(who.madeUp ? { [MADE_UP]: '1' } : {}),
  ...(who.passes?.length ? { [PASSES]: who.passes.join(',') } : {}),
})

/** The caller a store was handed, read back off the headers {@link vouched}
 * wrote, so a store can vouch the same caller to another store. The headers
 * say that a stranger is visiting, never whether their store is kept yet.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let who = { person: 'ada', role: 'editor' as const, via: crypto.randomUUID() }
 * assertEquals(vouched(vouchedAs(new Headers(vouched(who)))), vouched(who))
 * ```
 */
export let vouchedAs = (headers: Headers): Who => {
  let browsers = headers.get('x-yak-browsers')
  return {
    person: headers.get('x-yak-person'),
    role: headers.get('x-yak-role') as Role | null,
    ...(headers.has(APP_ROLES)
      ? { roles: headers.get(APP_ROLES)!.split(',') }
      : {}),
    ...(headers.has('x-yak-actor')
      ? { actor: headers.get('x-yak-actor')! }
      : {}),
    ...(headers.has('x-yak-via') ? { via: headers.get('x-yak-via')! } : {}),
    ...(browsers != null
      ? { browsers: browsers.split(',').filter(Boolean) }
      : {}),
    ...(headers.get('x-yak-administrative') == '1'
      ? { administrative: true }
      : {}),
    ...(headers.has(FRIEND_READER) ? { friend: true } : {}),
    ...(headers.has(MADE_UP) ? { madeUp: true as const } : {}),
    ...(headers.get('x-yak-visit') == '1' ? { visit: { kept: false } } : {}),
    ...(headers.get(PASSES)
      ? { passes: headers.get(PASSES)!.split(',').filter(Boolean) }
      : {}),
  }
}

/** The writer a platform record of this caller's act names (M-31958): the
 * agent holding the person's credential, or the person at their own browser.
 * `rows` is the agent's directory row, written with the record. */
export let acting = (who: Who): { who: Who; rows: Bundle[] } =>
  who.person && who.agent && !who.actor
    ? {
      who: { ...who, actor: agentEid(who.person, who.agent) },
      rows: [agentRow(who.person, who.agent)],
    }
    : { who, rows: [] }

/** A call as its door names it: the person, and the verified credential. */
export type Calls = {
  person: string
  who?: {
    actor?: string
    agent?: string
    withholds?: Withholds
    instrument?: string
  }
}

/** This caller at one permission level. A door's verified credential names
 * the instrument; internal callers that name none keep the person's byline. */
export let asCaller = (ctx: Calls, role: Who['role']): Who => ({
  person: ctx.person,
  role,
  ...(ctx.who?.actor ? { actor: ctx.who.actor } : {}),
  ...(ctx.who?.agent ? { agent: ctx.who.agent } : {}),
  ...(ctx.who?.withholds ? { withholds: ctx.who.withholds } : {}),
  ...(ctx.who?.instrument ? { via: ctx.who.instrument } : {}),
})
