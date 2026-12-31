// The connections verbs (@yaks/connections) bound to a host's directory and
// vault, and the reads of a space's connections that its pages, tools and
// Operator share. The host lends how it reaches its directory; everything else
// here is the package's.
import {
  CONNECTION,
  type Ctx,
  holds,
  type Integration,
  known,
  knownAll,
  knownIn,
  type Owners,
  type Read,
  REFUSED,
  USES,
  visitorPolicy,
  visitorsAllowed,
} from './mod.ts'
import { edgeEid } from '@yaks/edge'
import type { Clock } from '@yaks/fp'
import type { Bundle, Comp, Taken } from '@yaks/graph'
import { line } from '@yaks/query'
import { SECRET } from '@yaks/secrets'
import { EID, refuse } from '@yaks/tools/arguments'
import { background, caught, observer } from '@yaks/workerd/defects'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory as Whole } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { gmailMailboxOf, mailboxQuery, mailboxReady } from './gmail-mailbox.ts'
import { type Host, url } from '@yaks/platform/host'
import { sandboxed } from '@yaks/platform/installs'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { ceilings } from '@yaks/platform/plans'
import { enabling, integrationLogo } from '@yaks/platform/routes'
import { connectionsPath } from './connections-page.ts'
import { connectionsRefused } from '@yaks/platform/plan-words'
import { type Vaulting, vaultOf } from './vault.ts'
import { sampling } from '@yaks/platform/directory-types'

/** What the reads take from a host's environment: its address, its vault, its
 * clock and, in a test, the services a call reaches. */
export type ConnectionEnv = Host & Vaulting & {
  CLOCK?: Clock
  CONNECTION_FETCH?: typeof fetch
}

/** What the Connections page, its acts and its sign-ins ask of a host's
 * directory: the spaces, apps and people its connections belong to. */
export type Directory = Pick<
  Whole,
  | 'appAt'
  | 'apply'
  | 'apps'
  | 'at'
  | 'emailAt'
  | 'findApp'
  | 'home'
  | 'known'
  | 'live'
  | 'nameAt'
  | 'narrowedTo'
  | 'owners'
  | 'people'
  | 'phoneAt'
  | 'purgeTrashEntities'
  | 'read'
  | 'role'
  | 'seats'
  | 'space'
  | 'stamp'
  | 'trash'
>

/** How a host reaches its directory: its store, and the client over it. */
export type Directories<E> = {
  meta: (env: E) => Meta
  directory: (env: E) => Directory
}

/** Who an agent works for, and the directory it asks. */
export type Asking = { person: string; dir: Pick<Directory, 'role'> }

/** Where a service sends a person back after they sign in there. */
export let CALLBACK: string = '/connections/callback'

/** Where yaks.app's OAuth client says what it is: the URL that is its id at a
 * service taking Client ID Metadata Documents, as ElevenLabs' MCP does. */
export let CLIENT: string = '/connections/client.json'

export let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/** The integration a connection is through, by its name. */
export let integrationOf = (b: Bundle | undefined): string =>
  String(comp(b, CONNECTION).integration)

/** How many of `owner`'s connections among `rows` hold a key or a grant, of any
 * integration: a needed one counts once it is given. */
export let holding = (rows: Bundle[], owner: string): number =>
  rows.filter((b) =>
    b[CONNECTION] && comp(b, CONNECTION).owner == owner && holds(b)
  ).length

/** The connections page of a space, where a sign-in begun there comes back to. */
export let pageOf = (env: Host, space: string): string =>
  url(env, connectionsPath(env, space))

/** The connections page opened to add one integration, still naming it while
 * it is in its service's testing mode (`enabled`). */
export let addingAt = (env: Host, space: string, i: Integration): string =>
  enabling(
    `${pageOf(env, space)}#${encodeURIComponent(i.name)}`,
    i.testing ? [i.name] : [],
  )

// The connections of `owners` among `held`: any `preferred` says first, then
// in the owners' order, and for each owner one its service has not refused
// before one it has.
let ranked = (
  held: Bundle[],
  owners: string[],
  preferred: (b: Bundle) => boolean = () => false,
) =>
  held
    .filter((b) => owners.includes(String(comp(b, CONNECTION).owner)))
    .sort((a, b) =>
      Number(preferred(b)) - Number(preferred(a)) ||
      owners.indexOf(String(comp(a, CONNECTION).owner)) -
        owners.indexOf(String(comp(b, CONNECTION).owner)) ||
      Number(!!a[REFUSED]) - Number(!!b[REFUSED])
    )

/** The reads, bound to one host's directory. */
export type ConnectionReads<E extends ConnectionEnv> = {
  readOf: (env: E, live?: boolean) => Read
  ctxOf: (env: E, who?: Who, graph?: Ctx['graph']) => Ctx
  ownersOf: (env: E) => Owners
  logosOf: (
    read: Read,
    env: E,
    named: string[],
  ) => Promise<Record<string, string | null>>
  spaceKeeps: (env: E, space: string, connection: string) => Promise<boolean>
  connectionNamed: (
    env: E,
    connection: string,
  ) => Promise<{ service: string; account?: string } | null>
  spaceConnections: (env: E, space: Space, app: App) => Promise<string[]>
  outsiders: (
    env: E,
    space: Space,
    connection: string,
    app: string,
    anyone?: boolean,
  ) => Promise<string[] | null>
  ownConnections: (
    env: E,
    ctx: Asking,
    space: Pick<Space, 'eid'>,
  ) => Promise<Map<string, Bundle>>
  ownConnection: (
    env: E,
    ctx: Asking,
    space: Pick<Space, 'eid'>,
    integration: string,
  ) => Promise<Bundle | undefined>
}

/** Bind the reads to a host's directory. */
export let connectionReads = <E extends ConnectionEnv>(
  { meta, directory }: Directories<E>,
): ConnectionReads<E> => {
  // A read of the directory. Every read the verbs make is a filter line.
  let readOf = (env: E, live = false): Read => (said) => {
    let q = said as Taken
    return typeof q == 'string' ? meta(env).query(q, { live }) : []
  }

  /** The verbs' context: the directory, the vault, and the person acting — or
   * the kernel, for what nobody in particular does (a token refreshed on the way
   * out, an app's bindings brought up to date). */
  let ctxOf = (
    env: E,
    who?: Who,
    graph?: Ctx['graph'],
  ): Ctx => {
    return {
      graph: graph ?? {
        read: readOf(env),
        apply: (bundles) =>
          meta(env).apply(bundles, who ? vouched(who) : KERNEL),
      },
      vault: vaultOf(env),
      fetch: env.CONNECTION_FETCH,
      now: env.CLOCK?.now,
      observed: observer(),
      redirect: url(env, CALLBACK),
      document: url(env, CLIENT),
      report: (e) => caught(e, { request: 'connections' }),
      detach: (work) =>
        background(work.then(
          () => {},
          (e) => caught(e, { request: 'connections' }),
        )),
      admit: (owner) => admitted(env, owner),
    }
  }

  // How many connections `space` holds with a key or a grant.
  let heldBy = async (
    env: E,
    space: string,
  ): Promise<number> =>
    holding(
      await readOf(env)(
        line`.${CONNECTION}.owner=${space}&.${CONNECTION}&?${SECRET}`,
      ),
      space,
    )

  // One more connection for `owner`, refused where it is a space whose plan
  // holds it to fewer (plans.ts `connections`). A person's own are not a
  // space's, and a space already holding more keeps every one.
  let admitted = async (env: E, owner: string) => {
    let space = await directory(env).at(owner)
    let limit = space && ceilings(space.tier, space)?.connections
    if (limit == null || await heldBy(env, owner) < limit) return
    throw refuse('limit', connectionsRefused(space!, env))
  }

  /** Whose space each app is in (@yaks/connections `Owners`): what its row in
   * the directory says. */
  let ownersOf = (env: E): Owners => async (apps) =>
    apps.length
      ? Object.fromEntries(
        (await readOf(env)(line`.entity.eid=${apps}&.app`))
          .map((b) => [b.entity.eid, String(comp(b, 'app').space)]),
      )
      : {}

  /** Where the logo of each integration `named` is drawn from
   * (@yaks/platform/routes `integrationLogo`), by what a call names it by: its
   * name, or a connection's eid (@yaks/session `integrationNamed`). `null` for
   * one with no logo or none known, which wears the plug. */
  let logosOf = async (
    read: Read,
    env: E,
    named: string[],
  ): Promise<Record<string, string | null>> => {
    let eids = named.filter((n) => EID.test(n))
    let held = eids.length
      ? await read(line`.entity.eid=${eids}&.${CONNECTION}`)
      : []
    let nameOf = (n: string) =>
      EID.test(n) ? integrationOf(held.find((b) => b.entity.eid == n)) : n
    let integrations = await knownAll(read, [...new Set(named.map(nameOf))])
    return Object.fromEntries(
      named.map((n) => {
        let i = knownIn(integrations, nameOf(n))
        return [n, (i && integrationLogo(i, env)) ?? null]
      }),
    )
  }

  let keptConnections = (env: E, space: string, ids: string[]) =>
    ids.length
      ? readOf(env)(line`.entity.eid=${ids}&.${CONNECTION}.owner=${space}`)
      : []

  /** Whether connection `connection` is space `space`'s own. */
  let spaceKeeps = async (env: E, space: string, connection: string) =>
    EID.test(connection) &&
    (await keptConnections(env, space, [connection])).length > 0

  /** Connection `connection` as a person knows it: its service's title, and
   * the account it signs in as where the service named one; null where there
   * is no such connection. */
  let connectionNamed = async (env: E, connection: string) => {
    let read = readOf(env)
    let [row] = EID.test(connection)
      ? await read(line`.entity.eid=${connection}&.${CONNECTION}`)
      : []
    if (!row) return null
    let c = comp(row, CONNECTION)
    let i = await known(read, integrationOf(row))
    let account = String(c.account ?? '')
    return {
      service: String(i?.title || c.title || integrationOf(row)),
      ...account ? { account } : {},
    }
  }

  /** The names of the space's own connections this app is linked to. */
  let spaceConnections = async (env: E, space: Space, app: App) => {
    let links = await readOf(env)(line`.edge.from=${app.eid}&.${USES}`)
    let ids = links.map((l) => String(comp(l, 'edge').to))
    return (await keptConnections(env, space.eid, ids))
      .map((row) => String(comp(row, CONNECTION).title || integrationOf(row)))
      .sort()
  }

  /** Who outside space `space` would call out through connection `connection`
   * once app `app` (its slug or eid) is given it, `anyone` saying whether the
   * act opens the link or keeps it to members, in the person's words: nobody
   * where everyone holding a level on the app, and all the code running with
   * it, is the space's own, and then any of its apps may be given it without
   * asking (@yaks/operator/operator-approval-answer). The act's choice, the
   * link, and the integration's default determine visitor access. Null where
   * the connection belongs to another space or the app is missing or trashed.
   */
  let outsiders = async (
    env: E,
    space: Space,
    connection: string,
    app: string,
    anyone?: boolean,
  ): Promise<string[] | null> => {
    let dir = directory(env)
    let [kept] = EID.test(connection)
      ? await keptConnections(env, space.eid, [connection])
      : []
    let at = kept && await dir.findApp(space, app)
    if (!at || at.trashed) return null
    let read = readOf(env)
    let [policy, [l], { held }] = await Promise.all([
      known(read, integrationOf(kept)).then(visitorPolicy),
      read(line`.entity.eid=${edgeEid(at.eid, USES, connection)}&.${USES}`),
      dir.people([space.eid]),
    ])
    let open = visitorsAllowed(
      policy,
      anyone ?? comp(l, USES).anyone,
    )
    let seated = new Set(
      held.flatMap((h) => h.held == 'seat' ? [h.person] : []),
    )
    return [
      open && 'anyone who opens the app',
      held.some((h) => h.on == at.eid && !seated.has(h.person)) &&
      'people invited to this app alone',
      !!at.join && Object.keys(at.join).length > 0 &&
      'anyone its join policy lets in',
      sampling(at) && !!at.demo && 'strangers trying its sample',
      sandboxed(at) && 'code another space published',
    ].filter((who): who is string => typeof who == 'string')
  }

  /** A person's own connected connection through each integration, held for
   * them by an agent working in `space` (the Operator), by the integration's
   * name: theirs, or else that space's when they own it, one its service has
   * not refused first. The Gmail a space chose as its mailbox, once connected
   * as that address, comes before them all for its owners. */
  let ownConnections = async (
    env: E,
    ctx: Asking,
    space: Pick<Space, 'eid'>,
  ): Promise<Map<string, Bundle>> => {
    let [role, rows, [chosen]] = await Promise.all([
      ctx.dir.role(space, ctx.person),
      meta(env).query(
        line`.${CONNECTION}.owner=${[
          ctx.person,
          space.eid,
        ]}&.${SECRET}.value&*`,
      ),
      meta(env).query(mailboxQuery(space.eid)),
    ])
    let owners = role == 'owner' ? [ctx.person, space.eid] : [ctx.person]
    let box = gmailMailboxOf(chosen)
    let first = new Map<string, Bundle>()
    for (let b of ranked(rows, owners, (b) => !!box && mailboxReady(box, b))) {
      let name = String(comp(b, CONNECTION).integration)
      if (!first.has(name)) first.set(name, b)
    }
    return first
  }

  /** A person's own connected connection through `integration`, held for them by
   * an agent working in `space` (the Operator): theirs, or else that space's when
   * they own it, one its service has not refused first. */
  let ownConnection = async (
    env: E,
    ctx: Asking,
    space: Pick<Space, 'eid'>,
    integration: string,
  ): Promise<Bundle | undefined> => {
    // Both owners' and the person's role are asked at once; the space's is
    // theirs only when they own it.
    let [role, held] = await Promise.all([
      ctx.dir.role(space, ctx.person),
      meta(env).query(
        line`.${CONNECTION}.owner=${
          [ctx.person, space.eid].filter(Boolean)
        }&.${CONNECTION}.integration=${integration}&.${SECRET}.value&*`,
      ),
    ])
    let owners = role == 'owner' ? [ctx.person, space.eid] : [ctx.person]
    return ranked(held, owners)[0]
  }

  return {
    readOf,
    ctxOf,
    ownersOf,
    logosOf,
    spaceKeeps,
    connectionNamed,
    spaceConnections,
    outsiders,
    ownConnections,
    ownConnection,
  }
}
