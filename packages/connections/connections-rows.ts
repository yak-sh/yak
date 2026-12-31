// The rows a space's connections page is drawn from (./connections-page.ts):
// its connections and the apps that use each, what its apps borrow, and what
// the catalog offers. The host lends the services holding a grant from the
// person and the page of their MCP servers.
import { accessOf, type Why, whyOf } from './why.ts'
import { stampOf, writerName } from '@yaks/dashboard/stamps'
import { personalSpace, retainedCredentials } from './credential-trash.ts'
import { recoveryAt, recoveryLine, recoveryOf } from './recovery.ts'
import { type Built, line, sub } from '@yaks/query'
import { GMAIL } from '@yaks/mail/gmail'
import { gmailMailboxOf, mailboxQuery, mailboxReady } from './gmail-mailbox.ts'
import { friendPermissions } from '@yaks/member/app-friend-permissions'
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
  type Request,
  type Section,
  type Service,
  SHOWN,
  type Shown,
  type Using,
} from './connections-page.ts'
import {
  ABOUT,
  bindingOf,
  borrowed,
  chatConnections,
  configuredConnections,
  connectable,
  CONNECTION,
  fieldsOf,
  find,
  holds,
  INTEGRATION,
  type Integration,
  integrationEid,
  keyed,
  kind,
  kinds,
  known,
  knownIn,
  lacking,
  LIMITED,
  list,
  type Offer,
  type Path,
  probe,
  PUBLISHED,
  type Read,
  REFUSED,
  returnable,
  signsInWith,
  standIn,
  standing,
  USES,
  visitorPolicy,
  visitorsAllowed,
} from './mod.ts'
import { PROVISIONAL } from '@yaks/effects'
import { capOf, monthOf, spent } from './calls.ts'
import type { Bundle, Taken } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'
import { ceilings } from '@yaks/platform/plans'
import { background, caught } from '@yaks/workerd/defects'
import { reached } from '@yaks/workerd/hops'
import { vaulted, vaultOf } from './vault.ts'
import { MACHINE_LINK, machineOf } from './machine.ts'
import { drawn } from './theirs.ts'
import { type Who } from '@yaks/platform/caller'
import type { Directory } from './connection-reads.ts'
import { walkTo } from '@yaks/platform/platform-helpers'
import {
  BROKER,
  type CatalogEnv,
  catalogOf,
  instructionsOf,
  offersOf,
} from './connection-catalog.ts'
import { comp, type ConnectionReads, holding } from './connection-reads.ts'
import {
  type Settling,
  type SettlingEnv,
  waitsOn,
} from './connection-settling.ts'

export let strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : []

// The face of an integration, called by its name where it has no title. A
// card in a grid has no instructions.
export let faceOf = async (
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
  ...i?.key_request ? { approves: true } : {},
})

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

// Who wrote a row, by eid.
let writerOf = (b: Bundle) => stampOf(b.created)?.by ?? ''

// Who wrote the connections `owner` keeps and the links to them, as the person
// knows them, and whether each is an agent. Each writer comes back beside the
// row it wrote, so this travels with the reads of those rows.
let askersOf = async (read: Read, owner: string | Path) => {
  let at = typeof owner == 'string' ? line`=${owner}` : owner.path
  let fields = [
    'created.at',
    ...[
      'doc.title',
      'email.address',
      'phone.number',
      'acts_for.person',
      'space.slug',
      'operator.name',
    ].map((n) => `created.by.${n}`),
  ]
  let rows = (await Promise.all([
    read(line`.${CONNECTION}.owner${sub(at)}&?created&.fields=${fields}`),
    read(
      line`.edge.to.${CONNECTION}.owner${
        sub(at)
      }&.${USES}&?created&.fields=${fields}`,
    ),
  ])).flat()
  let by = new Set(rows.map(writerOf))
  return rows.filter((r) => by.has(r.entity.eid)).map((r) =>
    [r.entity.eid, {
      name: writerName(r),
      agent: !!(r.acts_for || r.space),
    }] as const
  )
}

// Who asked for what `b` says is wanted, and when.
let askedOf = (
  b: Bundle,
  askers: Map<string, { name: string; agent: boolean }>,
  why?: Why,
) => {
  let by = askers.get(writerOf(b))?.name
  let at = comp(b, 'created').at
  return by && at
    ? { asked: { by, at: String(at), ...why ? { why } : {} } }
    : {}
}

/** Who is asking for a space's connections, and about what. */
export type Asked = {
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
  dir?: Directory
  /** the walk to the space, `.space.slug=ada`, while its eid is still being
   * read (@yaks/connections `Path`) */
  by?: Built
}

export type McpRows = { servers: Bundle[]; permissions: Bundle[] }

let readOn = (dir: Directory): Read => (said) => {
  let q = said as Taken
  return typeof q == 'string' ? dir.read(q) : []
}

/** The settings page's connected bots on its request's directory. */
export let chatRows = (
  dir: Directory,
  owner: string | Path,
): ReturnType<typeof chatConnections> => chatConnections(readOn(dir), owner)

// The space's live apps, its connections and the links out of its apps, by its
// eid or the walk to it. A space's trash only grows, and reading it whole for
// each view of the page kept the directory busy past a second (bug 73244693):
// an app in it is read only where a link names it (`away`).
let ownedBy = (dir: Directory, owner: string | Path) =>
  Promise.all([
    dir.live(typeof owner == 'string' ? { eid: owner } : owner),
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

/** What a page is drawn with beside what it asks. */
export type Drawing = Asked & {
  /** asked by the caller, and awaited only once the rest is read */
  services?: Promise<Service[]>
  /** the page of the person's MCP servers, drawn from their rows read
   * with the rest */
  mcp?: (rows: McpRows) => Promise<McpPage>
  /** the approvals waiting on the person that act on a connection */
  requests?: () => Promise<Request[]>
  enable?: string[]
}

/** What the page's rows take from a host's environment. */
export type RowsEnv = SettlingEnv & CatalogEnv

/** What a host lends the page's rows. */
export type DrawsRows<E extends RowsEnv, D extends Directory = Directory> =
  & Pick<ConnectionReads<E>, 'ctxOf'>
  & Pick<Settling<E>, 'settled'>
  & {
    directory: (env: E) => D
    /** the outside services holding a grant from a person */
    services: (
      env: E,
      person: string,
      dir: D,
      readOnly: boolean,
    ) => Promise<Service[]>
    /** the approvals in a space waiting on a person that act on a connection,
     * on a host whose Operator asks for them */
    requests?: (
      env: E,
      dir: D,
      who: Who & { person: string },
      space: Space,
    ) => Promise<Request[]>
    /** the page of the MCP servers a person keeps in a space */
    mcpPage: (
      env: E,
      dir: Directory,
      who: Who,
      space: string,
      asked: {
        kept?: Bundle[]
        permissions?: Bundle[]
        open?: string
        grant?: string
        at?: string
      },
    ) => Promise<McpPage>
  }

/** How much of the page a row is read with. */
export type RowOptions = Pick<Asked, 'readOnly' | 'catalog'> & {
  /** read the approvals waiting on the person, which the Operator's store
   * holds: false for a first paint, whose page reads its row again once open */
  asking?: boolean
}

/** The page's rows, bound to one host. */
export type ConnectionRows<E extends RowsEnv, D extends Directory = Directory> =
  {
    /** Ask ahead for what a page is drawn from; the page asks again and is
     * answered from the first asking. */
    connectionsAsked: (
      env: E,
      space: Space | Promise<Space>,
      person: string,
      asked?: Asked,
    ) => Promise<unknown>
    connectionsOf: (
      env: E,
      space: Space | Promise<Space>,
      person: string,
      at?: Drawing,
    ) => Promise<Connections>
    connectionsRow: (
      env: E,
      dir: D,
      who: Who & { person: string },
      space: Space,
      ask: string,
      opts?: RowOptions,
    ) => Promise<Bundle>
  }

/** Bind the page's rows to a host. */
export let connectionRows = <
  E extends RowsEnv,
  D extends Directory = Directory,
>(
  { ctxOf, settled, directory, services, requests, mcpPage }: DrawsRows<E, D>,
): ConnectionRows<E, D> => {
  /** What a connections page is drawn from (`connectionsOf`), asked by the
   * space and the person all at once, so it travels as one trip
   * (directory-copy.ts `gathered`). A page asks it ahead of learning its space
   * (apps.ts `foresee`), and each line is answered again when the page draws
   * (hops.ts `recall`). */
  let connectionsAsked = async (
    env: E,
    space: Space | Promise<Space>,
    person: string,
    {
      own,
      add,
      dir = directory(env),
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
        optional(
          'recovery keys',
          async () =>
            read(
              recoveryLine(
                by ? line`${sub(by)}` : line`.entity.eid=${await eid}`,
              ),
            ),
        ),
        catalog ? askersOf(read, by ? { path: by, eid } : await eid) : [],
        catalog && own ? askersOf(read, person) : [],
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
  let connectionsOf = async (
    env: E,
    space: Space | Promise<Space>,
    person: string,
    at: Drawing = {},
  ): Promise<Connections> => {
    let { enable = [], dir = directory(env) } = at
    let unavailable = new Set<Section>()
    let optional = parts(unavailable)
    let requesting = at.requests &&
      optional('the approvals waiting for you', at.requests)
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
      recovering,
      askedHere,
      askedMine,
    ] = reached(
      'connections_read',
      await connectionsAsked(env, space, person, { ...at, dir, optional }),
    )
    // A service a built integration stands in for is added as that one.
    let wanted = at.add && standIn(built, at.add, BROKER) || byName
    let mcp = at.mcp && mcpRead &&
      optional('MCP servers', () => at.mcp!(mcpRead))
    let mine = own ? theirs : []
    let [apps, held, out] =
      !walked || walked.some((b) => b.entity.eid == here.eid)
        ? ahead
        : await ownedBy(dir, here.eid)
    let roster = apps.filter((app) => app.space == here.eid)
    let loansRead = optional(
      'borrowed connections',
      () =>
        borrowed(read, out).then((loans) =>
          reached('connections_loans', loans)
        ),
    )
    let recoveryRead = optional(
      'recovery keys',
      async () => {
        let row = recovering?.find((b) => b.entity.eid == here.eid)
        // A walk that missed the space is asked again by its eid. A read that
        // failed was already reported, and says nothing of the keys.
        return row
          ? recoveryOf(row, env.CLOCK?.now() ?? Date.now())
          : recovering && await recoveryAt(env, read, here.eid)
      },
    )
    // The live apps of this space, which a connection of its own may be given.
    let available = roster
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
              caught(error, {
                request: 'settle connections',
                space: here.slug,
              }),
          ),
        )
      } else if (await settlement) {
        return await connectionsOf(env, here, person, { ...at, by: undefined })
      }
    }
    // Who asked for each connection still waiting on somebody, and for each
    // app's use of one: said beside it, so its person knows what wants it.
    let linkedTo = new Set(
      all.filter((b) => b[USES]).map((l) => String(comp(l, 'edge').to)),
    )
    let askers = new Map([...askedHere, ...askedMine])
    // A connection its person began and never finished, which nothing asks
    // for, is offered in the catalog again rather than shown as waiting.
    let left = new Set(
      at.catalog === false
        ? []
        : all.filter((b) =>
          b[CONNECTION] && !holds(b) && !linkedTo.has(b.entity.eid) &&
          !b[PROVISIONAL] && !waitsOn(b) && !b.failed && !b.exception &&
          b.entity.eid != at.open && !whyOf(b) &&
          !askers.get(writerOf(b))?.agent
        ).map((b) => b.entity.eid),
    )
    let taken = new Set(
      all.filter((b) => b[CONNECTION] && !left.has(b.entity.eid))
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
      if (!i.broker && !returnable(i, ctxOf(env).redirect)) return false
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
      ).then((each) =>
        each.flat().sort((a, b) => a.name.localeCompare(b.name))
      ))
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
    let chosen = gmailMailboxOf(
      boxes.find((b) => gmailMailboxOf(b)?.space == here.eid),
    )
    // Each app's space and name: this space's live ones from its roster, and
    // from the directory one in its trash that a link or the mailbox names, or
    // one elsewhere borrowing from it or lending to it.
    let named = new Map(
      roster.map((app) => [app.eid, app.title || app.slug]),
    )
    let owners: Record<string, string> = Object.fromEntries(
      roster.map((app) => [app.eid, here.eid]),
    )
    // The address of each app of this space, which a trashed one left.
    let slugs = new Map(roster.map((app) => [app.eid, app.slug]))
    let away = [
      ...new Set(
        [
          ...[...links, ...loans.filter((b) => b[USES])]
            .map((l) => String(comp(l, 'edge').from)),
          ...chosen?.app ? [chosen.app] : [],
        ]
          .filter((app) => !named.has(app)),
      ),
    ]
    // A link out of the space's linked machine is no app's.
    let machines = new Set<string>()
    let box = machineOf(here)
    if (away.length || box) {
      let [apps, boxes] = await Promise.all([
        away.length ? read(line`.entity.eid=${away}&.app&?doc&?former`) : [],
        read(
          line`.entity.eid=${[...away, ...box ? [box] : []]}&.${MACHINE_LINK}`,
        ),
      ])
      for (let b of boxes) machines.add(b.entity.eid)
      for (let b of apps) {
        let slug = String(comp(b, 'app').slug ?? comp(b, 'former').slug ?? '')
        named.set(b.entity.eid, String(comp(b, 'doc').title || slug))
        owners[b.entity.eid] = String(comp(b, 'app').space)
        if (owners[b.entity.eid] == here.eid) slugs.set(b.entity.eid, slug)
      }
    }
    let linkable = box && machines.has(box)
      ? [{ app: box, title: 'Linked machine', machine: true as const }]
      : []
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
        slug: slugs.get(app) ?? '',
        binding: String(u.binding ?? ''),
        direct: u.direct == true,
        anyone: visitorsAllowed(visitorPolicy(i), u.anyone),
        each: u.each == true,
        why: whyOf(l),
        ...askedOf(l, askers),
        calls: spent(l, month),
        cap: capOf(l),
        lends: typeof u.lends == 'number' ? u.lends : null,
        borrower: u.lender == null
          ? null
          : names.get(owners[app]) ?? 'another space',
      }
    }
    let shown = await Promise.all(
      all.filter((b) => b[CONNECTION] && !left.has(b.entity.eid)).map(async (
        b,
      ): Promise<Shown> => {
        let c = comp(b, CONNECTION)
        let i = knownIn(all, String(c.integration))
        let instructions = await instructionsOf(env, i)
        let face = await faceOf(String(c.integration), i, instructions)
        let failed = !b[PROVISIONAL] && (b.failed || b.exception)
        let using = links.filter((l) => comp(l, 'edge').to == b.entity.eid)
        let to = using.filter((l) =>
          !machines.has(String(comp(l, 'edge').from))
        )
        let given = using.find((l) => comp(l, 'edge').from == box)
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
          ...b[LIMITED] ? { calls: strs(comp(b, LIMITED).calls) } : {},
          about: i && !i.built && i.owner == c.owner
            ? Object.fromEntries(ABOUT.map((k) => [k, i[k] ?? '']))
            : null,
          listed: !!i?.built ||
            listed.has(integrationEid(String(c.integration))),
          scopes: strs(c.scopes).length ? strs(c.scopes) : i?.scopes ?? [],
          access: accessOf(i, strs(c.scopes)),
          lacking: i && holds(b) ? lacking(i, strs(c.scopes)) : [],
          ...askedOf(b, askers, whyOf(b)),
          apps: to.map((link) => usingOf(link, i)),
          ...given
            ? { machine: { binding: String(comp(given, USES).binding ?? '') } }
            : {},
          binding: bindingOf(String(c.integration)),
          available: (c.owner == here.eid ? [...available, ...linkable] : [])
            .filter((app) =>
              !using.some((l) => comp(l, 'edge').from == app.app)
            ),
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
          mailbox: chosen?.connection == b.entity.eid
            ? {
              address: chosen.address,
              ready: mailboxReady(chosen, b),
              app: named.get(chosen.app) ?? '',
            }
            : null,
          mailable: c.owner == here.eid && c.integration == GMAIL &&
            holds(b) && !b[REFUSED] && !!c.account,
        }
      }),
    )
    let asking = await requesting ?? []
    for (let one of shown) {
      let mine = asking.filter((r) =>
        r.names == one.eid || r.names == one.integration
      )
      if (mine.length) one.requests = mine
    }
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
      let app = roster.find((a) => b.entity.eid == a.eid)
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
    let recovery = await recoveryRead
    let authorized = own ? await services : []
    if (!own) unavailable.delete('authorized services')
    return reached('connections_drawn', {
      ...unavailable.size ? { unavailable: [...unavailable].sort() } : {},
      ...updates.length ? { updates } : {},
      on: vaulted(env),
      ...recovery ? { recovery } : {},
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
  let connectionsRow = async (
    env: E,
    dir: D,
    who: Who & { person: string },
    space: Space,
    ask: string,
    { readOnly = false, catalog = true, asking = true }: RowOptions = {},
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
      services: services(env, person, dir, readOnly),
      ...asking && catalog && !readOnly && requests
        ? { requests: () => requests(env, dir, who, space) }
        : {},
      mcp: async ({ servers: kept, permissions }) =>
        await mcpPage(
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

  return { connectionsAsked, connectionsOf, connectionsRow }
}
