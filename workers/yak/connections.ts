import { accessOf, whyOf } from '@yaks/connections/why'
import { appReads } from '@yaks/platform/app-authority'
import { discoverIcon, suppliedIcon } from './integration-icons.ts'
import {
  credentialAt,
  personalSpace,
  restoreCredential,
  retainedCredentials,
} from './credential-trash.ts'
import { type Built, line, sub } from '@yaks/query'
import { decodedPath } from './request-path.ts'
import { CallError } from '@yaks/tools/errors'
import { GMAIL } from '@yaks/mail/gmail'
import {
  gmailMailboxOf,
  mailboxQuery,
  mailboxReady,
} from '@yaks/platform/gmail-mailbox'
import { friendPermissions } from '@yaks/platform/app-friends'
import {
  bindingProgress,
  type Borrowed,
  type Catalog,
  type CatalogEntry,
  connectionParts,
  type Connections,
  type Face,
  inspected,
  type McpPage,
  type Offered,
  pageRow,
  type Section,
  type Service,
  SHOWN,
  type Shown,
  UNCONFIRMED,
  type Using,
} from '@yaks/platform/connections-page'
// Connections on yaks.app (D-38019): what the dashboard's connections page
// shows and does, the door an outside service sends a person back to after
// they sign in there, and the door its webhooks arrive at. What a connection
// is, and every verb over one, is @yaks/connections'; this file is where
// those verbs meet a request.
//
// A connection lives in the directory, owned by a space or by a person, and
// its credential in the vault (vault.ts). The directory keeps the handle and
// seals the key once the write has committed (graph.ts), and the write is
// answered after that, so the page drawn after a paste already says whether
// the key was saved.
//
// A service sends a person back to one address, the one registered for
// yaks.app, so the return is a door at the apex. The attempt waits for it in
// the vault, under the `state` the service carries back, naming the person and
// the sign-in it was begun from, the space, the connection, and the page to
// bring them back to. Nothing rides the browser: on a phone the service's page
// may open in its own app and come back in another browser, and the return
// still finds its attempt. It is spent on the way in, so it finishes once.
//
// An app may ask each person who uses it to connect their own account
// (@yaks/connections `each`). The platform draws the Connect button for it, at
// the app's own address, `/<app>/api/connections/<integration>`: the page says
// which app wants which service, and connecting there makes the person's own
// connection, owned by them and shown on their own space's connections page,
// and brings them back to the app. The space holds only the ask, which its page shows and
// nobody connects.
//
// A webhook lands as a `hook` (@yaks/hook) in the store of an app that uses
// the connection, at `/_yaks/hooks/<app>/<connection>` on the space's own
// address. Where the integration names a signature scheme, the connection's
// key is the secret it is checked against, and a request that fails is
// refused rather than kept.
import {
  ABOUT,
  approve,
  attach,
  begin,
  bindingOf,
  borrowed,
  BrokerError,
  carry,
  catalogued,
  chatConnections,
  configuredConnections,
  connect,
  connectable,
  CONNECTION,
  type Ctx,
  decline,
  disconnect,
  envOf,
  fieldsOf,
  find,
  type Given,
  holds,
  INTEGRATION,
  type Integration,
  integrationEid,
  keyed,
  kind,
  kinds,
  known,
  knownAll,
  knownIn,
  lacking,
  lapsedHold,
  lend,
  list,
  namesOf,
  need,
  type NewSignIn,
  type Offer,
  opens,
  type Owners,
  type Path,
  probe,
  PUBLISHED,
  type Read,
  recall,
  REFUSED,
  set,
  settle,
  signsInWith,
  standIn,
  standing,
  USES,
  using,
  visitorPolicy,
  visitorsAllowed,
} from '@yaks/connections'
import { edgeEid } from '@yaks/edge'
import { sandboxed } from '@yaks/platform/installs'
import { integrationLogo } from '@yaks/platform/routes'
import { sampling } from '@yaks/platform/visits'
import { PROVISIONAL } from '@yaks/effects'
import { capOf, monthOf, spent } from '@yaks/egress'
import type { Bundle, Comp, Taken } from '@yaks/graph'
import { hooked, refusal } from '@yaks/hook'
import { givenOf, loginFields } from '@yaks/connections/form'
import { reveal, SECRET } from '@yaks/secrets'
import { appStore, directory, scriptOf, walkTo } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { hasAppAccount } from '@yaks/cloudflare/app-scripts'
import { ceilings } from '@yaks/platform/plans'
import { atCeiling } from '@yaks/platform/standing'
import { apex, type Host, spaceHost, url } from '@yaks/platform/host'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import type { Answer } from './apps.ts'
import type { Door } from '@yaks/platform/routes'
import {
  CONNECTION_INSTALL,
  enabling,
  MANAGE,
  manageAt,
  OURS,
  signInAt,
} from '@yaks/platform/routes'
import { telling } from '@yaks/platform/cookie'
import { background, caught, caughtAs } from '@yaks/workerd/defects'
import { apart, reached } from '@yaks/workerd/hops'
import { opened, seal } from '@yaks/platform/token'
import { mail } from './mail.ts'
import { domainOf, lapsed, vouched, type Who, whoIs } from './session.ts'
import { held as live } from './browser-sessions.ts'
import { type Ctx as Asking } from './tool.ts'
import { EID, refuse } from '@yaks/tools/arguments'
export { EID }
import { vaulted, vaultOf } from '@yaks/platform/vault'
import { hold, take, waiting } from './attempts.ts'
import { drawn } from './theirs.ts'
import { type Clock, clock } from './timing.ts'
import {
  adopting,
  BROKER,
  catalogOf,
  instructionsOf,
  offersOf,
} from './catalog.ts'

/** Where a service sends a person back after they sign in there. */
export let CALLBACK = '/connections/callback'
/** Where the account that approved a brokered connect begun by someone else
 * answers it, from the link mailed to it (`approving`). */
export let APPROVE = '/connections/approve'
/** Where yaks.app's OAuth client says what it is: the URL that is its id at a
 * service taking Client ID Metadata Documents, as ElevenLabs' MCP does. */
export let CLIENT = '/connections/client.json'
/** Where a service's webhooks for one app and connection arrive. */
export let HOOKS = `${OURS}/hooks/`

// The biggest webhook body kept, as a store keeps it: one blob.
let HOOK_ROOM = 1_000_000

export let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let strs = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : []

// One app's use of a connection.
let integrationOf = (b: Bundle | undefined) =>
  String(comp(b, CONNECTION).integration)

/** Where the logo of each integration `named` is drawn from
 * (@yaks/platform/routes `integrationLogo`), by what a call names it by: its
 * name, or a connection's eid (@yaks/session `integrationNamed`). `null` for
 * one with no logo or none known, which wears the plug. */
export let logosOf = async (
  read: Read,
  env: Env,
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

// The face of an integration, called by its name where it has no title. A
// card in a grid has no instructions.
let faceOf = async (
  name: string,
  i: Integration | undefined,
  instructions: string,
): Promise<Face> => ({
  title: i?.title || name,
  tagline: i?.tagline ?? '',
  description: i?.description ?? '',
  details: i?.details ?? '',
  docs: i?.docs ?? '',
  connects: i?.connects ?? (i?.token || i?.broker ? 'signin' : 'key'),
  broker: i?.broker?.name ?? '',
  ...i?.scope_labels ? { scopeLabels: i.scope_labels } : {},
  visitors: visitorPolicy(i),
  site: i?.site ?? '',
  name,
  logo: i?.logo ?? '',
  image: i?.image ?? '',
  instructions: await drawn(instructions),
  theirs: !!i?.owner,
  fields: fieldsOf(i),
  ...i?.mcp ? { mcp: i.mcp } : {},
})

// A read of the directory. Every read the verbs make is a filter line.
let readOf =
  (env: Partial<Env> & Pick<Env, 'STORE'>, live = false): Read => (said) => {
    let q = said as Taken
    return typeof q == 'string' ? meta(env).query(q, { live }) : []
  }

/** The verbs' context: the directory, the vault, and the person acting — or
 * the kernel, for what nobody in particular does (a token refreshed on the way
 * out, an app's bindings brought up to date). */
export let ctxOf = (
  env: Partial<Env> & Pick<Env, 'STORE'>,
  who?: Who,
  graph?: Ctx['graph'],
): Ctx => {
  return {
    graph: graph ?? {
      read: readOf(env),
      apply: (bundles) => meta(env).apply(bundles, who ? vouched(who) : KERNEL),
    },
    vault: vaultOf(env),
    fetch: env.CONNECTION_FETCH,
    now: env.CLOCK?.now,
    redirect: url(env, CALLBACK),
    document: url(env, CLIENT),
    report: (e) => caught(e, { request: 'connections' }),
    detach: (work) =>
      background(work.then(
        () => {},
        (e) => caught(e, { request: 'connections' }),
      )),
    admit: (owner) => admitted(env as Env, owner),
  }
}

// The connections of `owner` among `rows` that hold a key or a grant, of any
// integration: a needed one counts once it is given.
let holding = (rows: Bundle[], owner: string) =>
  rows.filter((b) =>
    b[CONNECTION] && comp(b, CONNECTION).owner == owner && holds(b)
  ).length

// How many connections `space` holds with a key or a grant.
let heldBy = async (
  env: Partial<Env> & Pick<Env, 'STORE'>,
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
let admitted = async (env: Env, owner: string) => {
  let space = await dirOf(env).at(owner)
  let limit = space && ceilings(space.tier, space)?.connections
  if (limit == null || await heldBy(env, owner) < limit) return
  throw refuse('limit', atCeiling(space!, 'connections', env))
}

/** Settle each needed connection `owners` hold through a brokered
 * integration (@yaks/connections `settle`), or through `integration` alone
 * (one name, or several), and each one they began signing in to again there
 * (`reconnecting`), or held there for the account that approved it
 * (`approving`): a sign-in that finished at its broker, which never sends
 * the person back to us. Whoever reads a person's connections settles theirs
 * first, so nothing waits on the broker telling us. */
export let settling = async (
  env: Env,
  owners: string[],
  integration?: string | string[],
) => {
  let { read } = ctxOf(env).graph
  let held = owners.filter(Boolean)
  let named = integration
    ? line`&.${CONNECTION}.integration=${integration}`
    : line``
  let due = (only: Built) =>
    read(line`.${CONNECTION}.owner=${held}${sub(only)}${sub(named)}&*`)
  let needed = held.length
    ? (await Promise.all([
      due(line`&!${SECRET}.value`),
      due(line`&.reconnecting`),
      due(line`&.${APPROVING}`),
    ])).flat()
    : []
  return await settled(env, needed, (name) => known(read, name))
}

/** Settle each of `rows` that is a needed connection through a brokered
 * integration, as `named` reads it → how many it changed: connected, or
 * held for the account that approved it (`askApprover`). A
 * broker that fails is ours to hear about, and the connection stays needed
 * for the next read. */
let settled = async (
  env: Env,
  rows: Bundle[],
  named: (
    name: string,
  ) => Integration | undefined | Promise<Integration | undefined>,
): Promise<number> => {
  let c = ctxOf(env)
  let needed = rows.filter((b) =>
    b[CONNECTION] &&
    (!holds(b) || b.reconnecting || b[APPROVING])
  )
  let made = await Promise.all(needed.map(async (b) => {
    let i = await named(integrationOf(b))
    if (!i?.broker) return 0
    try {
      let out = await settle(c, b.entity.eid)
      let held = out.find((o) => APPROVING in o)
      if (held) {
        if (held[APPROVING]) {
          await askApprover(env, b, i, comp(held, APPROVING))
        }
        return 1
      }
      if (!out.length) return 0
      await ready(env, b.entity.eid)
      return 1
    } catch (e) {
      caught(e, { request: 'settle', integration: i.name })
      return 0
    }
  }))
  return made.reduce((n: number, m) => n + m, 0)
}

/** Whose space each app is in (@yaks/connections `Owners`): what its row in
 * the directory says. */
export let ownersOf =
  (env: Partial<Env> & Pick<Env, 'STORE'>): Owners => async (apps) =>
    apps.length
      ? Object.fromEntries(
        (await readOf(env)(line`.entity.eid=${apps}&.app`))
          .map((b) => [b.entity.eid, String(comp(b, 'app').space)]),
      )
      : {}

// What a space's people call it, for each of these: its title, else its
// address. The space at hand is known, and only the others are read.
let spaceNames = async (read: Read, here: Space, spaces: string[]) => {
  let away = [...new Set(spaces)].filter((eid) => eid != here.eid)
  return new Map([
    [here.eid, here.title || here.slug],
    ...away.length
      ? (await read(line`.entity.eid=${away}&.space&?doc`))
        .map((b) =>
          [
            b.entity.eid,
            String(comp(b, 'doc').title || comp(b, 'space').slug),
          ] as const
        )
      : [],
  ])
}

/** What an app's code reads as env.NAME from the connections it uses
 * (@yaks/connections `envOf`), and nothing where no vault is kept. */
export let connectedEnv = async (env: Env, app: App) =>
  vaulted(env) ? await envOf(ctxOf(env), app.eid) : {}

/**
 * An app's running worker brought up to date with the connections it uses
 * (dispatch.ts): each `uses` link's binding set to the connection's sentinel,
 * or to its key for a direct link, and a binding whose connection holds no
 * credential any more taken off. The worker is the live release's script
 * (directory.ts `scriptOf`), so a connection made or attached after a deploy
 * reaches the app at once. A name no link gives is not this function's to
 * touch, except one in `gone`: a name its link was just taken from. An app
 * whose release built no worker has nothing to bind — a release's script is
 * uploaded bound already (deploy_worker.ts) — and neither has a deploy with no
 * vault or no Cloudflare token. A worker its release built and the namespace
 * doesn't have is a failure.
 */
export let rebind = async (
  env: Env,
  space: Space,
  app: App,
  gone: string[] = [],
  connections = ctxOf(env),
) => {
  if (!hasAppAccount(env) || !vaulted(env)) return
  let { dropSecret, secrets, setSecret } = await import(
    '@yaks/cloudflare/app-scripts'
  )
  let script = scriptOf(space, app)
  let had = await secrets(env, script)
  if (!had) {
    if (!app.worker) return
    throw Error(`${space.slug}/${app.slug}'s worker ${script} is not there`)
  }
  let want = await envOf(connections, app.eid)
  let read = connections.graph.read
  let links = await read(line`.edge.from=${app.eid}&.${USES}&*`)
  let held = links.length
    ? await read(
      line`.entity.eid=${
        links.map((l) => String(comp(l, 'edge').to))
      }&.${CONNECTION}`,
    )
    : []
  // Every name a link gives: its binding, or one for each field of several.
  let names = async (l: Bundle) => {
    let b = held.find((b) => b.entity.eid == comp(l, 'edge').to)
    let i = b && await known(read, integrationOf(b))
    let fields = i && keyed(i) ? fieldsOf(i) : fieldsOf()
    return Object.values(
      namesOf(String(comp(l, USES).binding), fields.map((f) => f.name)),
    )
  }
  let owned = [...(await Promise.all(links.map(names))).flat(), ...gone]
  for (let [name, value] of Object.entries(want)) {
    await setSecret(env, script, name, value)
  }
  for (let name of had) {
    if (owned.includes(name) && !(name in want)) {
      await dropSecret(env, script, name)
    }
  }
}

/**
 * What a copy of an app asks its space for, read off the app it was copied
 * from (@yaks/connections `carry`): the bundles that make each ask, for an
 * install to write with the copy's row and an update before its release, and
 * the line its answer says of them, naming where each is connected. Nothing
 * is written here.
 */
export let carried = async (
  env: Env,
  space: Space,
  copy: { eid: string; slug: string },
  source: string,
) => {
  let asks = await carry(readOf(env), {
    source,
    app: copy.eid,
    owner: space.eid,
  })
  let loans = asks.filter((l) => comp(l, USES).lender != null)
  let lent = loans.length
    ? await readOf(env)(
      line`.entity.eid=${
        loans.map((l) => String(comp(l, 'edge').to))
      }&.${CONNECTION}`,
    )
    : []
  let named = (each: boolean) =>
    asks.filter((l) =>
      l[USES] && comp(l, USES).lender == null &&
      !comp(l, USES).each == !each
    ).map((l) =>
      integrationOf(asks.find((b) => b.entity.eid == comp(l, 'edge').to))
    )
  let shared = named(false), each = named(true)
  let borrowed = loans.map((l) =>
    `${integrationOf(lent.find((b) => b.entity.eid == comp(l, 'edge').to))} ` +
    `(${comp(l, USES).cap} calls per month)`
  )
  let own = `https://${space.slug}.${apex(env)}/${copy.slug}/api/connections/`
  return {
    asks,
    said:
      (borrowed.length
        ? `\nborrows ${borrowed.join(', ')} from the app's maker; no key ` +
          'or data is copied. An owner can connect a separate account for the space.'
        : '') +
      (shared.length
        ? `\nasks for ${shared.join(', ')}: the person pastes each key or ` +
          `signs in at ${pageOf(env, space.slug)}, never in this chat ` +
          '(store_connection_list says how to get each)'
        : '') +
      (each.length
        ? `\nasks each person who uses it to connect their own ${
          each.join(', ')
        }, at ${each.map((n) => own + encodeURIComponent(n)).join(', ')}`
        : ''),
  }
}

/** End connection `eid` and rebind its apps. Carrier callback cleanup is
 * best-effort after revoking access. A bot stops when its token goes. */
export let ended = async (
  env: Env,
  eid: string,
) => {
  let { unlining } = await import('./operator-line.ts')
  let callbacks = await unlining(env, eid)
  let chat = await import('./chat.ts')
  let bot = await chat.botFor(env, eid)
  if (callbacks) await vaultOf(env).erase([eid])
  await disconnect(ctxOf(env), eid, ownersOf(env))
  if (bot) {
    await chat.quiet(env, bot)
      .catch((e) => caught(e, { request: 'chat quiet', connection: eid }))
  }
  return callbacks ? await callbacks() : 'Disconnected.'
}

/** The testing integrations a page was opened for: `?enable=<name>`, several
 * by repeating it or with commas. */
export let enabled = (req: Request): string[] =>
  new URL(req.url).searchParams.getAll('enable').flatMap((n) => n.split(','))

/** Who is asking for a space's connections, and about what. */
type Asked = {
  trash?: boolean
  optional?: ReturnType<typeof connectionParts>
  readOnly?: boolean
  /** Whether to read the integrations and outside servers offered on the page. */
  catalog?: boolean
  /** Read connected MCP servers and the publication status of held services. */
  servers?: boolean
  /** A general page can draw while the broker checks pending sign-ins. */
  deferSettlement?: boolean
  /** whether it is the person's own space; still being read, what they
   * connected is asked beside the rest and kept only if it is */
  own?: boolean | Promise<boolean>
  add?: string
  /** what the page's search asks the catalog for (`?q=`) */
  find?: string
  /** the connection the page was opened on, to connect or manage
   * (`?detail=<eid>`) */
  open?: string
  /** the request's directory, so these reads travel with what it asks */
  dir?: ReturnType<typeof dirOf>
  /** the walk to the space, `.space.slug=ada`, while its eid is still being
   * read (@yaks/connections `Path`) */
  by?: Built
}

type McpRows = { servers: Bundle[]; permissions: Bundle[] }

let readOn = (dir: ReturnType<typeof dirOf>): Read => (said) => {
  let q = said as Taken
  return typeof q == 'string' ? dir.read(q) : []
}

/** The settings page's connected bots on its request's directory. */
export let chatRows = (
  dir: ReturnType<typeof dirOf>,
  owner: string | Path,
) => chatConnections(readOn(dir), owner)

// The space's apps, connections and the links out of its apps, by its eid
// or the walk to it.
let ownedBy = (dir: ReturnType<typeof dirOf>, owner: string | Path) =>
  Promise.all([
    dir.apps(typeof owner == 'string' ? { eid: owner } : owner),
    list(readOn(dir), owner),
    dir.read(
      typeof owner == 'string'
        ? line`.edge.from.app.space=${owner}&.${USES}.lender&?calls`
        : line`.edge.from.app.space${sub(owner.path)}&.${USES}.lender&?calls`,
    ),
  ])

let mcpRows = async (read: Read, person: string): Promise<McpRows> => {
  let [servers, permissions] = await Promise.all([
    read(line`.mcp_server.owner=${person}&*`),
    read(friendPermissions(person)),
  ])
  return { servers, permissions }
}

let parts = (unavailable: Set<Section>) =>
  connectionParts(
    unavailable,
    (error, section) => caught(error, { request: 'Connections', section }),
  )

/** What a connections page is drawn from (`connectionsOf`), asked by the
 * space and the person all at once, so it travels as one trip
 * (directory-copy.ts `gathered`). A page asks it ahead of learning its space
 * (apps.ts `foresee`), and each line is answered again when the page draws
 * (hops.ts `recall`). */
export let connectionsAsked = async (
  env: Env,
  space: Space | Promise<Space>,
  person: string,
  {
    own,
    add,
    dir = dirOf(env),
    by,
    catalog = true,
    servers = catalog,
    optional = parts(new Set()),
  }: Asked = {},
) => {
  let read = readOn(dir)
  let eid = Promise.resolve(space).then((s) => s.eid)
  return await Promise.all(
    [
      space,
      by ? read(line`${sub(by)}&.space`) : undefined,
      ownedBy(dir, by ? { path: by, eid } : await eid),
      catalog || servers
        ? read(line`.${PUBLISHED}&.${INTEGRATION}&.fields=entity.eid`)
        : [],
      own ? list(read, person) : [],
      catalog
        ? optional('the connection catalog', () => catalogOf(env)(read))
        : [],
      add ? known(read, add) : undefined,
      own ?? false,
      // The MCP servers the person keeps, of which the page shows those in
      // this space (@yaks/connections/mcp `reachedIn`).
      servers
        ? optional('MCP servers', () => mcpRows(read, person))
        : { servers: [], permissions: [] },
      optional('app updates', async () =>
        read(
          by
            ? line`.app.space${sub(by)}&.connection_binding`
            : line`.app.space=${await eid}&.connection_binding`,
        )),
      // Which of its Gmail connections the space chose as its mailbox.
      read(
        by ? line`.gmail_mailbox.space${sub(by)}&*` : mailboxQuery(await eid),
      ),
    ],
  )
}

/** What one space's connections page shows: the space's connections, with
 * the apps that use each, and what its apps borrow. On the person's own space
 * (`own`) it shows theirs too: what they connected for an app that asks each
 * person, and the outside services holding a grant from them. What nothing
 * here is connected to yet is offered to the space — a testing integration
 * only when `enable` names it.
 *
 * A space still being learned (a door admitting its caller) is asked `by` the
 * walk to it, so what the page is drawn from travels in the same trip as
 * what learns the space, and is kept to it once known: a walk that missed it
 * is asked again by its eid. */
export let connectionsOf = async (
  env: Env,
  space: Space | Promise<Space>,
  person: string,
  at: Asked & {
    /** asked by the caller, and awaited only once the rest is read */
    services?: Promise<Service[]>
    /** the page of the person's MCP servers, drawn from their rows read
     * with the rest */
    mcp?: (rows: McpRows) => Promise<McpPage>
    enable?: string[]
  } = {},
): Promise<Connections> => {
  let { enable = [], dir = dirOf(env) } = at
  let unavailable = new Set<Section>()
  let optional = parts(unavailable)
  let services = at.services &&
    optional('authorized services', () => at.services!)
  let read = readOn(dir)
  let month = monthOf(Date.now())
  // Only what those answers name outside this space is asked after.
  let [
    here,
    walked,
    ahead,
    listing,
    theirs,
    built = [],
    byName,
    own,
    mcpRead,
    bindings = [],
    boxes,
  ] = reached(
    'connections_read',
    await connectionsAsked(env, space, person, { ...at, dir, optional }),
  )
  // A service a built integration stands in for is added as that one.
  let wanted = at.add && standIn(built, at.add, BROKER) || byName
  let mcp = at.mcp && mcpRead && optional('MCP servers', () => at.mcp!(mcpRead))
  let mine = own ? theirs : []
  let [apps, held, out] =
    !walked || walked.some((b) => b.entity.eid == here.eid)
      ? ahead
      : await ownedBy(dir, here.eid)
  let roster = apps.filter((app) => app.space == here.eid)
  let ours = new Set(roster.map((app) => app.eid))
  let loansRead = optional('borrowed connections', () =>
    borrowed(
      read,
      out.filter((l) => ours.has(String(comp(l, 'edge').from))),
    ).then((loans) => reached('connections_loans', loans)))
  // The live apps of this space, which a connection of its own may be given.
  let available = roster.filter((app) => !app.trashed)
    .map((app) => ({ app: app.eid, title: app.title || app.slug }))
  let listed = new Set(listing.map((b) => b.entity.eid))
  let standIns = Object.fromEntries(built.flatMap((i) => {
    let listing = i.broker?.integration
    let as = listing && standIn(built, listing, BROKER)?.name
    return as && as != listing ? [[listing, as]] : []
  }))
  let all = [...held, ...mine]
  // A sign-in finished at a broker shows as connected on this very read:
  // settled from the rows just read, and read again only once one connected.
  if (!at.readOnly) {
    let settlement = settled(
      env,
      all,
      (name) => knownIn(all, name) ?? built.find((i) => i.name == name),
    )
    if (at.deferSettlement) {
      background(
        settlement.then(
          () => {},
          (error) =>
            caught(error, { request: 'settle connections', space: here.slug }),
        ),
      )
    } else if (await settlement) {
      return await connectionsOf(env, here, person, { ...at, by: undefined })
    }
  }
  let taken = new Set(
    all.filter((b) => b[CONNECTION])
      .map((b) => String(comp(b, CONNECTION).integration)),
  )
  let vault = vaulted(env) ? vaultOf(env) : null
  let configured = vault && at.catalog !== false
    ? optional(
      'the connection catalog',
      () => configuredConnections(read, built, [BROKER]),
    )
    : undefined
  let offered = async (i: Integration) => {
    if (taken.has(i.name) || i.testing && !enable.includes(i.name)) {
      return false
    }
    if (connectable(i) || !vault) return connectable(i)
    if (!(await configured)?.integrations.has(i.name)) return false
    return !i.chat_grant ||
      !!await optional(
        'the connection catalog',
        () => signsInWith(vault, read, i),
      )
  }
  let card = async (i: Integration): Promise<Offered> => ({
    name: i.name,
    keyed: keyed(i),
    face: await faceOf(i.name, i, await instructionsOf(env, i)),
  })
  // What is offered, each client read from the vault at once and beside the
  // reads below.
  let offers = optional('the connection catalog', () =>
    Promise.all(
      built.filter((i) => i.built).map(async (i) =>
        await offered(i) ? [await card(i)] : []
      ),
    ).then((each) => each.flat().sort((a, b) => a.name.localeCompare(b.name))))
  // The catalog, beside them: a built one is offered as above, and one only
  // the catalog lists where its broker or the vault can take it.
  let catalog = optional(
    'the connection catalog',
    async (): Promise<[Catalog, Offer[]]> => {
      if (at.catalog == false) {
        return [{
          q: '',
          featured: [],
          kinds: [],
          found: [],
          matched: 0,
        }, []]
      }
      let [all, offered = [], brokered] = await Promise.all([
        offersOf(env, built),
        offers,
        configured?.then((settings) => settings?.brokers.has(BROKER)),
      ])
      let ready = new Set(offered.map((b) => b.name))
      let can = all.filter((o) =>
        o.built ? ready.has(o.name) : !taken.has(o.name) &&
          (o.broker ? brokered : vaulted(env))
      )
      let q = at.find?.trim() ?? ''
      let found = q ? find(can, q) : []
      return [{
        q,
        featured: can.filter((o) => o.featured).map(catalogEntry),
        kinds: kinds(can).map((name) => ({ name, label: kind(name) })),
        found: found.slice(0, SHOWN).map(catalogEntry),
        matched: found.length,
      }, can]
    },
  )
  let loans = await loansRead ?? []
  let links = all.filter((b) => b[USES])
  // Each app's space and name: this space's from its roster, and an app
  // elsewhere borrowing from it, or lending to it, from the directory.
  let named = new Map(
    roster.map((app) => [app.eid, app.title || app.slug]),
  )
  let owners: Record<string, string> = Object.fromEntries(
    roster.map((app) => [app.eid, here.eid]),
  )
  let away = [
    ...new Set(
      [...links, ...loans.filter((b) => b[USES])]
        .map((l) => String(comp(l, 'edge').from))
        .filter((app) => !named.has(app)),
    ),
  ]
  if (away.length) {
    for (let b of await read(line`.entity.eid=${away}&.app&?doc`)) {
      named.set(
        b.entity.eid,
        String(comp(b, 'doc').title || comp(b, 'app').slug),
      )
      owners[b.entity.eid] = String(comp(b, 'app').space)
    }
  }
  let names = await spaceNames(read, here, [
    ...Object.values(owners),
    ...loans.filter((b) => b[CONNECTION])
      .map((b) => String(comp(b, CONNECTION).owner)),
  ])
  let usingOf = (l: Bundle, i?: Integration): Using => {
    let app = String(comp(l, 'edge').from)
    let u = comp(l, USES)
    return {
      app,
      title: named.get(app) ?? 'another app',
      slug: roster.find((one) => one.eid == app)?.slug ?? '',
      binding: String(u.binding ?? ''),
      direct: u.direct == true,
      anyone: visitorsAllowed(visitorPolicy(i), u.anyone),
      each: u.each == true,
      why: whyOf(l),
      calls: spent(l, month),
      cap: capOf(l),
      lends: typeof u.lends == 'number' ? u.lends : null,
      borrower: u.lender == null
        ? null
        : names.get(owners[app]) ?? 'another space',
    }
  }
  let box = gmailMailboxOf(
    boxes.find((b) => gmailMailboxOf(b)?.space == here.eid),
  )
  let shown = await Promise.all(
    all.filter((b) => b[CONNECTION]).map(async (b): Promise<Shown> => {
      let c = comp(b, CONNECTION)
      let i = knownIn(all, String(c.integration))
      let instructions = await instructionsOf(env, i)
      let face = await faceOf(String(c.integration), i, instructions)
      let failed = !b[PROVISIONAL] && (b.failed || b.exception)
      let to = links.filter((l) => comp(l, 'edge').to == b.entity.eid)
      return {
        eid: b.entity.eid,
        integration: String(c.integration),
        face,
        own: c.owner == person,
        each: to.some((l) => comp(l, USES).each),
        held: holds(b),
        standing: standing(b, i),
        account: String(c.account ?? ''),
        title: String(c.title ?? ''),
        keyed: !i || keyed(i),
        hosts: i?.hosts ?? [],
        about: i && !i.built && i.owner == c.owner
          ? Object.fromEntries(ABOUT.map((k) => [k, i[k] ?? '']))
          : null,
        listed: !!i?.built ||
          listed.has(integrationEid(String(c.integration))),
        scopes: strs(c.scopes).length ? strs(c.scopes) : i?.scopes ?? [],
        access: accessOf(i, strs(c.scopes)),
        lacking: i && holds(b) ? lacking(i, strs(c.scopes)) : [],
        apps: to.map((link) => usingOf(link, i)),
        binding: bindingOf(String(c.integration)),
        available: (c.owner == here.eid ? available : [])
          .filter((app) => !to.some((l) => comp(l, 'edge').from == app.app)),
        saving: waitsOn(b) || String(comp(b, PROVISIONAL).note ?? ''),
        instructions,
        failed: failed
          ? String(
            comp(b, 'failed').reason ?? comp(b, 'content').body ??
              (face.fields.length > 1
                ? 'the credentials could not be saved'
                : 'the key could not be saved'),
          )
          : '',
        mailbox: box?.connection == b.entity.eid
          ? {
            address: box.address,
            ready: mailboxReady(box, b),
            app: named.get(box.app) ?? '',
          }
          : null,
        mailable: c.owner == here.eid && c.integration == GMAIL &&
          holds(b) && !b[REFUSED] && !!c.account,
      }
    }),
  )
  // A credential no call has tried yet is tried as its card is shown: its
  // card says Connecting… until the service answers.
  if (!at.readOnly) {
    let c = ctxOf(env)
    for (let one of shown) {
      if (one.standing.state != 'connecting' || one.failed || one.saving) {
        continue
      }
      background(
        probe(c, one.eid).then(
          () => {},
          (error) =>
            caught(error, { request: 'check connection', space: here.slug }),
        ),
      )
    }
  }
  // The one the page was opened to add, from a card's Connect or the
  // integration directory: a built one offered here, a custom one its owner
  // listed, or one the catalog offers here.
  reached('connections_shown', shown)
  let [shelf, can] = reached('connections_catalog', await catalog) ??
    [undefined, []]
  let listedHere = wanted && !taken.has(wanted.name) &&
    (wanted.built
      ? await offered(wanted)
      : listed.has(integrationEid(wanted.name)) && connectable(wanted))
  // The catalog reads no prose (@yaks/connections `catalogued`): the one
  // opened has its own, read by name.
  let found = at.add ? can.find((o) => o.name == at.add) : undefined
  let fromCatalog = found && wanted?.name == found.name
    ? { ...found, ...prose(wanted) }
    : found
  let described = wanted && !wanted.owner && Array.isArray(wanted.categories)
    ? wanted
    : undefined
  let asked = listedHere
    ? await card(wanted!)
    : fromCatalog
    ? await card(fromCatalog)
    : described
    ? { ...await card(described), available: false }
    : undefined
  reached('connections_asked', asked)
  let updates = bindings.flatMap((b) => {
    let app = roster.find((a) => !a.trashed && b.entity.eid == a.eid)
    return app && b.connection_binding
      ? [bindingProgress(
        app.title || app.slug,
        b.connection_binding as { count: number; next?: string },
      )]
      : []
  })
  let trash = at.trash &&
    await optional(
      'saved credentials in the trash',
      () => retainedCredentials(env, dir, here, own ? person : undefined),
    )
  let servers = await mcp
  let authorized = own ? await services : []
  if (!own) unavailable.delete('authorized services')
  return reached('connections_drawn', {
    ...unavailable.size ? { unavailable: [...unavailable].sort() } : {},
    ...updates.length ? { updates } : {},
    on: vaulted(env),
    ...trash
      ? {
        trash: trash.map(({ id, integration, at }) => ({
          id,
          integration,
          at,
        })),
      }
      : {},
    list: shown.sort((a, b) => a.integration.localeCompare(b.integration)),
    services: authorized ?? [],
    ...servers ? { mcp: servers } : {},
    borrowed: await Promise.all(
      loans.filter((l) => l[USES]).map(async (l): Promise<Borrowed> => {
        let eid = String(comp(l, 'edge').to)
        let b = loans.find((b) => b.entity.eid == eid)
        let c = comp(b, CONNECTION)
        let integration = String(c.integration)
        let i = knownIn(loans, integration)
        return {
          eid,
          integration,
          face: await faceOf(integration, i, await instructionsOf(env, i)),
          keyed: !i || keyed(i),
          hosts: i?.hosts ?? [],
          lender: names.get(String(c.owner)) ?? 'another space',
          app: usingOf(l, i),
        }
      }),
    ),
    built: (await offers ?? []).filter((b) => b.name != asked?.name),
    ...at.catalog !== false && shelf
      ? {
        catalog: shelf,
      }
      : {},
    ...at.open ? { open: at.open } : {},
    enable,
    ...asked ? { asked } : {},
    standIns,
    ...ceilings(here.tier, here)?.connections == null
      ? {}
      : { plan: { tier: here.tier, held: holding(held, here.eid) } },
  })
}

/** The Connections page of `space` as `ask` asks it (@yaks/platform/
 * connections-page `askOf`), as its row: what the page draws for its first
 * paint, and what the page graph's door answers and reads again as it moves.
 * On the person's own space it holds what they connected for themselves and
 * the services holding a grant from them; always, the MCP servers they keep
 * there, and the tools of the one the page opened. */
export let connectionsRow = async (
  env: Env,
  dir: ReturnType<typeof dirOf>,
  who: Who & { person: string },
  space: Space,
  ask: string,
  { readOnly = false, catalog = true }: Pick<Asked, 'readOnly' | 'catalog'> =
    {},
): Promise<Bundle> => {
  let q = new URLSearchParams(ask)
  let { person } = who
  let asked = (k: string) => q.get(k) ?? undefined
  let c = await connectionsOf(env, space, person, {
    dir,
    readOnly,
    catalog,
    servers: true,
    by: walkTo(space.slug, space.eid).path,
    own: personalSpace(dir, space, person),
    // Asked beside the directory's reads, and kept only on their own.
    services: import('./identity.ts').then((part) =>
      part.services(env, person, dir, readOnly)
    ),
    mcp: async ({ servers: kept, permissions }) =>
      (await import('./connected-mcp.ts')).mcpPage(
        env,
        dir,
        { person, role: who.role },
        space.eid,
        {
          kept,
          permissions,
          open: readOnly ? undefined : asked('mcp'),
          grant: asked('grant'),
          at: asked('at'),
        },
      ),
    enable: q.getAll('enable').flatMap((n) => n.split(',')),
    add: asked('detail'),
    find: asked('q'),
    open: asked('detail'),
    trash: q.has('trash'),
    deferSettlement: !q.has('detail'),
  })
  return pageRow(space.eid, ask, readOnly ? inspected(c) : c)
}

let catalogEntry = (o: Offer): CatalogEntry => ({
  name: o.name,
  title: o.title || o.name,
  tagline: o.tagline ?? '',
  logo: o.logo ?? '',
  image: o.image ?? '',
})

// What an integration says at length (@yaks/connections `Prose`).
let prose = (i: Integration) =>
  Object.fromEntries(
    (['description', 'details', 'docs', 'instructions'] as const)
      .flatMap((k) => i[k] == null ? [] : [[k, i[k]]]),
  )

// A lend changes host-owned caps in other spaces. Ownership is checked by
// its caller; only the resulting bundles are applied as the host.
export let lending = async (
  env: Env,
  app: string,
  integration: string,
  cap: number | null,
  binding?: string,
) => {
  let c = ctxOf(env)
  let bundles = await lend(
    c.graph.read,
    { app, integration, cap, binding },
    ownersOf(env),
  )
  await c.graph.apply(bundles)
}

// A connected mark is written beside the credential, before the vault has
// sealed it. Do not replace a working loan when sealing was given up on.
let ready = async (env: Env, connection: string) => {
  let [b] = await readOf(env)(
    line`.entity.eid=${connection}&.${CONNECTION}&?${SECRET}&?failed&?exception&?content&?${PROVISIONAL}`,
  )
  if (!holds(b)) {
    throw new Error('The connection was not saved.')
  }
  let why = comp(b, 'failed').reason ??
    (b.exception ? comp(b, 'content').body : undefined) ??
    comp(b, PROVISIONAL).note
  if (why) throw refuse('connection', String(why))
}

// The newly connected credential replaces the copy's borrowed link only once
// saving or signing in has succeeded. The lender's connection is untouched.
let attached = async (
  env: Env,
  who: Who,
  space: Space,
  app: string,
  connection: string,
  binding?: string,
) => {
  let at = await dirOf(env).appAt(app)
  if (
    who.role != 'owner' || !at || at.app.trashed || at.space.eid != space.eid
  ) {
    throw refuse('access', 'Only an owner of this space can connect its app.')
  }
  let c = ctxOf(env, who)
  let bundles = await attach(c.graph.read, {
    owner: space.eid,
    app,
    connection,
    binding,
  })
  if (bundles.length) await c.graph.apply(bundles)
}

/** What a POST from the page answers, when it is not a redirect. */
export type Said = {
  say: string
  no: boolean
  upload?: import('@yaks/blob/browser').Uploaded
  /** the occurrence a failure of ours was filed as (manage.ts `refusal`) */
  filed?: string
}

// Why a press did not work, and the occurrence it was filed as when the
// failure was ours.
let no = (say: string, filed?: string): Said => ({
  say,
  no: true,
  ...filed ? { filed } : {},
})

/**
 * What the person acting for a space holds of a connection, and of one app's
 * link to it. A link joins two sides: the connection, kept by the space or the
 * person it belongs to, and the app, kept by its space. A loan splits them: a
 * copy's link to a connection it borrows is its own space's, but for what the
 * lender keeps of it, which is recalling it and its cap, set through the
 * lender's own app's lend.
 */
export type Hold = {
  /** whose the connection is, where it is this space's or the person's own */
  kept?: 'space' | 'person'
  /** the app is a live app of this space */
  here: boolean
  /** the app's link to the connection, where it has one */
  link?: Comp
}

/** What the person acting for `space` holds of connection `b` and of the
 * link to it from `app`, as the directory says. */
export let holdOf = async (
  env: Env,
  space: Space,
  who: Who,
  b: Bundle | undefined,
  app: string,
): Promise<Hold> => {
  let owner = comp(b, CONNECTION).owner
  let at = b && EID.test(app) ? await dirOf(env).appAt(app) : null
  let [l] = at
    ? await readOf(env)(
      line`.entity.eid=${edgeEid(app, USES, b!.entity.eid)}&.${USES}`,
    )
    : []
  return {
    ...!b
      ? {}
      : owner == space.eid
      ? { kept: 'space' }
      : owner == who.person
      ? { kept: 'person' }
      : {},
    here: !!at && !at.app.trashed && at.space.eid == space.eid,
    ...l ? { link: comp(l, USES) } : {},
  }
}

let keptConnections = (env: Env, space: string, ids: string[]) =>
  ids.length
    ? readOf(env)(line`.entity.eid=${ids}&.${CONNECTION}.owner=${space}`)
    : []

/** Whether connection `connection` is space `space`'s own. */
export let spaceKeeps = async (env: Env, space: string, connection: string) =>
  EID.test(connection) &&
  (await keptConnections(env, space, [connection])).length > 0

/** Connection `connection` as a person knows it: its service's title, and
 * the account it signs in as where the service named one; null where there
 * is no such connection. */
export let connectionNamed = async (env: Env, connection: string) => {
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
export let spaceConnections = async (env: Env, space: Space, app: App) => {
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
 * asking (operator-approvals.ts). The act's choice, the link, and the
 * integration's default determine visitor access. Null where the connection
 * belongs to another space or the app is missing or trashed. */
export let outsiders = async (
  env: Env,
  space: Space,
  connection: string,
  app: string,
  anyone?: boolean,
): Promise<string[] | null> => {
  let dir = dirOf(env)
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

let lent = (h: Hold) => h.link?.lender != null

let GONE = 'The requested connection is no longer available in the space.'
let kept = (h: Hold) => h.kept ? undefined : GONE
let here = (h: Hold) => h.here ? undefined : 'Choose a live app in this space.'
let linked = (h: Hold) =>
  h.link ? undefined : 'The requested app no longer uses the connection.'

// Who may call out through a link is its app's space's to say, a copy's
// borrowed link included.
let setting = (h: Hold) =>
  !h.kept && !(h.here && lent(h)) ? GONE : linked(h) ??
    (h.here
      ? undefined
      : lent(h)
      ? 'Who may call out through a copy borrowing it is that copy’s ' +
        'space’s to say; you can change its cap or recall it.'
      : 'Who may call out through that app is its own space’s to say.')

// Each act at one app's link, and what it needs of the hold, as the sentence
// refusing it where the hold falls short. Any other act is on the connection
// alone, and needs only that it is kept here.
let ACTS: Record<string, (h: Hold) => string | undefined> = {
  own: (h) =>
    h.here && lent(h)
      ? undefined
      : 'Choose a connection this space’s app borrows.',
  lend: (h) =>
    h.kept == 'space'
      ? here(h) ?? linked(h)
      : h.here && lent(h)
      ? 'The app borrows the connection. Only the lending space can share the connection with another app.'
      : h.kept
      ? 'Only a connection this space keeps can be lent.'
      : GONE,
  recall: (h) =>
    kept(h) ??
      (lent(h)
        ? undefined
        : 'The requested app does not borrow the connection.'),
  attach: (h) => kept(h) ?? here(h),
  open: setting,
  close: setting,
}

/** Why the person may not do `act` (a connections page's `do`) with what they
 * hold, or nothing where they may: what the page asks of every post, and the
 * connector's tools of a connection or link they name that may be another's. */
export let barred = (act: string, h: Hold): string | undefined =>
  (ACTS[act] ?? kept)(h)

// The hosts a custom key may go to, as a person typed them.
let hostsOf = (text: string): string[] =>
  text.toLowerCase().split(/[\s,]+/).filter(Boolean)
let HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/

// The attempt a sign-in is begun with, as the vault holds it until it returns:
// who began it and from which sign-in, and the page to bring them back to.
type Held = {
  space: string
  connection: string | NewSignIn
  person: string
  /** the browser session it was begun from, which must still be signed in */
  session?: string
  /** the instrument it was begun from, credited with the connection */
  via?: string
  attempt: { state: string; until: number; verifier: string }
  back: string
  /** the copy replacing a borrowed connection after a successful sign-in */
  app?: string
  binding?: string
}

// The connections page of a space, where a sign-in begun there comes back to.
export let pageOf = (env: Host, space: string) =>
  manageAt(space, 'connections', env)

/** The connections page opened to add one integration, still naming it while
 * it is in its service's testing mode (`enabled`). */
export let addingAt = (env: Env, space: string, i: Integration) =>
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

/** A person's own connected connection through each integration, held for
 * them by an agent working in `space` (the Operator), by the integration's
 * name: theirs, or else that space's when they own it, one its service has
 * not refused first. The Gmail a space chose as its mailbox, once connected
 * as that address, comes before them all for its owners. */
export let ownConnections = async (
  env: Env,
  ctx: Pick<Asking, 'person' | 'dir'>,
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
export let ownConnection = async (
  env: Env,
  ctx: Pick<Asking, 'person' | 'dir'>,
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

// A chat integration is heard on as soon as it is connected (chat.ts): by
// yaks.app's own bot, or by the one the space brought. The connection stands
// whether or not its bot could start listening.
let heard = async (env: Env, connection: string) =>
  await (await import('./chat.ts')).connected(env, connection)
    .catch((e) => caught(e, { request: 'chat listen', connection }))

/** Where a sign-in begun from one of the space's own pages (the Operator's
 * Add to Discord) comes back to: that page, still naming the testing
 * integrations, else the space's connections page. Any other address is not
 * the space's, and is ignored. */
export let backTo = (
  env: Host,
  space: Pick<Space, 'slug'>,
  req: Request,
  path: string,
) => {
  let page = pageOf(env, space.slug)
  let to = path.startsWith('/') && !path.startsWith('//')
    ? new URL(path, page)
    : null
  let own = to && to.origin == new URL(page).origin &&
    to.pathname.startsWith(`${MANAGE}/${encodeURIComponent(space.slug)}/`)
  return enabling(own ? to!.href : page, enabled(req))
}

// A page, told how a sign-in went (@yaks/platform/cookie `telling`).
let told = (page: string, how: 'connected' | 'refused') =>
  telling(
    new Response(null, { status: 303, headers: { location: page } }),
    how == 'connected'
      ? { say: 'Connected.' }
      : { say: "The sign-in didn't finish. Try connecting again.", no: true },
    MANAGE,
  )

// Whether a connection is an app's ask that each person answers with their
// own, which is nobody's to connect.
let asking = async (read: Read, eid: string) =>
  (await read(line`.edge.to=${eid}&.${USES}&*`)).some((l) => comp(l, USES).each)

let namesAccount = (i: Integration | undefined) =>
  i?.account && !i.broker && !keyed(i)

// Send the person to the service, the attempt kept for its return.
let signingIn = async (
  req: Request,
  env: Env,
  c: Ctx,
  space: Space,
  who: Who,
  connection: string | NewSignIn,
  back = enabling(pageOf(env, space.slug), enabled(req)),
  app?: string,
  again = false,
  binding?: string,
): Promise<Response> => {
  // The space's mailbox signs in as the address the space chose for it.
  let box = typeof connection == 'string'
    ? await (await import('./gmail-mailbox.ts')).mailboxFor(env, space.eid)
    : undefined
  let expected = box?.connection == connection ? box.address : undefined
  let { url: to, attempt } = await begin(
    c,
    connection,
    again,
    expected ?? await dirOf(env).emailAt(who.person!) ?? undefined,
  )
  // A brokered sign-in returns to its broker, and is settled from there.
  if (!attempt) {
    return new Response(null, { status: 303, headers: { location: to } })
  }
  await opens(c, connection, to)
  let held: Held = {
    space: space.slug,
    connection,
    person: who.person!,
    ...who.session ? { session: who.session } : {},
    ...who.via ? { via: who.via } : {},
    attempt,
    back,
    ...app ? { app } : {},
    ...binding ? { binding } : {},
  }
  await hold(env, ATTEMPT, attempt.state, held)
  return new Response(null, { status: 303, headers: { location: to } })
}

// The kind of attempt a connection's sign-in is held as (attempts.ts).
let ATTEMPT = 'connect'

/**
 * A POST from the connections page: a key pasted into a connection, a Connect
 * button, a Disconnect button, or a new connection — a service nobody built,
 * given a name, the hosts its key may go to and the key. Answered as a
 * redirect when the person is sent to a service to sign in, else as what the
 * page should say.
 */
export let connecting = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who,
  form: FormData,
  timing: Clock = clock(),
): Promise<Response | Said> => {
  let field = (k: string) => String(form.get(k) ?? '').trim()
  let act = field('do')
  let c = ctxOf(env, who)
  // What was typed into the key box, for a connection through `integration`.
  let pasted = async (integration: string) =>
    givenOf(form, fieldsOf(await known(c.graph.read, integration)))
  // The page is its space owner's alone (apps.ts `manage`).
  if (who.role != 'owner') {
    return no('Only an owner of this space can change its connections.')
  }
  if (['key', 'add', 'own'].includes(act) && !vaulted(env)) {
    return no('Saving credentials is currently unavailable.')
  }
  if (act.startsWith('mcp-') || act.startsWith('source-')) {
    if (['mcp-add', 'mcp-key', 'mcp-client'].includes(act) && !vaulted(env)) {
      return no('Saving credentials is currently unavailable.')
    }
    let { pageServers, sourceActed } = await import('./connected-mcp.ts')
    let { acted } = await import('@yaks/connections/mcp')
    try {
      let dir = dirOf(env)
      // The machine a server is added on is this space's, the one whose
      // tunnel the page's owner holds.
      let asked = (k: string) =>
        k == 'machine' && field(k) ? space.eid : field(k)
      let said = await sourceActed(env, dir, who, act, field) ??
        await acted(
          pageServers(env, dir, who, space.eid),
          act,
          asked,
          (k) => form.getAll(k).map(String),
        )
      // A server found to take a sign-in goes straight to it.
      if (typeof said == 'object' && said) {
        if ('alternative' in said) {
          let { name, title } = said.alternative
          let i = await known(c.graph.read, name)
          if (
            !i?.built ||
            !connectable(i, await signsInWith(c.vault, c.graph.read, i))
          ) {
            return no(`${title} sign-in is currently unavailable.`)
          }
          let to = new URL(enabling(pageOf(env, space.slug), enabled(req)))
          to.searchParams.set('detail', name)
          return new Response(null, {
            status: 303,
            headers: { location: to.href },
          })
        }
        return await signingIn(req, env, c, space, who, said.signIn)
      }
      if (said != null) return { say: said, no: false }
    } catch (e) {
      if (e instanceof CallError) return no(e.message)
      return no(
        UNCONFIRMED,
        caughtAs(e, pressOf(form)),
      )
    }
  }
  try {
    if (act == 'restore-credential') {
      let dir = dirOf(env)
      let one = await credentialAt(
        env,
        dir,
        space,
        who.person ?? '',
        field('retained'),
      )
      if (!one) {
        return no('The saved credential is no longer available in the space.')
      }
      return { say: await restoreCredential(env, dir, one, who), no: false }
    }
    let eid = field('connection')
    if (act == 'add') {
      let name = field('integration').slice(0, 60)
      let hosts = hostsOf(field('hosts'))
      if (!name) return no('Give the service a name.')
      if (hosts.some((h) => !HOST.test(h))) {
        return no('A host is an address like api.example.com.')
      }
      // A card's Connect names a service the catalog may only offer yet,
      // which is written as an integration first; a key for a service of
      // the space's own names its hosts.
      let i = await known(c.graph.read, name)
      let pending = i && !i.built && !i.owner && Array.isArray(i.categories)
      if (!hosts.length && (!i || pending)) {
        await adopting(
          env,
          await offersOf(env, await catalogued(c.graph.read)),
          name,
        )
        i = await known(c.graph.read, name)
      }
      // A person's own account says who they are, so it is theirs wherever
      // they connect it: a space's would stand for whichever of its owners
      // there is, and for nobody once it has two. One the space's plan has
      // no room for is refused before it is asked for.
      let owner = i?.personal ? who.person! : space.eid
      await c.admit!(owner)
      if (namesAccount(i)) {
        let back = backTo(env, space, req, field('back'))
        return await signingIn(req, env, c, space, who, {
          owner,
          integration: name,
        }, back)
      }
      let made = await c.graph.apply(
        await need(c.graph.read, {
          owner,
          integration: name,
          hosts: hosts.length ? hosts : undefined,
          // Said only by whoever makes it; adding a key says nothing of it.
          ...field('instructions')
            ? { instructions: field('instructions') }
            : {},
        }),
      )
      eid = made[0].entity.eid
      if (i && !keyed(i)) {
        let back = backTo(env, space, req, field('back'))
        return await signingIn(req, env, c, space, who, eid, back)
      }
    }
    let [b] = EID.test(eid)
      ? await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
      : []
    let owner = comp(b, CONNECTION).owner
    let app = field('app')
    let refused = barred(act, await holdOf(env, space, who, b, app))
    if (refused) return no(refused)
    if (act == 'own') {
      let integration = integrationOf(b)
      let i = await known(c.graph.read, integration)
      let [l] = await c.graph.read(
        line`.entity.eid=${edgeEid(app, USES, eid)}&.${USES}`,
      )
      let u = comp(l, USES)
      let binding = u.separate && typeof u.binding == 'string'
        ? u.binding
        : undefined
      let given = await pasted(integration)
      if ((!i || keyed(i)) && typeof given == 'string') return no(given)
      await c.admit!(space.eid)
      if (namesAccount(i)) {
        return await signingIn(
          req,
          env,
          c,
          space,
          who,
          { owner: space.eid, integration },
          undefined,
          app,
          false,
          binding,
        )
      }
      let made = await c.graph.apply(
        await need(c.graph.read, {
          owner: space.eid,
          integration,
          scopes: strs(comp(b, CONNECTION).scopes),
        }),
      )
      let own = made[0].entity.eid
      if (i && !keyed(i)) {
        return await signingIn(
          req,
          env,
          c,
          space,
          who,
          own,
          undefined,
          app,
          false,
          binding,
        )
      }
      await connect(c, own, given as Given)
      await ready(env, own)
      await heard(env, own)
      await attached(env, who, space, app, own, binding)
      return { say: 'The app uses your own connection now.', no: false }
    }
    // What is said about a custom integration is its owner's to change: for
    // a space's, the space's owner (@yaks/connections `set`). Where its key
    // goes never changes.
    if (act == 'icon') {
      let file = form.get('icon')
      if (!(file instanceof File) || !file.size) {
        return no('Choose an icon.')
      }
      let integration = integrationOf(b)
      let image = await suppliedIcon(env, integration, String(owner), file)
      let bundles = await set(c.graph.read, {
        owner: String(owner),
        integration,
        image,
      })
      await c.graph.apply(bundles)
      return {
        say: 'Icon saved.',
        no: false,
        upload: {
          eid: image,
          attachment: integrationEid(integration),
          url: integrationLogo({ name: integration, image }, env)!,
          mime: file.type,
          bytes: file.size,
        },
      }
    }
    if (act == 'about' || act == 'list' || act == 'unlist') {
      let before = act == 'about'
        ? await known(c.graph.read, integrationOf(b))
        : undefined
      let bundles = await set(c.graph.read, {
        ...act == 'about'
          ? Object.fromEntries(ABOUT.map((k) => [k, field(k)]))
          : { listed: act == 'list' },
        owner: String(owner),
        integration: integrationOf(b),
      })
      if (bundles.length) await c.graph.apply(bundles)
      if (act == 'about' && field('site') && field('site') != before?.site) {
        let current = await known(c.graph.read, integrationOf(b))
        if (current) await discoverIcon(env, current)
      }
      return {
        say: act == 'about'
          ? `Saved what ${integrationOf(b)} says.`
          : act == 'list'
          ? `${integrationOf(b)} is listed in the integration directory, ` +
            'for anyone to add to a space of theirs with their own key. The ' +
            'page shows it within half a minute.'
          : `${integrationOf(b)} is out of the integration directory.`,
        no: false,
      }
    }
    if (act == 'lend') {
      let cap = field('cap') == '' ? null : Number(field('cap'))
      let [l] = await c.graph.read(
        line`.entity.eid=${edgeEid(app, USES, eid)}&.${USES}`,
      )
      let binding = comp(l, USES).binding
      await lending(
        env,
        app,
        integrationOf(b),
        cap,
        typeof binding == 'string' ? binding : undefined,
      )
      return {
        say: cap == null
          ? 'Stopped lending to installed copies.'
          : `Installed copies may each make ${cap} calls per month.`,
        no: false,
      }
    }
    if (act == 'recall') {
      let host = ctxOf(env)
      await host.graph.apply(
        await recall(host.graph.read, { connection: eid, app }, ownersOf(env)),
      )
      return {
        say: 'Stopped lending to that copy; it needs its own connection now.',
        no: false,
      }
    }
    if (act == 'attach') {
      let bundles = await attach(c.graph.read, {
        owner: space.eid,
        app,
        connection: eid,
        binding: field('binding') || undefined,
      })
      if (bundles.length) await c.graph.apply(bundles)
      let at = (await dirOf(env).appAt(app))!.app
      return {
        say: `${at.title || at.slug} can now use ${integrationOf(b)}.`,
        no: false,
      }
    }
    // Opening a connection to anyone using an app, or closing it to its
    // members again, is the person's act on one link (@yaks/member
    // `callsOut`); what the app's code reads does not move.
    if (act == 'open' || act == 'close') {
      let i = await known(c.graph.read, integrationOf(b))
      let anyone = visitorsAllowed(visitorPolicy(i), act == 'open')
      await c.graph.apply([{
        entity: { eid: edgeEid(app, USES, eid) },
        [USES]: { anyone },
      }])
      return {
        say: anyone
          ? 'Anyone who can open the app can now use this connection.'
          : 'Only app members can use this connection now.',
        no: false,
      }
    }
    if (act == 'mailbox' || act == 'unmailbox') {
      let { chooseMailbox } = await import('./gmail-mailbox.ts')
      return await chooseMailbox(
        env,
        dirOf(env),
        space,
        act == 'mailbox' ? eid : undefined,
      )
    }
    if (act == 'disconnect') {
      // A mailbox whose account is disconnected is no longer the mailbox.
      let { chooseMailbox, mailboxFor } = await import('./gmail-mailbox.ts')
      let say = await ended(env, eid)
      if ((await mailboxFor(env, space.eid))?.connection == eid) {
        await chooseMailbox(env, dirOf(env), space)
      }
      return { say, no: false }
    }
    let integration = integrationOf(b)
    let signing = act == 'signin' || act == 'reconnect'
    let [each, i] = await Promise.all([
      owner == space.eid && asking(c.graph.read, eid),
      signing ? undefined : known(c.graph.read, integration),
    ])
    if (each) {
      return no('Each person connects their own, from the app.')
    }
    if (signing) {
      let back = enabling(pageOf(env, space.slug), enabled(req))
      let again = act == 'reconnect'
      return await signingIn(
        req,
        env,
        c,
        space,
        who,
        eid,
        back,
        undefined,
        again,
      )
    }
    let fields = fieldsOf(i)
    let given = givenOf(form, fields)
    let login = !!i?.owner && loginFields(fields)
    if (typeof given == 'string') return no(given)
    await timing.time('connection_write', () =>
      connect(
        {
          ...c,
          graph: {
            read: c.graph.read,
            apply: (rows) =>
              timing.time('connection_apply', () =>
                Promise.resolve(c.graph.apply(rows))),
          },
        },
        eid,
        given,
      ))
    await timing.time('connection_ready', () => ready(env, eid))
    // A person's own number is set up once its key is kept, where a phone
    // connects one through this integration (operator-line.ts).
    let [number] = login ? [] : await Promise.all([
      timing.time('connection_check', async () => {
        let { lined } = await import('./operator-line.ts')
        return await lined(env, integration, eid)
      }).catch((error) =>
        no(
          'We saved your credentials but couldn’t check the phone numbers on this account. We’ve reported the problem.',
          caughtAs(error, {
            request: 'check connection numbers',
            connection: eid,
          }),
        )
      ),
      ...i?.chat ? [timing.time('connection_chat', () => heard(env, eid))] : [],
    ])
    if (number) return number
    return {
      say: login
        ? 'Sign-in details saved.'
        : fields.length > 1
        ? 'Credentials saved.'
        : 'Saved. The key is kept safe and never shown again.',
      no: false,
    }
  } catch (e) {
    if (e instanceof CallError) return no(e.message)
    // A broker that would not start a sign-in is ours to set up, and pressing
    // again asks it the same.
    let said = e instanceof BrokerError && e.answered < 500 &&
        e.answered != 429
      ? 'The sign-in could not start. We’ve been told and are fixing it.'
      : UNCONFIRMED
    // Which press it was and what the page said, so support reads both, and
    // the page's trail joins it there.
    return no(said, caughtAs(e, { ...pressOf(form), shown: said }))
  }
}

// What a press on the connections page asked: its button and the connection
// or service it names, never a field's value.
let pressOf = (form: FormData) => {
  let field = (k: string) => String(form.get(k) ?? '').trim() || undefined
  return {
    request: 'POST /manage/connections',
    press: field('do'),
    connection: field('connection'),
    integration: field('integration')?.slice(0, 60),
  }
}

// The directory the doors below ask, as apps.ts asks it.
let dirOf = (env: Env) => directory(bound(env.DIRECTORY, dirPart.fetch, env))

/** Finish the hosted work for a saved OAuth connection. */
export let finishConnection = async (env: Env, saved: Bundle[], app?: {
  who: Who
  space: Space
  eid: string
  binding?: string
}) => {
  let eid = saved.find((b) => b[CONNECTION] && holds(b))?.entity.eid
  if (!eid) throw new Error('The service did not return a connected account.')
  await ready(env, eid)
  if (app) await attached(env, app.who, app.space, app.eid, eid, app.binding)
  // The person is sent back as soon as the connection stands: its bot starts
  // listening after the answer. Sealing the credential queued each app update.
  background(apart(() => heard(env, eid)))
}

// The return from a service's sign-in page, in whichever browser or app it
// lands. The attempt its `state` names must have been begun by a person still
// signed in where they began it, for their own connection or one of a space
// they still own, and it is finished as that person, with their rights.
// Anything else is sent back to the page it was begun from to start again.
//
// Whoever approves at the service gives their account to the attempt's
// space, and the service names only yaks.app. So a return to a browser not
// signed in as the person who began it, such as a stranger's who followed a
// link they were sent, attaches nothing until the person there has been shown
// which space would get their account and who began it, and answers
// (`confirming`). The beginner's own browser finishes at once.
export let callback: Door<Env> = async ({ env, req, path, space }) => {
  if (space != null) return null
  if (path == CLIENT) {
    let { client } = await import('@yaks/mcp-client/oauth')
    return Response.json(client(url(env, CLIENT), url(env, CALLBACK)), {
      headers: { 'cache-control': 'public, max-age=3600' },
    })
  }
  if (path == APPROVE) return await approving(req, env)
  if (path != CALLBACK && path != CONNECTION_INSTALL) return null
  if (path == CONNECTION_INSTALL) {
    return (await import('./connection-install.ts')).choose(req, env)
  }
  let answer = (to: string) =>
    new Response(null, { status: 303, headers: { location: to } })
  let params = new URL(req.url).searchParams
  let states = params.getAll('state')
  let [state] = states
  if (!state && states.length <= 1) {
    return req.method == 'GET' && params.has('code')
      ? (await import('./connection-install.ts')).outside(req, env, params)
      : answer(url(env, MANAGE))
  }
  let one = states.length == 1 ? state : null
  let dir = dirOf(env)
  // The attempt is read, and taken only once it is answered.
  let [held, here] = await Promise.all([
    one ? waiting<Held>(env, ATTEMPT, one) : null,
    whoIs(req, env, () => Promise.resolve(null), null, dir),
  ])
  // What the attempt names is asked at once.
  let connection = held?.connection
  let eid = typeof connection == 'string' ? connection : undefined
  let [at, began, [b]] = held
    ? await Promise.all([
      dir.space(held.space),
      !held.session ||
      live(env, { ...held, via: held.via ?? '', session: held.session }),
      eid ? readOf(env)(line`.entity.eid=${eid}&.${CONNECTION}`) : [],
    ])
    : [null, false, []]
  let who: Who | null = held && at && began
    ? {
      person: held.person,
      role: await dir.role(at, held.person),
      ...held.via ? { via: held.via } : {},
      ...held.session ? { session: held.session } : {},
    }
    : null
  let owner = typeof connection == 'object'
    ? connection.owner
    : comp(b, CONNECTION).owner
  // A return that cannot be finished is a failure to hear about, and the
  // person goes back to the page they began on, told so; never to another
  // space's.
  let why = !state
    ? 'it named no attempt'
    : !held
    ? 'its attempt was never begun, or was already finished'
    : !at
    ? 'its space is gone'
    : !began || !who
    ? 'the person who began it has since signed out'
    : eid && !b
    ? 'its connection is gone'
    : owner != who.person && !(owner == at.eid && who.role == 'owner')
    ? 'the person who began it does not own its space'
    : null
  if (why || !held || !at || !who) {
    if (held) await take(env, ATTEMPT, one)
    caught(new Error(`A sign-in came back unfinished: ${why}.`), {
      request: `GET ${CALLBACK}`,
      ...held ? { space: held.space, connection: eid } : {},
    })
    return held ? told(held.back, 'refused') : answer(url(env, MANAGE))
  }
  if (params.has('code') && here.person != held.person) {
    // The browser that began it, whose session the directory no longer
    // holds: still asked, and a failure to hear about.
    let lost = await lapsed(req, env, dir)
    if (lost?.person == held.person) {
      caught(
        new Error(
          `A sign-in came back to the browser that began it, whose session did not hold: ${lost.why}.`,
        ),
        {
          request: `GET ${CALLBACK}`,
          space: held.space,
          connection: eid,
        },
      )
    }
    let name = typeof connection == 'object'
      ? connection.integration
      : integrationOf(b)
    let asked = await confirming(req, env, held, at, name)
    if (asked) return asked
  }
  if (!await take(env, ATTEMPT, one)) return answer(url(env, MANAGE))
  let { back } = held
  try {
    let c = ctxOf(env, who)
    c.graph.read = readOf(env, true)
    let saved = await connect(c, held.connection, {
      attempt: held.attempt,
      callback: req.url,
      person: held.person,
    })
    await finishConnection(
      env,
      saved,
      held.app
        ? { who, space: at, eid: held.app, binding: held.binding }
        : undefined,
    )
    return told(back, 'connected')
  } catch (e) {
    caught(e, { request: `GET ${CALLBACK}` })
    return told(back, 'refused')
  }
}

// The headers of a page that holds a return from a service: never kept,
// framed or named to another site.
let PRIVATE = {
  'cache-control': 'private, no-store',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
}

// A space as a person asked to give it their account reads it: by its
// address, which its owner cannot make read as another's, and the title they
// chose beside it as theirs, on one line.
let spaceNamed = (env: Env, at: { slug: string; title?: string | null }) => {
  let address = spaceHost(env, at.slug)
  let title = at.title?.replace(/\s+/g, ' ').trim()
  return title && title != at.slug
    ? `${address} (its owner calls it “${title}”)`
    : address
}

// A return that came back to a browser other than the one that began it
// (`callback`): the page asking the person there whether to give their
// account to the attempt's space, or what they answered. Declining takes the
// attempt, so its code is never exchanged and the space holds nothing of
// theirs. Null once they chose Connect, for the attempt to finish.
let confirming = async (
  req: Request,
  env: Env,
  held: Held,
  at: Space,
  name: string,
): Promise<Response | null> => {
  let form = req.method == 'POST'
    ? await req.formData().catch(() => null)
    : null
  let chose = form?.get('answer')
  if (chose == 'connect') return null
  let { page } = await import('./pages.ts')
  let space = spaceNamed(env, at)
  if (chose == 'decline') {
    await take(env, ATTEMPT, held.attempt.state)
    return page(env, {
      title: 'Not connected',
      lead:
        `Nothing of yours was connected to ${space}. You can close this page.`,
      headers: PRIVATE,
    })
  }
  let dir = dirOf(env)
  let [i, beginner] = await Promise.all([
    known(readOf(env), name),
    dir.emailAt(held.person).then((e) => e ?? dir.phoneAt(held.person)),
  ])
  let service = i?.title || name
  let { approveConnect } = await import('@yaks/platform/connections-view')
  return page(
    env,
    {
      title: `Connect ${service}?`,
      lead: `The ${service} account you just approved would be connected to ` +
        `the space ${space}, for its Operator and apps to use. ` +
        `${beginner ?? 'Someone'} began this connect in another browser. ` +
        'Connect it only if that was you, or you mean to give them your account.',
      headers: PRIVATE,
    },
    approveConnect(new URL(req.url)),
  )
}

// The mark on a connection whose brokered grant waits for the account that
// approved it (@yaks/connections `settle`).
let APPROVING = 'approving'

// What a connection held for the account that approved it waits on, as its
// row says it; empty for one not held.
let waitsOn = (b: Bundle) => {
  let { account } = comp(b, APPROVING)
  if (!b[APPROVING]) return ''
  return account
    ? `Approved by ${account}, which isn't your address: waiting for it ` +
      'to confirm by the link we mailed it'
    : "Approved by an account the service didn't name, so nothing was connected"
}

// What the link mailed to an approving account carries.
type Approval = { connection: string; id: string }

// Whose a connection is, as a letter or page names it.
let whose = async (env: Env, b: Bundle) => {
  let owner = String(comp(b, CONNECTION).owner)
  let at = await dirOf(env).at(owner)
  return at ? `the space ${spaceNamed(env, at)}` : 'an account on yaks.app'
}

// A brokered grant held because the account that approved it is not the
// beginner's (`settle`): that account is mailed, once per held grant, a link
// to confirm or decline it. Only the account the service named is ever
// written to.
let askApprover = async (
  env: Env,
  b: Bundle,
  i: Integration,
  held: Comp,
) => {
  let to = String(held.account ?? '')
  if (!to.includes('@') || !env.SESSION_SECRET) return
  let t = await seal(
    'approving',
    { connection: b.entity.eid, id: String(held.id) } satisfies Approval,
    env.SESSION_SECRET,
  )
  let link = `${url(env, APPROVE)}?t=${encodeURIComponent(t)}`
  let service = i.title || i.name
  let began = held.began ? String(held.began) : 'Someone'
  await mail(env)({
    to,
    subject: `Connect your ${service} to yaks.app?`,
    body: `You just gave ${service} access to ${to}. ${began} began this ` +
      `connect, for ${await whose(env, b)}, and nothing is connected until ` +
      `you confirm it here:\n\n${link}\n\nIf that wasn't you, or you don't ` +
      `mean to give them your account, decline, or ignore this letter: the ` +
      `access is forgotten in a day.`,
    about: b.entity.eid,
  })
}

// The page the link mailed to an approving account opens (`askApprover`): which
// service, whose it would be and who began it, with Connect and Decline.
// Opening it changes nothing, so a mail scanner's fetch spends nothing; a
// press answers the hold, and a link whose hold is answered or gone opens
// nothing.
let approving = async (req: Request, env: Env): Promise<Response> => {
  let { page } = await import('./pages.ts')
  let t = new URL(req.url).searchParams.get('t') ?? ''
  let asked = env.SESSION_SECRET
    ? await opened<Approval>('approving', t, env.SESSION_SECRET)
    : null
  let [b] = asked
    ? await readOf(env)(
      line`.entity.eid=${asked.connection}&.${CONNECTION}&?${APPROVING}`,
    )
    : []
  let held = b && comp(b, APPROVING)
  let nothing = () =>
    page(env, {
      title: 'Nothing to confirm',
      lead: 'This link was already answered, or the access it asked about ' +
        'was forgotten. Nothing of yours is connected by it.',
      headers: PRIVATE,
    })
  // A hold past its day is as good as forgotten: its own run forgets it, and
  // `approve` connects nothing by it.
  if (!asked || !held || held.id != asked.id || lapsedHold(held, Date.now())) {
    return nothing()
  }
  let i = await known(readOf(env), integrationOf(b))
  let service = i?.title || integrationOf(b)
  let space = await whose(env, b)
  let form = req.method == 'POST'
    ? await req.formData().catch(() => null)
    : null
  let chose = form?.get('answer')
  let c = ctxOf(env)
  if (chose == 'decline') {
    await decline(c, asked.connection, asked.id)
    return page(env, {
      title: 'Not connected',
      lead: `Nothing of yours was connected to ${space}, and the access ` +
        'you gave is forgotten. You can close this page.',
      headers: PRIVATE,
    })
  }
  if (chose == 'connect') {
    if (!(await approve(c, asked.connection, asked.id)).length) {
      return nothing()
    }
    await ready(env, asked.connection)
    return page(env, {
      title: 'Connected',
      lead: `Your ${service} is connected to ${space}.`,
      headers: PRIVATE,
    })
  }
  let { approveConnect } = await import('@yaks/platform/connections-view')
  return page(
    env,
    {
      title: `Connect ${service}?`,
      lead: `The ${service} account ${held.account} would be connected to ` +
        `${space}, for its Operator and apps to use. ` +
        `${held.began || 'Someone else'} began this connect. Connect it ` +
        'only if that was you, or you mean to give them your account.',
      headers: PRIVATE,
    },
    approveConnect(new URL(req.url)),
  )
}

/** Begin linking the person's own account through `integration` (a chat
 * platform's user, `discord-account`) from Profile: a connection of theirs,
 * not a space's, so any member links themselves, and every space's Operator
 * knows them there (chat.ts `linked`). The sign-in is held under `space`,
 * their own, and returns to `back`. One they began and never finished is
 * begun again rather than another made. */
export let linkOwn = async (
  req: Request,
  env: Env,
  who: Who & { person: string },
  space: Space,
  integration: string,
  back: string,
): Promise<Response> => {
  let c = ctxOf(env, who)
  if (namesAccount(await known(c.graph.read, integration))) {
    return await signingIn(req, env, c, space, who, {
      owner: who.person,
      integration,
    }, back)
  }
  let [begun] = (await c.graph.read(
    line`.${CONNECTION}.owner=${who.person}&*`,
  )).filter((b) => comp(b, CONNECTION).integration == integration && !holds(b))
  let eid = begun?.entity.eid ??
    (await c.graph.apply(
      await need(c.graph.read, { owner: who.person, integration }),
    ))[0].entity.eid
  return await signingIn(req, env, c, space, who, eid, back)
}

// Where an app sends a person to connect their own account, within its
// `/api/`.
let OWN = '/connections/'

// The Connect button an app asks for, drawn by the platform at the app's own
// address. Whoever may read the app may connect their own account for it, once
// the app asks each person for that integration; what they connect is theirs,
// and only they call out through it. A sign-in is begun at the platform's
// address, so a request at a space's own domain is sent to the same page there
// first.
export let own: Answer = async (
  { env, req, path, space, app, who, refuse },
) => {
  if (!path.startsWith(OWN)) return null
  let integration = decodedPath(path.slice(OWN.length))
  if (integration == null) return (await import('./pages.ts')).lost(env)
  let here = `https://${space.slug}.${apex(env)}/${app.slug}/api${path}${
    new URL(req.url).search
  }`
  if (!domainOf(req, env)) return Response.redirect(here, 303)
  if (!who.person) return Response.redirect(signInAt(here, env), 303)
  if (!appReads(app.access, who)) return refuse('not_a_reader')
  let c = ctxOf(env, who)
  let asked = await using(c.graph.read, {
    app: app.eid,
    integration,
    owner: space.eid,
    each: true,
  })
  let i = asked && await known(c.graph.read, integration)
  // Load the page renderer when the Connect door answers.
  let { lost } = await import('./pages.ts')
  let { askConnect } = await import('./signin-pages.ts')
  if (!asked || !i || (i.testing && !enabled(req).includes(integration))) {
    return lost(env)
  }
  let back = `https://${space.slug}.${apex(env)}/${app.slug}/`
  let page = async (said?: Said) => {
    // A sign-in finished at a broker shows as connected here too.
    await settling(env, [who.person!], integration)
    let mine = await using(c.graph.read, {
      app: app.eid,
      integration,
      owner: who.person!,
      each: true,
    })
    // The app's ask, which says why it wants one.
    let [ask] = await c.graph.read(
      line`.entity.eid=${edgeEid(app.eid, USES, asked.entity.eid)}&.${USES}&*`,
    )
    return askConnect({
      app: app.title,
      why: whyOf(ask),
      access: accessOf(i, strs(comp(asked, CONNECTION).scopes)),
      face: await faceOf(integration, i, await instructionsOf(env, i)),
      keyed: keyed(i),
      on: !keyed(i) || vaulted(env),
      held: holds(mine),
      refused: !!mine?.[REFUSED],
      back,
      ...said,
    }, env)
  }
  if (req.method != 'POST') return page()
  let form = await req.formData().catch(() => new FormData())
  let given = givenOf(form, fieldsOf(i))
  if (keyed(i) && !vaulted(env)) {
    return page(no('Saving credentials is currently unavailable.'))
  }
  if (keyed(i) && typeof given == 'string') return page(no(given))
  try {
    // Their own is read by the name the app's ask gives it.
    let [ask] = await c.graph.read(
      line`.entity.eid=${edgeEid(app.eid, USES, asked.entity.eid)}&.${USES}`,
    )
    let binding = comp(ask, USES).binding
    let [made] = await c.graph.apply(
      await need(c.graph.read, {
        owner: who.person,
        app: app.eid,
        integration,
        scopes: (comp(asked, CONNECTION).scopes ?? []) as string[],
        each: true,
        binding: typeof binding == 'string' ? binding : undefined,
      }),
    )
    let eid = made.entity.eid
    if (!keyed(i)) return await signingIn(req, env, c, space, who, eid, back)
    await connect(c, eid, given as Given)
    let [now] = await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
    return now?.exception
      ? page(
        no(String(comp(now, 'content').body ?? 'It could not be saved.')),
      )
      : Response.redirect(back, 303)
  } catch (e) {
    if (e instanceof CallError) return page(no(e.message))
    caught(e, { request: `POST /api${path}` })
    return page(no(e instanceof Error ? e.message : "That didn't work."))
  }
}

/** The connection `eid` as the app `app` of the space `space` may hear and
 * speak through: the space's own, and one the app `uses`; else null. What a
 * webhook arrives through, and what an app's chat message is posted by
 * (chat.ts `appChatters`). */
export let usedBy = async (
  env: Partial<Env> & Pick<Env, 'STORE'>,
  space: string,
  app: string,
  eid: string,
): Promise<Bundle | null> => {
  if (!EID.test(eid)) return null
  let read = readOf(env)
  let [b] = await read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
  if (!b || comp(b, CONNECTION).owner != space) return null
  let used = await read(line`.edge.from=${app}&.edge.to=${eid}&.${USES}`)
  return used.length ? b : null
}

// A webhook, kept in the app's store as the request it was.
export let hook: Door<Env> = async ({ env, req, path, space: slug }) => {
  if (slug == null || !path.startsWith(HOOKS)) return null
  let lost = () => new Response('not found', { status: 404 })
  if (req.method != 'POST') {
    return new Response('webhooks are POSTed', { status: 405 })
  }
  let [name, eid, ...rest] = path.slice(HOOKS.length).split('/')
  let dir = dirOf(env)
  // A hook keeps arriving at the address it was registered with after the
  // space or the app moves, and its sender follows no redirect, so it is
  // served where it lands (directory.ts `answering`, D-131924).
  let space = rest.length ? null : await dir.answering(slug)
  let app = space && name ? await dir.answeringApp(space, name) : null
  let b = space && app && !app.trashed
    ? await usedBy(env, space.eid, app.eid, eid)
    : null
  if (!space || !app || !b) return lost()
  let body = await req.text()
  if (body.length > HOOK_ROOM) {
    return new Response('too large', { status: 413 })
  }
  let i = await known(readOf(env), String(comp(b, CONNECTION).integration))
  let verified: boolean | undefined
  if (i?.signature) {
    let key = keyed(i)
      ? await reveal(vaultOf(env), String(comp(b, SECRET).name), {
        env: () => undefined,
      })
      : undefined
    let why = key
      ? await refusal(i.signature, key, body, req.headers)
      : 'no key is kept to check it with'
    if (why) return new Response(why, { status: 401 })
    verified = true
  }
  let headers = Object.fromEntries(
    [...req.headers].filter(([k]) => k != 'cookie'),
  )
  let id = req.headers.get('webhook-id') ??
    req.headers.get('x-github-delivery') ?? crypto.randomUUID()
  await metaOf(appStore(env.STORE, space, app, env)).apply(
    hooked({
      id,
      source: String(comp(b, CONNECTION).integration),
      method: req.method,
      path,
      headers: JSON.stringify(headers),
      body,
      ...(verified == null ? {} : { verified }),
    }),
    KERNEL,
  )
  return new Response(null, { status: 204 })
}
