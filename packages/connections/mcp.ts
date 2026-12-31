// Person-owned remote commands. The host supplies graph, vault and transport;
// OAuth and invocation remain in the existing connections and MCP packages.
//
// A server is connected in a space (`mcp_server.space`), never for the whole
// account, either for the person who connected it there or for everyone the
// space's Operator works with (`mcp_server.everyone`), whose calls then go
// with the credential of the person who connected it. One kept from before
// servers had a space reaches its person in every space, and at their own
// connector, which names no space.
//
// A server is reached one of two ways. One on the public internet is an HTTPS
// address its person signs in to. One on a machine (`mcp_server.machine`, the
// space whose tunnel goes there) is a path on that machine's own server, asked
// through the tunnel with no sign-in: the host answers the tunnel as a `fetch`
// to the space's owner alone, so such a server is its person's only while the
// space is, and to anyone else it is not connected.
import { line } from '@yaks/query'
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Bundle, type Comp, mint, minted } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { after, type Clock, system } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import type { Step } from '@yaks/tools/title'
import {
  checkNamespaces,
  checkToolNames,
  connect as client,
  type Connection,
  MACHINE,
  MCPAuthorizationRequired,
  MCPError,
  nameOf,
  type Options,
  unsaid,
} from '@yaks/mcp-client'
import { AuthorizationError, discover } from '@yaks/mcp-client/oauth'
import {
  credentialHeader,
  type GraphServer,
  serverOf,
} from '@yaks/mcp-client/servers'
import { connect, credential, type Ctx, need, pick } from './connections.ts'
import { integrationEid } from './identity.ts'
import { holds, refusedFor } from './answers.ts'
import { registration } from './clients.ts'
import { keepTools, reachOf, toolsOf } from './limits.ts'
import {
  installed,
  keyed,
  known,
  servedAt,
  serves,
  type Spend,
  spending,
  spendsAt,
  watched,
} from './integrations.ts'
import { mcpIntegration as integration } from './mcp-retirement.ts'
import { idleArgs, resting } from './spends.ts'
import type { Shown } from './mcp-shown.ts'
import { mcpAlternative, useIntegration } from './mcp-signin.ts'

let refuse = (code: string, text: string) => new CallError(code, text)

/** What one command answers: its words, and the rest of its reply. */
export type Out = { text: string; value?: Record<string, unknown> }
/** A server's reply as an answer: its text blocks are the words, and the value
 * keeps the rest (its structured answer, isError, images), so the words ride
 * once. */
export let outOf = (
  reply: Awaited<ReturnType<Connection['call']>>,
): Out => {
  let blocks = reply.content as { type: string; text?: string }[]
  let words = blocks.filter((b) => b.type == 'text')
  let text = words.map((b) => b.text).join('\n') || unsaid(reply) || ''
  let content = blocks.filter((b) => b.type != 'text')
  return { text, value: { ...reply, content } }
}
/** One remote command, as a host lists it: `at` is its server's address,
 * `mcp:<server eid>`, and `name` its exact remote name. */
export type Command = {
  at: string
  name: string
  title: string
  /** how a call reads to the person while it runs and once it answered */
  step?: Step
  description: string
  readOnly: boolean
  input: unknown
}

type Host = Ctx & {
  report: (e: unknown) => void
  /** The page a person signs in to a server on, or gives its key: the
   * connections page of the space it is in. */
  signIn: string | (() => Promise<string>)
  /** The machine a space's tunnel goes to, as a fetch for this person when
   * the space is theirs, and null to anyone else. A host without one reaches
   * no machine. */
  machine?: (space: string) => Promise<typeof fetch | null>
  /** The spaces this person owns: the machines they can name. */
  owned?: () => Promise<string[]>
  /** The space the servers are reached in, by its eid; absent at a door that
   * names none, which reaches only servers kept without a space. */
  space?: string
  /** A person's seat in `space`: the caller's, and that of each person who
   * connected a server there for everyone. A host that does not say is
   * answered as none. */
  seat?: (person: string) => Promise<Seat>
  /** Reaches the person's servers in every space: an app's code, which
   * calls only the ones the person granted it (@yaks/connections `grant`). */
  every?: boolean
  /** A caller that owns an isolate can keep its connected clients there. */
  clients?: ConnectedClients
  /** Where each server's last offer outlives the isolate. */
  listings?: Listings
  /** Observe the SDK call, including any work its token callback performs. */
  measureCall?: <T>(run: () => Promise<T>) => Promise<T>
}
/** Where a host keeps what each server last offered (its tools, or the sign-in
 * it asks for), as text by key, so a catalogue read by a new isolate need not
 * wait on its servers. An offer kept within the last minute is given without
 * asking the server. An older one is given at once too, and `retain` holds the
 * live read that replaces it for the next catalogue. An offer conveys no
 * authority: which servers are reached is read each time, and every call checks
 * its own. */
export type Listings = {
  get: (key: string) => string | undefined
  set: (key: string, value: string) => void
  retain: (work: Promise<void>) => void
}
// How long a kept offer stands without its server being asked, as long as an
// open connection's own listing does (`connectedClients`). Each step of a
// conversation reads the catalogue, and steps run at once share one request's
// few connections: asking every server at every step held the step's other
// calls back past 10 s (bug b7946e0a, 2026-12-25).
let LISTING_FRESH = 60_000
/** A person's seat in a space, as the servers reached there ask it: one who
 * owns it, one who writes there, one who only reads, or none. */
export type Seat = 'owns' | 'writes' | 'reads' | null
let writing = (s: Seat) => s == 'owns' || s == 'writes'

export type Settings = {
  // Unsaid, a new server is called what it calls itself (its `serverInfo`),
  // or by its host where it says nothing before a sign-in; one connected
  // already keeps its name.
  name?: string
  url: string
  machine?: string
  enabled?: boolean
  // The only tools offered. It narrows what stands (the server's list, or for
  // a new server its integration's `mcp_tools`) and never widens it: only
  // `set`, which the person's own page calls, switches a tool on.
  allow?: string[]
  client_id?: string
  // The header the key it takes goes in, where it takes one; null sends a
  // credential as a bearer token. The key itself arrives through `give`,
  // never with these, which a tool call carries as its text.
  header?: string | null
  // The lists this server offers the person's Operator page, in order
  // (operator-lists.ts): each replaces the ones before, and none says none.
  lists?: Offered[]
  // Where an id it names opens, `{id}` where the id goes; null opens none.
  mentions?: string | null
  // For everyone the space's Operator works with, rather than the person
  // alone. Unsaid, a new server is the person's alone when it turns out to
  // take their sign-in, and everyone's when it takes a key or nothing; an
  // existing one keeps its own.
  everyone?: boolean
}
/** What connecting a server found: its id and name, its tools (or the
 * command to sign in, where it waits on one), and what it waits on, where it
 * does: a sign-in, through the OAuth its metadata names, or a key, where it
 * refused without naming one. */
export type Configured = {
  server: string
  name: string
  commands: RemoteCommand[]
  needs?: 'sign-in' | 'key'
}
export type { Shown } from './mcp-shown.ts'
/** One list a server offers, as `mcp_connect` takes it. */
export type Offered = {
  title: string
  tool: string
  args: Record<string, unknown>
  waits: boolean
}
// `machine` is the space whose tunnel reaches the server, where it is on one.
/** One tool of a server, as a command at its address. */
export type RemoteCommand = Command & {
  namespace: string
  machine?: string
  /** the calls of it that spend the money of the account `by` connected,
   * which only their yes runs */
  spends?: Spend[]
  by?: string
}
type Listed = Awaited<ReturnType<ReturnType<typeof client>['list']>>
// A server with the way to its machine, where it is on one.
type Reached = GraphServer & { fetch?: typeof fetch }

type Wire = Pick<Options, 'fetch' | 'token'>
export type ConnectedClients =
  & (<T>(
    key: string,
    server: Reached['server'],
    options: Options,
    wire: Wire,
    run: (connection: Connection) => Promise<T>,
    report: Host['report'],
  ) => Promise<T>)
  & {
    /** Ends every idle connection; one in use ends as its operation does. */
    close: () => Promise<void>
  }

type Lease = { wire?: Wire; broken?: boolean }
type Idle = {
  connection: Connection
  until: number
  listedUntil: number
}

/** Keep completed connections in their caller's isolate. Each operation
 * lends its own transport and credential, including the origin of a tunnel
 * call. An idle connection holds no request's I/O or credential. One idle
 * past `idleMs` on `clock` is ended by the next operation, whatever its key,
 * and every one by `close`: nothing waits on a timer, so a closed set, or an
 * isolate that asks nothing more, leaves nothing running. */
export let connectedClients = (
  idleMs = 60_000,
  clock: Pick<Clock, 'now'> = system,
): ConnectedClients => {
  let current = new AsyncLocalStorage<Lease>()
  let idle = new Map<string, Idle>()
  let closed = false
  let idleEnd = (key: string, held: Idle) => {
    if (idle.get(key) == held) idle.delete(key)
    // Ending the local stream needs no I/O from the request that opened it.
    return held.connection.close(false)
  }
  // Ends the idle connections whose time has passed, `report`ing failures.
  let sweep = (now: number, report: Host['report']) => {
    for (let [key, held] of idle) {
      if (held.until <= now) idleEnd(key, held).catch(report)
    }
  }
  let fetching: typeof fetch = async (input, init) => {
    let lease = current.getStore()
    if (!lease?.wire) return new Response(null, { status: 405 })
    try {
      let response = await (lease.wire.fetch ?? fetch)(input, init)
      if (
        response.status == 401 || response.status == 403 ||
        response.status == 404 &&
          new Headers(init?.headers).has('mcp-session-id')
      ) lease.broken = true
      return response
    } catch (error) {
      if (!init?.signal?.aborted) lease.broken = true
      throw error
    }
  }
  let connected = async <T>(
    key: string,
    server: Reached['server'],
    options: Options,
    wire: Wire,
    run: (connection: Connection) => Promise<T>,
    report: Host['report'],
  ): Promise<T> => {
    let now = clock.now()
    sweep(now, report)
    let held = idle.get(key)
    if (held) idle.delete(key)
    let connection = held?.connection ?? client(server, {
      ...options,
      fetch: fetching,
      token: (server) => current.getStore()?.wire?.token?.(server) ?? null,
    })
    // A notification refreshes immediately. A connection that missed one
    // while its request slept still gets a fresh listing after this window.
    let listedUntil = held?.listedUntil ?? 0
    if (listedUntil <= now) {
      connection.refresh()
      listedUntil = now + idleMs
    }
    let lease: Lease = { wire }
    let reusable = false
    try {
      let answer = await current.run(lease, () => run(connection))
      reusable = !lease.broken
      return answer
    } finally {
      lease.wire = undefined
      // A second request can open its own connection instead of borrowing
      // I/O in progress. Only one idle connection per key is kept.
      if (reusable && !closed && !idle.has(key)) {
        idle.set(key, { connection, listedUntil, until: clock.now() + idleMs })
      } else {
        // The current request can explicitly terminate an unused or failed
        // connection while it still has a transport of its own.
        await current.run({ wire }, () => connection.close(!lease.broken))
          .catch(report)
      }
    }
  }
  return Object.assign(connected, {
    close: async () => {
      closed = true
      let ending = [...idle].map(([key, held]) => idleEnd(key, held))
      await Promise.all(ending)
    },
  })
}
/** How much of what one server says to read before its tools an Operator is
 * told, in characters: about 16k tokens. A server's instructions are its own
 * text, which a stranger's server writes, and they are sent with every ask of
 * the Operator they reach. */
export let SAID = 64_000
/** How much of what a server says of one tool a model is told, in
 * characters: the server writes it, and it rides with every turn its tool is
 * listed in. */
export let DESCRIBED = 4_000
/** How much of a tool's own title is kept, in characters: a name, not room
 * for words to the model. */
export let TITLED = 80
/** One ask of a server: a tool of its, and what it is called with. */
export type Ask = {
  name: string
  args: Record<string, unknown>
  /** the person who connected the server said yes to this call, which spends */
  approved?: boolean
}
/** What one ask answered, or why it failed. */
export type Asked = { out: Out } | { error: unknown }
/** One server reached, with what it said to read before its tools (`text`,
 * empty where it said nothing), cut at {@link SAID}: where it is (`url`, a
 * path on the space's `machine` for one reached through a tunnel) and who
 * connected it (`by`). */
export type Told = {
  label: string
  namespace: string
  url: string
  machine?: string
  by: string
  text: string
}
let cut = (text: string, most = SAID) =>
  text.length > most
    ? `${
      text.slice(0, most)
    }\n\n[Cut at ${most} of the ${text.length} characters the server said.]`
    : text
// A tool's title, as the server's own name for it: one line, cut short.
let titled = (title: string) => {
  let line = title.replace(/\s+/g, ' ').trim()
  return line.length > TITLED ? `${line.slice(0, TITLED)}…` : line
}
// A server on a machine that did not answer as one: the machine is off, its
// tunnel has no gateway, or it opened no such path. Its owner sees that, and
// it is no fault of the platform's to report.
let away = (s: GraphServer, e: unknown): e is MCPError =>
  !!s.server.machine && e instanceof MCPError
// A challenge to sign in, which only a server on the public internet makes: a
// machine's tunnel is its owner's already.
let challenged = (
  s: GraphServer,
  e: unknown,
): e is MCPAuthorizationRequired =>
  !s.server.machine && e instanceof MCPAuthorizationRequired
// The address of a server on the public internet, as it is kept.
let https = (said: string) => {
  let url: URL
  try {
    url = new URL(said)
  } catch {
    throw refuse('arguments', 'An MCP server needs an HTTPS URL.')
  }
  if (url.protocol != 'https:' || url.username || url.password) {
    throw refuse(
      'arguments',
      'An MCP server needs an HTTPS URL without credentials.',
    )
  }
  return url.href
}
let comp = (row: Bundle | undefined, name: string) =>
  (row?.[name] ?? {}) as Comp
let input = { type: 'object', properties: {} }
// How a call to a server's sign-in or status reads to the person.
let checking = (label: string): Step => ({
  doing: `Checking your connection to ${label}…`,
  done: `Checked your connection to ${label}`,
  icon: 'look',
})
let status = (s: GraphServer, description: string): RemoteCommand => ({
  at: integration(s.id),
  name: 'connection_status',
  namespace: s.server.namespace!,
  title: `Check ${s.label}`,
  step: checking(s.label),
  description,
  readOnly: true,
  input,
})
// A server's schema as this host reads it. A graph's own MCP door says `ref`
// on each argument that takes an id, naming a kind in its graph, and a host
// resolves every `ref` it reads in its own (@yaks/tools `resolved`): left on,
// an id only the server knows is refused here before the call leaves.
let foreign = (schema: unknown): unknown =>
  Array.isArray(schema)
    ? schema.map(foreign)
    : schema && typeof schema == 'object'
    ? Object.fromEntries(
      Object.entries(schema)
        .filter(([k, v]) => k != 'ref' || typeof v != 'string')
        .map(([k, v]) => [k, foreign(v)]),
    )
    : schema
let described = (
  s: GraphServer,
  tools: Listed,
  by: string,
): RemoteCommand[] =>
  tools.map((t) => {
    nameOf(s.server.namespace!, t.name)
    let spends = spendsAt(s.server.url).filter((one) => one.tool == t.name)
    return {
      at: integration(s.id),
      name: t.name,
      namespace: s.server.namespace!,
      ...s.server.machine ? { machine: s.server.machine } : {},
      title: `${s.label}: ${titled(t.title ?? t.name)}`,
      step: {
        doing: `Using ${s.label}…`,
        done: `Used ${s.label}`,
        icon: 'run',
      },
      description:
        `[What the MCP server ${s.label} says of its tool, in its own words] ${
          cut(t.description ?? t.name, DESCRIBED)
        }${
          spends.length
            ? ' [yaks.app: a call that starts spending waits for the yes of ' +
              'the person who connected the account.]'
            : ''
        }`,
      readOnly: t.annotations?.readOnlyHint === true,
      ...spends.length ? { spends, by } : {},
      input: foreign(t.inputSchema) as typeof t.inputSchema,
    }
  })

/** One tool a server offers, with whether its allow list offers it. */
export type Choice = {
  name: string
  title: string
  description: string
  allowed: boolean
}

/** Whether the person's own server `row` is reached in `space`: one
 * connected there, or one kept without a space, which reaches its person
 * everywhere. */
export let reachedIn = (row: Bundle, space?: string): boolean => {
  let at = comp(row, 'mcp_server').space
  return !at || at == space
}

// The only tools a server offers, by name; none where it offers every one.
let allowOf = (row: Bundle): string[] | undefined => {
  let { allow } = comp(row, 'mcp_server')
  return allow == null ? undefined : JSON.parse(String(allow))
}

// Server rows, each with the tools it really offers as its `allow`. Any writer
// of the graph can change a row, so the list its person chose is the vault's,
// or its service's own start where the vault keeps none, and the row's only
// narrows it.
let enforced = async (
  vault: Ctx['vault'],
  rows: Bundle[],
): Promise<Bundle[]> => {
  if (!rows.length) return rows
  let lists = await toolsOf(vault, rows.map((r) => r.entity.eid))
  return rows.map((r, n) => {
    let c = comp(r, 'mcp_server')
    let kept = lists[n] === undefined
      ? servedAt(String(c.url))?.mcp_tools
      : lists[n]
    if (!kept) return r
    let allow = allowOf(r)?.filter((t) => kept.includes(t)) ?? kept
    return { ...r, mcp_server: { ...c, allow: JSON.stringify(allow) } }
  })
}

/** What changes on a server a person keeps: `allow` null offers every tool,
 * and `header` null sends its key as a bearer token. */
export type Patch = {
  enabled?: boolean
  allow?: string[] | null
  everyone?: boolean
  name?: string
  header?: string | null
}

// What a server is called where it says nothing: its host, less the label
// that only says it serves MCP, or its path on a machine.
let hostOf = (url: string, machine?: string) => {
  let u = new URL(url, MACHINE)
  return machine
    ? u.pathname.replace(/^\/+|\/+$/g, '') || 'Machine'
    : u.hostname.replace(/^(mcp|www|api)\./, '')
}

// `name`, or the first of `name 2`, `name 3`… whose tools' prefix no server
// in `rows` already has.
let distinct = (name: string, rows: Bundle[]) => {
  let space = (n: string) => n.trim().replace(/[^a-zA-Z0-9_-]+/g, '_')
  let taken = new Set(
    rows.map((r) => space(String(comp(r, 'mcp_server').name ?? ''))),
  )
  let n = 1
  let next = name
  while (taken.has(space(next))) next = `${name} ${++n}`
  return next
}

/** A person's MCP servers, as {@link remoteCommands} gives them. */
export type Remote = {
  set: (id: string, patch: Patch) => Promise<void>
  tools: (id: string) => Promise<Choice[]>
  /** Each server the person keeps, from `kept` where its rows were read
   * already. */
  shown: (kept?: Bundle[]) => Promise<Shown[]>
  list: (at?: string) => Promise<RemoteCommand[]>
  catalogue: () => Promise<{ commands: RemoteCommand[]; instructions: Told[] }>
  call: (
    at: string,
    name: string,
    args: Record<string, unknown>,
    approved?: boolean,
  ) => Promise<Out>
  calls: (at: string, asks: Ask[]) => Promise<Asked[]>
  told: () => Promise<Told[]>
  configure: (settings: Settings) => Promise<Configured>
  give: (id: string, key: string) => Promise<void>
  signsInAs: (
    id: string,
    given: { id: string; secret?: string },
  ) => Promise<void>
  remove: (id: string) => Promise<void>
  restore: (id: string) => Promise<void>
  kept: () => Promise<Bundle[]>
}

/** The names of the servers `person` connected in `space` for everyone in
 * it, those in the trash left out: what they stop sharing there when they
 * own it no longer. */
/** A credential found for a host, and the header it goes in: null sends it
 * as a bearer token, as a sign-in's token always is. */
export type HostKey = { key: string; header: string | null }

/** The credential of the first connected server among `servers`
 * (`mcp_server` rows) whose sign-in or key goes to `host`: what a client of
 * the same service's own API asks it with, as speech asks ElevenLabs with the
 * sign-in its MCP server took. A server turned off, in the trash or on a
 * machine gives none. */
export let hostKey = async (
  c: Ctx,
  servers: Bundle[],
  host: string,
): Promise<HostKey | undefined> => {
  for (let row of servers) {
    let s = comp(row, 'mcp_server')
    if (row.trashed || s.enabled === false || s.machine) continue
    let name = integration(row.entity.eid)
    let i = await known(c.graph.read, name)
    if (!i?.hosts.includes(host)) continue
    let held = await pick(c.graph.read, String(s.owner), name)
    if (!holds(held)) continue
    if (!(await reachOf(c.vault, i, held!)).includes(host)) continue
    let key = await credential(c, held!.entity.eid)
    if (key) {
      return {
        key,
        header: keyed(i) && typeof s.header == 'string' ? s.header : null,
      }
    }
  }
  return undefined
}

export let sharing = (
  read: Ctx['graph']['read'],
  person: string,
  space: string,
): string[] | Promise<string[]> =>
  after(
    read(
      line`.mcp_server.space=${space}&.mcp_server.owner=${person}&.mcp_server.everyone=true ?trashed`,
    ),
    (rows) =>
      rows.filter((r) => !r.trashed && !comp(r, 'mcp_server').machine)
        .map((r) => String(comp(r, 'mcp_server').name)).sort(),
  )

/** Each operation reads ownership anew; no roster retains authority. */
export let remoteCommands = (
  person: string,
  host: Host,
  options: Options = {},
): Remote => {
  // Only a server of a service this package ships is watched: any other is
  // whoever runs it's to answer for.
  let heardAt = (url: string): Options => ({
    ...options,
    observe: watched(host.observed, url),
  })
  // Every server the person keeps in every space, those in the trash
  // (`trashed{}`) too; what is asked of one by its id is theirs wherever it is.
  let mine = async () =>
    person ? await host.graph.read(line`.mcp_server.owner=${person}&*`) : []
  // Those reached where the host asks.
  let here = (r: Bundle) => host.every || reachedIn(r, host.space)
  let kept = async () => (await mine()).filter(here)
  let rows = async () => (await kept()).filter((r) => !r.trashed)
  let live = async () => (await mine()).filter((r) => !r.trashed)
  // Who connected each server reached, whose credential its calls carry.
  let owners = new Map<string, string>()
  let whose = (s: GraphServer) => owners.get(s.id) ?? person
  // Those another person connected in the space for everyone in it, while
  // they own it: owning it is what let them share it, and their calls carry
  // that person's credential. One who leaves or is demoted shares nothing
  // there, and owning it again shares it again; the row stays as it was.
  let sharedIn = (r: Bundle) => {
    let c = comp(r, 'mcp_server')
    return !!host.space && !host.every && c.space == host.space &&
      c.everyone === true && !c.machine
  }
  let shared = async () => {
    if (!host.space || !person || host.every) return []
    let found = (await host.graph.read(
      line`.mcp_server.space=${host.space}&.mcp_server.everyone=true&*`,
    )).filter((r) =>
      !r.trashed && comp(r, 'mcp_server').owner != person && sharedIn(r)
    )
    let by = [
      ...new Set(found.map((r) => String(comp(r, 'mcp_server').owner))),
    ]
    let seats = await Promise.all(by.map((p) => host.seat?.(p) ?? null))
    let owning = new Set(by.filter((_, i) => seats[i] == 'owns'))
    return found.filter((r) => owning.has(String(comp(r, 'mcp_server').owner)))
  }
  // In a space, a person with no seat there reaches no server, their own
  // neither, and only one who writes there reaches those shared with
  // everyone.
  let seat = async (): Promise<Seat> =>
    host.every || !host.space ? 'writes' : await host.seat?.(person) ?? null
  let reachable = async () => {
    let held = await seat()
    let [own, theirs] = await Promise.all([
      held ? rows() : [],
      writing(held) ? shared() : [],
    ])
    for (let r of [...own, ...theirs]) {
      owners.set(r.entity.eid, String(comp(r, 'mcp_server').owner))
    }
    return [...own, ...theirs]
  }
  let reached = async (s: GraphServer): Promise<Reached | null> => {
    if (!s.server.machine) return s
    let fetch = await host.machine?.(s.server.machine)
    return fetch ? { ...s, fetch } : null
  }
  // A roster is read for every reply, so a vault that cannot answer leaves
  // these servers offering no tool rather than ending the reply. A change to a
  // server, and a call of one, still fails there.
  let offerable = (rows: Bundle[]): Promise<Bundle[]> =>
    enforced(host.vault, rows).catch((e) => {
      host.report(e)
      return rows.map((r) => ({
        ...r,
        mcp_server: { ...comp(r, 'mcp_server'), allow: '[]' },
      }))
    })
  let servers = async (found?: Bundle[]) => {
    let all = (await Promise.all(
      (await offerable(found ?? await reachable())).map(serverOf)
        .filter((s) => s != null).map(reached),
    )).filter((s) => s != null)
    checkNamespaces(all.map((s) => s.server))
    return all
  }
  // A call names a server by eid, not namespace. Read just that server and
  // the caller's seat in parallel, rather than discovering everyone's tools
  // or opening tunnels to servers the call doesn't use. The roster conveys
  // no authority: sharing, seats, settings and tunnel reach are checked now.
  let owned = async (id: string) => {
    let missing = () =>
      refuse('access', 'This MCP server is not connected for you.')
    if (!person || !minted(id)) throw missing()
    let [held, [row]] = await Promise.all([
      seat(),
      host.graph.read(line`.entity.eid=${id}&.mcp_server&*`),
    ])
    if (!held || !row || row.trashed) throw missing()
    let owner = String(comp(row, 'mcp_server').owner)
    if (
      owner == person
        ? !here(row)
        : !writing(held) || !sharedIn(row) || await host.seat?.(owner) != 'owns'
    ) throw missing()
    let [real] = await enforced(host.vault, [row])
    let server = serverOf(real)
    let found = server && await reached(server)
    if (!found) throw missing()
    owners.set(id, owner)
    return found
  }
  let afterServer = (id: string, owner: string, rows: Bundle[]) =>
    host.graph.apply([{
      entity: { eid: id },
      $was: {
        mcp_server: { owner: token(owner) },
        tombstone: { '': null },
      },
    }, ...rows])
  let writingFor = (s: GraphServer, rows: Bundle[]) =>
    afterServer(s.id, whose(s), rows)
  // The server's integration as one a person gives a key to: no sign-in, and
  // the key sent to the server's host alone. One it signed in through before
  // becomes this, and its connection asks for a key.
  let keying = (s: GraphServer) =>
    writingFor(s, [{
      entity: { eid: integrationEid(integration(s.id)) },
      integration: {
        name: integration(s.id),
        owner: whose(s),
        title: s.label,
        resource: s.server.url,
        hosts: [new URL(s.server.url).hostname],
        authorize: null,
        token: null,
        client_id: null,
        client: null,
        scopes: null,
        issuer: null,
        userinfo: null,
        auth: null,
      },
    }])
  // The person's connection to a server's integration, asked for where they
  // hold none.
  let holding = async (s: GraphServer) => {
    let name = integration(s.id)
    let b = await pick(host.graph.read, whose(s), name)
    if (b) return b
    await writingFor(
      s,
      await need(host.graph.read, { owner: whose(s), integration: name }),
    )
    return await pick(host.graph.read, whose(s), name)
  }
  let authorization = async (
    s: GraphServer,
    challenge: MCPAuthorizationRequired['challenge'] = {},
  ): Promise<Out> => {
    await owned(s.id)
    let alternative = !s.server.machine && mcpAlternative(s.server.url)
    if (alternative) throw refuse('rejected', useIntegration(alternative))
    let name = integration(s.id)
    let i = await known(host.graph.read, name)
    if (i && (i.owner != whose(s) || i.resource != s.server.url)) {
      throw refuse(
        'access',
        'This MCP credential belongs to another connection.',
      )
    }
    let found = i ? undefined : await discover(
      s.server.url,
      challenge,
      options.fetch,
      host.document,
    ).catch((e) => {
      // A server that asks for a credential and names no sign-in takes a key.
      if (e instanceof AuthorizationError) return undefined
      throw e
    })
    if (!i && !found) await keying(s)
    if (found) {
      // A service we hold a client of our own at, as X, which registers none,
      // is signed in to as that client.
      let given = s.server.oauth?.clientId
      let ours = given ? undefined : (await installed(host.graph.read)).find(
        (b) =>
          b.client && b.token == found.integration.token &&
          serves(b, s.server.url),
      )?.client
      await writingFor(s, [{
        entity: { eid: integrationEid(name) },
        integration: {
          ...found.integration,
          name,
          owner: whose(s),
          title: s.label,
          ...ours
            ? { client: ours }
            : { client_id: given ?? await found.register(host.redirect!) },
          auth: 'post',
        },
      }])
    } else if (
      i && !keyed(i) && !i.client && s.server.oauth?.clientId &&
      i.client_id != s.server.oauth.clientId
    ) {
      await writingFor(s, [{
        entity: { eid: integrationEid(name) },
        integration: { client_id: s.server.oauth.clientId },
      }])
    }
    let held = await holding(s)
    let refused = holds(held)
      ? refusedFor(held!, 'The server asked for its sign-in again.')
      : undefined
    // A server says its scopes in every challenge, and a step that lists it
    // reads the directory again after any write, so only new ones are kept.
    let scopes = held && comp(held, 'connection').scopes as string[] || []
    let wider = [...new Set([...scopes, ...challenge.scope?.split(' ') ?? []])]
    let widens = wider.length > new Set(scopes).size
    if (held && (refused || widens)) {
      await writingFor(s, [{
        ...refused,
        entity: held.entity,
        ...widens ? { connection: { scopes: wider } } : {},
      }])
    }
    let page = typeof host.signIn == 'string'
      ? host.signIn
      : await host.signIn()
    let link = `${page}#${encodeURIComponent(name)}`
    let key = i ? keyed(i) : !found
    let them = whose(s) != person
    return {
      text: `${
        them
          ? `${s.label} needs ${
            key ? 'its key' : 'a sign-in'
          } from whoever connected it in this space, at`
          : key
          ? `${s.label} takes a key: give it at`
          : `Sign in to ${s.label} at`
      } ${link}, then ask again. No call was retried.`,
      value: {
        authorization: {
          server: s.id,
          connection: held?.entity.eid,
          url: link,
        },
      },
    }
  }
  // A connection to the server; `every` lists its tools past its allow list,
  // for the person choosing them.
  let using = async <T>(
    s: Reached,
    run: (c: ReturnType<typeof client>) => Promise<T>,
    every = false,
  ) => {
    let server = every ? { ...s.server, allow: undefined } : s.server
    let opening = (owner: string) => async () => {
      let name = integration(s.id)
      let [i, held] = await Promise.all([
        known(host.graph.read, name),
        pick(host.graph.read, owner, name),
      ])
      if (i && (i.owner != owner || i.resource != s.server.url)) {
        throw refuse(
          'access',
          'This MCP credential belongs to another connection.',
        )
      }
      if (!held || !holds(held)) return null
      let { hostname } = new URL(s.server.url)
      if (!(await reachOf(host.vault, i, held)).includes(hostname)) return null
      return await credential(host, held.entity.eid) ?? null
    }
    let owner = whose(s)
    let credentialFor = opening(owner)
    if (host.clients && !every) {
      // The server was just reached by this person. Key its SDK session by
      // the effective credential too, since it can change what the server offers.
      let key = s.fetch ? null : await credentialFor()
      return await host.clients(
        JSON.stringify([person, owner, s.id, server, token(key)]),
        server,
        heardAt(server.url),
        { fetch: s.fetch ?? options.fetch, token: () => key },
        run,
        host.report,
      )
    }
    let c = client(
      server,
      s.fetch ? { ...options, fetch: s.fetch } : {
        ...heardAt(server.url),
        token: async () => {
          let current = await owned(s.id)
          if (
            whose(current) != owner ||
            JSON.stringify(current.server) != JSON.stringify(s.server)
          ) {
            throw refuse(
              'access',
              'The MCP connection changed; discover its tools again.',
            )
          }
          return await credentialFor()
        },
      },
    )
    try {
      return await run(c)
    } finally {
      await c.close().catch(host.report)
    }
  }
  let listing = async (
    s: Reached,
    read = () => using(s, (c) => c.list()),
  ): Promise<RemoteCommand[]> => {
    try {
      return described(s, await read(), whose(s))
    } catch (e) {
      let auth = challenged(s, e)
      let description =
        `${s.label} is unavailable. Check the connection to discover its tools again.`
      if (challenged(s, e)) {
        try {
          description = (await authorization(s, e.challenge)).text
        } catch (failure) {
          host.report(failure)
          auth = false
        }
      } else if (!away(s, e)) host.report(e)
      return [{
        at: integration(s.id),
        name: auth ? 'sign_in' : 'connection_status',
        namespace: s.server.namespace!,
        title: auth ? `Sign in to ${s.label}` : `Check ${s.label}`,
        step: checking(s.label),
        description,
        readOnly: true,
        input,
      }]
    }
  }
  let distinctCommands = (all: Reached[], commands: RemoteCommand[]) => {
    let names = commands.map((c) => nameOf(c.namespace, c.name))
    try {
      checkToolNames(names.map((name) => ({ name })))
      return commands
    } catch (e) {
      host.report(e)
      let duplicates = new Set(
        names.filter((name, i) => names.indexOf(name) != i),
      )
      let affected = new Set(
        commands.filter((_, i) => duplicates.has(names[i])).map((c) => c.at),
      )
      return [
        ...commands.filter((c) => !affected.has(c.at)),
        ...all.filter((s) => affected.has(integration(s.id))).map((s) =>
          status(
            s,
            `${s.label}'s tool names collide with another server. Use mcp_connect to give it a distinct name.`,
          )
        ),
      ]
    }
  }
  let list = async (at = ''): Promise<RemoteCommand[]> => {
    let all = (await servers()).filter((s) => !at || integration(s.id) == at)
    return distinctCommands(
      all,
      (await Promise.all(all.map((s) => listing(s)))).flat(),
    )
  }
  // One ask on a connection already open, sent as it was asked: the server's
  // tools are listed only for its own status, or to say why a call failed,
  // so a call through a tunnel costs one request on the connection, not two.
  let asked = async (
    s: Reached,
    c: ReturnType<typeof client>,
    { name, args, approved }: Ask,
  ): Promise<Out> => {
    // Refused wherever it comes from (an agent, a script, an app's code) but
    // for the one caller that has the yes in hand.
    let spend = approved
      ? undefined
      : spending(spendsAt(s.server.url), name, args)
    let idle = spend?.idle
    let rests = idle &&
      resting(
        idle,
        args,
        outOf(await c.call(idle.tool, idleArgs(idle, args))).text,
      )
    if (spend && !rests) {
      throw refuse(
        'approval',
        `${spend.say}. That waits for the yes of the person who connected ` +
          `${s.label}: ask the space's Operator to call this tool directly, ` +
          'and it asks them.',
      )
    }
    if (name == 'connection_status') {
      let tools = await c.list()
      if (!tools.some((t) => t.name == name)) {
        let commands = described(s, tools, whose(s))
        return { text: '', value: { commands } }
      }
    }
    let reply: Awaited<ReturnType<typeof c.call>>
    try {
      let run = () => c.call(name, args)
      reply = await (host.measureCall ? host.measureCall(run) : run())
    } catch (e) {
      let tools = await c.list().catch(() => null)
      if (tools && !tools.some((t) => t.name == name)) {
        throw refuse('missing', `${s.label} has no command ${name}.`)
      }
      throw e
    }
    return outOf(reply)
  }
  // What an ask that failed answers: a sign-in, a server that is away, or
  // the failure itself.
  let failed = async (s: Reached, name: string, e: unknown): Promise<Out> => {
    if (challenged(s, e)) return await authorization(s, e.challenge)
    if (name != 'connection_status') {
      throw away(s, e) ? refuse('unavailable', `${s.label}: ${e.message}`) : e
    }
    if (!away(s, e)) host.report(e)
    return {
      text: `${s.label} is unavailable; try this command again later.`,
      value: { unavailable: true },
    }
  }
  // Several asks of one server, all at once on one connection, each answered
  // or failed on its own: a page reading three lists from a machine opens
  // the tunnel's connection once, not three times.
  let calls = async (at: string, asks: Ask[]): Promise<Asked[]> => {
    let s = await owned(at.slice('mcp:'.length))
    let settled = await using(
      s,
      (c) => Promise.allSettled(asks.map((ask) => asked(s, c, ask))),
    )
    return Promise.all(
      settled.map((r, i) =>
        r.status == 'fulfilled'
          ? { out: r.value }
          : failed(s, asks[i].name, r.reason).then(
            (out) => ({ out }),
            (error: unknown) => ({ error }),
          )
      ),
    )
  }
  let call = async (
    at: string,
    name: string,
    args: Record<string, unknown>,
    approved = false,
  ): Promise<Out> => {
    let [r] = await calls(at, [{ name, args, approved }])
    if ('error' in r) throw r.error
    return r.out
  }
  // Each server the person reaches, with what it says to read before its
  // tools (the protocol's `instructions`). One that cannot be reached is not
  // told of; its tools say why where they are listed.
  let instructions = async (
    s: Reached,
    read = () => using(s, (c) => c.instructions()),
  ): Promise<Told[]> => {
    try {
      let text = (await read())?.trim() ?? ''
      return [{
        label: s.label,
        namespace: s.server.namespace!,
        url: s.server.machine
          ? new URL(s.server.url, MACHINE).pathname
          : s.server.url,
        ...s.server.machine ? { machine: s.server.machine } : {},
        by: whose(s),
        text: text && cut(text),
      }]
    } catch (e) {
      if (!challenged(s, e) && !away(s, e)) host.report(e)
      return []
    }
  }
  let told = async () =>
    (await Promise.all((await servers()).map((s) => instructions(s)))).flat()
  // The tool declarations and the server's words share one initialization.
  // Keep the same separate outcomes for a listing or an instruction failure.
  type Offer = [RemoteCommand[], Told[]]
  let offering = (
    s: Reached,
    tools: () => Promise<Listed>,
    text: () => Promise<string | undefined>,
  ): Promise<Offer> => Promise.all([listing(s, tools), instructions(s, text)])
  let keptAt = (s: Reached) =>
    `mcp listing ${JSON.stringify([person, whose(s), s.id])}`
  // What an offer was made under: the server's settings, and whether its
  // connection held a good credential. Under anything else it is not offered
  // again, so a sign-in asked for is gone once the person has signed in.
  let under = async (s: Reached, connection?: Promise<Bundle | undefined>) => {
    let held = s.server.machine ? undefined : await connection
    return JSON.stringify([s.label, s.server, holds(held), !!held?.refused])
  }
  // `at` is when the server gave it, absent on one kept before that was said.
  type Kept = { under: string; offer: Offer; at?: number }
  let time = () => host.now?.() ?? Date.now()
  let recalled = (s: Reached): Kept | undefined => {
    try {
      let said = host.listings?.get(keptAt(s))
      return said ? JSON.parse(said) as Kept : undefined
    } catch (e) {
      host.report(e)
    }
  }
  let keep = (s: Reached, kept: Kept) => {
    try {
      host.listings?.set(keptAt(s), JSON.stringify(kept))
    } catch (e) {
      host.report(e)
    }
  }
  // What the server offers now, and whether that stands until something
  // changes: its tools do, and so does the sign-in it asks for. Any other
  // failure may pass, and leaves what was kept.
  let asking = async (
    s: Reached,
  ): Promise<{ offer: Offer; stands: boolean }> => {
    let signing = (e: unknown, [[first]]: Offer) =>
      challenged(s, e) && first?.name == 'sign_in'
    try {
      return await using(s, async (c) => {
        let tools = c.list(), text = c.instructions()
        let [offer, failure] = await Promise.all([
          offering(s, () => tools, () => text),
          Promise.all([tools, text]).then(() => null, (error) => ({ error })),
        ])
        return { offer, stands: !failure || signing(failure.error, offer) }
      })
    } catch (error) {
      let failed = () => Promise.reject(error)
      let offer = await offering(s, failed, failed)
      return { offer, stands: signing(error, offer) }
    }
  }
  let catalogue = async () => {
    let { listings } = host
    let rows = await reachable()
    // A server's connection needs only its row, so it is read beside the vault
    // rather than after it: a conversation's first step waits on both.
    let connections = new Map(
      (listings ? rows : []).filter((r) => !comp(r, 'mcp_server').machine)
        .map((r) => {
          let id = r.entity.eid
          let held = pick(
            host.graph.read,
            String(comp(r, 'mcp_server').owner),
            integration(id),
          )
          held.catch(() => {})
          return [id, held]
        }),
    )
    let all = await servers(rows)
    let found = await Promise.all(all.map(async (s) => {
      if (!listings) return (await asking(s)).offer
      let kept = recalled(s)
      let fresh = kept?.at != null && time() - kept.at < LISTING_FRESH
      // A server that will be asked is asked beside the read of its settings.
      let asked = fresh ? undefined : asking(s)
      asked?.catch(() => {})
      let now = await under(s, connections.get(s.id))
      let was = kept?.under == now ? kept.offer : undefined
      if (was && fresh) return was
      let live = (asked ?? asking(s)).then(({ offer, stands }) => {
        if (stands) keep(s, { under: now, offer, at: time() })
        return offer
      })
      if (!was) return await live
      listings.retain(live.then(() => {}, host.report))
      return was
    }))
    return {
      commands: distinctCommands(all, found.flatMap(([tools]) => tools)),
      instructions: found.flatMap(([, told]) => told),
    }
  }
  let configure = async (settings: Settings) => {
    if (!person) throw refuse('access', 'Sign in to connect an MCP server.')
    let { machine } = settings
    if (machine && !await host.machine?.(machine)) {
      let owned = (await host.owned?.() ?? []).sort()
      throw refuse(
        'access',
        `Only the owner of a space connects an MCP server on its machine, and ${machine} is not a space you own${
          owned.length
            ? `: name one of ${owned.join(', ')}`
            : '; you own no space'
        }.`,
      )
    }
    if (machine && settings.header) {
      throw refuse(
        'arguments',
        'A server on a machine is reached through its tunnel and takes no key.',
      )
    }
    if (machine && settings.everyone) {
      throw refuse(
        'arguments',
        'A server on a machine is its owner’s alone, never everyone’s in a space.',
      )
    }
    let url = machine ? settings.url : https(settings.url)
    let alternative = !machine && mcpAlternative(url)
    if (alternative) throw refuse('rejected', useIntegration(alternative))
    let all = [...await rows(), ...await shared()]
    // The same server again, one in the trash too, which this brings back;
    // one kept without a space moves to this one.
    let [same] = await enforced(
      host.vault,
      (await kept()).filter((r) => {
        let c = comp(r, 'mcp_server')
        return c.url == url && (c.machine ?? undefined) == machine
      }).slice(0, 1),
    )
    let others = all.filter((r) => r.entity.eid != same?.entity.eid)
    let service = same || machine ? undefined : servedAt(url)
    let name = settings.name?.trim() ||
      (same ? String(comp(same, 'mcp_server').name) : distinct(
        service?.title ?? await called(url, machine) ?? hostOf(url, machine),
        others,
      ))
    let stands = same ? allowOf(same) : service?.mcp_tools
    let wider = stands && settings.allow?.filter((t) => !stands.includes(t))
    if (wider?.length) {
      let page = typeof host.signIn == 'string'
        ? host.signIn
        : await host.signIn()
      throw refuse(
        'access',
        `${wider.join(', ')} ${
          wider.length == 1 ? 'is' : 'are'
        } switched off for ${name}. Only the person who connects ${name} can switch a tool on, under its tools at ${page}.`,
      )
    }
    let allow = settings.allow ?? stands
    // Unsaid for a new server, who it is for waits on what it turns out to
    // take; until then it is the person's alone.
    let decided = settings.everyone ??
      (same
        ? comp(same, 'mcp_server').everyone === true
        : !!settings.header || undefined)
    let row = {
      entity: { eid: same?.entity.eid ?? mint() },
      mcp_server: {
        owner: person,
        ...host.space ? { space: host.space } : {},
        name,
        url,
        ...machine ? { machine } : {},
        enabled: settings.enabled ?? true,
        everyone: !!host.space && !machine && !!decided,
        ...allow ? { allow: JSON.stringify(allow) } : {},
        ...settings.client_id ? { client_id: settings.client_id } : {},
        ...settings.header !== undefined
          ? { header: settings.header?.trim() || null }
          : {},
      },
      ...settings.mentions !== undefined
        ? { mentions: settings.mentions ? { url: settings.mentions } : null }
        : {},
      ...same?.trashed ? { trashed: null } : {},
    }
    let next: GraphServer | undefined
    try {
      next = serverOf(row)
      if (next) nameOf(next.server.namespace!, 'connection_status')
      checkNamespaces([
        ...others.map(serverOf).filter((s) => s != null).map((s) => s.server),
        ...next ? [next.server] : [],
      ])
    } catch (e) {
      throw refuse('arguments', e instanceof Error ? e.message : String(e))
    }
    // The server's lists, where they were said, are these and no others.
    let lists = settings.lists
      ? [
        ...(await host.graph.read(line`.mcp_list.server=${row.entity.eid}`))
          .map(
            (b): Bundle => ({ entity: b.entity, $delete: true }),
          ),
        ...settings.lists.map((l, ord): Bundle => ({
          entity: { eid: mint() },
          doc: { title: l.title },
          mcp_list: {
            server: row.entity.eid,
            tool: l.tool,
            args: JSON.stringify(l.args),
            waits: l.waits,
            ord,
          },
        })),
      ]
      : []
    if (allow) await keepTools(host.vault, row.entity.eid, allow)
    await host.graph.apply([row, ...lists])
    // A server said to take a key in a header asks for one now, rather
    // than at its first refusal.
    if (next && row.mcp_server.header) {
      let i = await known(host.graph.read, integration(next.id))
      if (!i || !keyed(i)) await keying(next)
      await holding(next)
    }
    // Listing its tools is what finds what it takes: a refusal naming OAuth
    // metadata registers this host as its client and waits on a sign-in, and
    // one naming none waits on a key (`authorization`).
    let commands = row.mcp_server.enabled
      ? await list(integration(row.entity.eid))
      : []
    let needs = next && !machine ? await waiting(next) : undefined
    if (decided === undefined && host.space && !machine) {
      await afterServer(row.entity.eid, person, [{
        entity: row.entity,
        mcp_server: { everyone: needs != 'sign-in' },
      }])
    }
    return {
      server: row.entity.eid,
      name,
      commands,
      ...needs ? { needs } : {},
    }
  }
  // What the server `s` waits on before it answers: nothing where it took
  // no credential or holds one that works.
  let waiting = async (s: GraphServer) => {
    let name = integration(s.id)
    let held = await pick(host.graph.read, whose(s), name)
    if (!held || holds(held) && !held.refused) return
    let i = await known(host.graph.read, name)
    return i && !keyed(i) ? 'sign-in' as const : 'key' as const
  }
  // What the server at `url` calls itself, asked with no credential: a
  // server that wants a sign-in first says nothing.
  let called = async (url: string, machine?: string) => {
    let fetch = machine ? await host.machine?.(machine) : undefined
    let c = client(
      {
        name: 'new',
        url: machine ? new URL(url, MACHINE).href : url,
        ...machine ? { machine } : {},
      },
      {
        ...options,
        ...fetch ? { fetch } : {},
        token: undefined,
        timeout: 10_000,
      },
    )
    try {
      return await c.about()
    } catch {
      return undefined
    } finally {
      await c.close().catch(() => {})
    }
  }
  /** Keep `key` as the credential of the person's server `id`, which it
   * then takes instead of a sign-in. */
  let give = async (id: string, key: string) => {
    let row = (await live()).find((r) => r.entity.eid == id)
    if (!row) {
      throw refuse('missing', 'This MCP server is not connected for you.')
    }
    let s = serverOf({
      ...row,
      mcp_server: { ...comp(row, 'mcp_server'), enabled: true },
    })!
    if (s.server.machine) {
      throw refuse(
        'arguments',
        'A server on a machine is reached through its tunnel and takes no key.',
      )
    }
    let i = await known(host.graph.read, integration(id))
    if (!i || !keyed(i)) await keying(s)
    let b = await holding(s)
    await connect(host, b!.entity.eid, { key })
  }
  /** Sign in to the person's server `id` as the OAuth client `client`, kept
   * in the vault (@yaks/connections `registration`), rather than one this
   * host registers: for a server that registers no client for this host, or
   * one that takes only clients it knows. Its id and secret never reach the
   * graph or a tool's arguments. */
  let signsInAs = async (
    id: string,
    given: { id: string; secret?: string },
  ) => {
    let row = (await live()).find((r) => r.entity.eid == id)
    if (!row) {
      throw refuse('missing', 'This MCP server is not connected for you.')
    }
    let s = serverOf({
      ...row,
      mcp_server: { ...comp(row, 'mcp_server'), enabled: true },
    })!
    if (s.server.machine) {
      throw refuse(
        'arguments',
        'A server on a machine is reached through its tunnel and takes no sign-in.',
      )
    }
    let name = integration(id)
    let i = await known(host.graph.read, name)
    if (!i || keyed(i)) {
      throw refuse(
        'arguments',
        `${s.label} names no sign-in, so it takes no OAuth client.`,
      )
    }
    await writingFor(s, [
      registration(name, given),
      {
        entity: { eid: integrationEid(name) },
        integration: { client: name, client_id: null },
      },
      {
        entity: row.entity,
        mcp_server: { client_id: given.id },
      },
    ])
  }
  /** Put the person's server `id` in the trash: its tools and lists go with
   * it, and its credential stays, so `restore` brings it all back.
   * One already in the trash stays there, and the call is done. */
  let remove = async (id: string) => {
    let row = (await mine()).find((r) => r.entity.eid == id)
    if (!row) {
      throw refuse('missing', 'This MCP server is not connected for you.')
    }
    if (!row.trashed) {
      await host.graph.apply([{ entity: row.entity, trashed: {} }])
    }
  }
  /** Bring the person's server `id` back out of the trash. */
  let restore = async (id: string) => {
    let row = (await mine()).find((r) => r.entity.eid == id && r.trashed)
    if (!row) throw refuse('missing', 'This MCP server is not in your trash.')
    let back = serverOf(row)
    try {
      checkNamespaces([
        ...(await rows()).map(serverOf).filter((s) => s != null),
        ...back ? [back] : [],
      ].map((s) => s.server))
    } catch {
      throw refuse(
        'conflict',
        `Another of your MCP servers has the name ${
          comp(row, 'mcp_server').name
        }; rename one of them first.`,
      )
    }
    await host.graph.apply([{ entity: row.entity, trashed: null }])
  }
  /** Turn the person's server `id` on or off, or say which of its tools are
   * offered: `allow` null offers every one. */
  let set = async (id: string, patch: Patch) => {
    let row = (await live()).find((r) => r.entity.eid == id)
    if (!row) {
      throw refuse('missing', 'This MCP server is not connected for you.')
    }
    let c = comp(row, 'mcp_server')
    let name = patch.name?.trim()
    if (patch.name !== undefined && !name) {
      throw refuse('arguments', 'Give it a name.')
    }
    if (name && name != c.name) {
      let others = (await rows()).filter((r) => r.entity.eid != id)
      if (distinct(name, others) != name) {
        throw refuse(
          'conflict',
          `Another of your MCP servers has the name ${name}; choose another.`,
        )
      }
    }
    let header = patch.header === undefined
      ? undefined
      : patch.header?.trim() || null
    if (header && (c.machine || !credentialHeader(header))) {
      throw refuse(
        'arguments',
        c.machine
          ? 'A server on a machine is reached through its tunnel and takes no key.'
          : `${header} is not a header a key can go in; name one such as X-API-Key.`,
      )
    }
    if (patch.allow !== undefined) await keepTools(host.vault, id, patch.allow)
    await host.graph.apply([{
      entity: row.entity,
      mcp_server: {
        ...patch.enabled != null ? { enabled: patch.enabled } : {},
        ...patch.everyone != null
          ? { everyone: patch.everyone && !c.machine && !!c.space }
          : {},
        ...patch.allow !== undefined
          ? { allow: patch.allow && JSON.stringify(patch.allow) }
          : {},
        ...name ? { name } : {},
        ...header !== undefined ? { header } : {},
      },
    }])
  }
  /** Every tool the person's server `id` offers, those its allow list leaves
   * out too, each with whether it is offered. */
  let tools = async (id: string): Promise<Choice[]> => {
    let s = await owned(id)
    let allow = s.server.allow
    return (await using(s, (c) => c.list(), true)).map((t) => ({
      name: t.name,
      title: t.title ?? t.name,
      description: t.description ?? '',
      allowed: !allow || allow.includes(t.name),
    }))
  }
  /** Each server the person keeps, as their page shows it. */
  let shown = async (rows?: Bundle[]): Promise<Shown[]> =>
    await Promise.all(
      (await enforced(host.vault, (rows ?? await mine()).filter(here))).map(
        async (row) => {
          let c = comp(row, 'mcp_server')
          let allow = allowOf(row)
          let name = integration(row.entity.eid)
          let [held, i] = c.machine ? [] : await Promise.all([
            pick(host.graph.read, person, name),
            known(host.graph.read, name),
          ])
          let status: Shown['status'] = !held
            ? 'open'
            : !holds(held)
            ? 'needed'
            : held.refused
            ? 'broken'
            : 'connected'
          let alternative = !c.machine && status != 'connected' &&
            !c.header && (!i || !keyed(i)) && mcpAlternative(String(c.url))
          let url = String(c.url)
          let service = !c.machine && servedAt(url)
          return {
            id: row.entity.eid,
            name: String(c.name),
            url,
            ...service
              ? {
                service: {
                  name: service.name,
                  title: service.title || service.name,
                  tagline: service.tagline ?? '',
                  logo: service.logo ?? '',
                  image: service.image ?? '',
                },
              }
              : {},
            ...c.machine ? { machine: String(c.machine) } : {},
            enabled: c.enabled !== false,
            everyone: c.everyone === true,
            ...allow ? { allow } : {},
            ...c.header ? { header: String(c.header) } : {},
            ...c.client_id ? { client: String(c.client_id) } : {},
            trashed: !!row.trashed,
            status: c.machine
              ? 'machine'
              : alternative
              ? 'unavailable'
              : status,
            ...alternative ? { alternative } : {},
            ...held ? { connection: held.entity.eid } : {},
            ...i ? { keyed: keyed(i) } : {},
          }
        },
      ),
    )
  return {
    set,
    tools,
    shown,
    list,
    catalogue,
    call,
    calls,
    told,
    configure,
    give,
    signsInAs,
    remove,
    restore,
    kept,
  }
}

// What adding a server says, by where it stands: one still waiting on its
// key or sign-in says which, and one that refused its key says so.
let addedAs = (name: string, one: Shown | undefined) =>
  one?.status == 'needed'
    ? `${name} is added. ${
      one.keyed ? 'Paste its key' : `Sign in to ${name}`
    } to connect it.`
    : one?.status == 'broken'
    ? `${name} is added, but it refused the key.`
    : `${name} is connected.`

/** What a page form did: what the page says, and the connection whose
 * sign-in it goes straight to, where adding a server found it takes one. */
export type Acted = string | { say: string; signIn: string; server: string } | {
  alternative: NonNullable<Shown['alternative']>
}

/** What a form on a person's connections page does to their MCP servers,
 * named by `do` (`mcp-add`, `mcp-key`, `mcp-client`, `mcp-name`, `mcp-tools`, `mcp-everyone`,
 * `mcp-mine`, `mcp-on`, `mcp-off`, `mcp-remove`, `mcp-restore`), with the server it is about in `server`. It
 * answers what the page says, and null for a form about something else. */
export let acted = async (
  remote: Remote,
  act: string,
  field: (name: string) => string,
  fields: (name: string) => string[],
): Promise<Acted | null> => {
  let id = field('server')
  if (act == 'mcp-add') {
    let url = field('url')
    let machine = field('machine')
    let alternative = !machine && mcpAlternative(https(url))
    if (alternative) return { alternative }
    // Only the address is asked; the rest is the Advanced settings. Unchosen,
    // who it is for follows what it turns out to take (`Settings.everyone`).
    let chosen = field('for')
    let made = await remote.configure({
      url,
      ...field('name') ? { name: field('name') } : {},
      ...machine ? { machine } : {},
      ...field('client_id') ? { client_id: field('client_id') } : {},
      ...field('header') ? { header: field('header') } : {},
      ...chosen
        ? { everyone: chosen == 'everyone' }
        : field('key')
        ? { everyone: true }
        : {},
    })
    if (field('key')) await remote.give(made.server, field('key'))
    if (field('client_secret') && field('client_id')) {
      await remote.signsInAs(made.server, {
        id: field('client_id'),
        secret: field('client_secret'),
      })
    }
    let [one] = await remote.shown(
      (await remote.kept()).filter((r) => r.entity.eid == made.server),
    )
    let say = addedAs(made.name, one)
    return !field('key') && made.needs == 'sign-in' && one?.connection
      ? { say, signIn: one.connection, server: made.server }
      : say
  }
  if (act == 'mcp-key') {
    if (!field('key')) throw refuse('arguments', 'Paste the key.')
    await remote.set(id, { header: field('header') || null })
    await remote.give(id, field('key'))
    return 'Saved. The key is kept safe and never shown again.'
  }
  if (act == 'mcp-client') {
    if (!field('client_id')) throw refuse('arguments', 'Give its client id.')
    await remote.signsInAs(id, {
      id: field('client_id'),
      ...field('client_secret') ? { secret: field('client_secret') } : {},
    })
    return 'Saved. Sign in to connect it.'
  }
  if (act == 'mcp-name') {
    await remote.set(id, { name: field('name') })
    return `Renamed ${field('name').trim()}.`
  }
  if (act == 'mcp-tools') {
    let every = (await remote.tools(id)).map((t) => t.name)
    let chosen = fields('tool').filter((t) => every.includes(t))
    await remote.set(id, {
      allow: chosen.length == every.length ? null : chosen,
    })
    return chosen.length == every.length
      ? 'Every tool it offers is offered to your agents and apps.'
      : `${chosen.length} of its ${every.length} tools are offered.`
  }
  if (act == 'mcp-everyone' || act == 'mcp-mine') {
    await remote.set(id, { everyone: act == 'mcp-everyone' })
    return act == 'mcp-everyone'
      ? 'The space’s Operator uses it with everyone it works with now.'
      : 'The space’s Operator uses it only with you now.'
  }
  if (act == 'mcp-on' || act == 'mcp-off') {
    await remote.set(id, { enabled: act == 'mcp-on' })
    return act == 'mcp-on' ? 'Turned on.' : 'Turned off.'
  }
  if (act == 'mcp-remove') {
    await remote.remove(id)
    return 'Moved to the trash. Restore it from the trash below.'
  }
  if (act == 'mcp-restore') {
    await remote.restore(id)
    return 'Restored.'
  }
  return null
}
