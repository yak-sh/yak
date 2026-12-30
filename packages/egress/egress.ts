// The egress: a call going out with a credential. An app never holds one. It
// holds sentinels (@yaks/secrets), and puts one wherever the service wants its
// key or token: a header, a Basic credential, the query, the body. A
// credential kept as several fields (an access key ID and a secret key) has a
// sentinel for each, and each is swapped for its own field alone. The egress
// finds each, checks
// who is calling and where the request goes, and sends it on with the
// credential in the sentinel's place, verbatim. A service that refuses an
// access token is asked once more, after the token is refreshed.
//
// A sentinel is a pointer, not a credential. It resolves only among the
// connections the calling app uses (@yaks/connections `used`), so one app
// cannot spend another's, and only for a caller the host vouches for: one
// holding a level on the app, or anyone at all where the app's `uses` link
// opened that connection to `anyone`, as a public widget's is (@yaks/member
// `callsOut`). So a sentinel that leaks into a page stays useless to a
// stranger. Where the app asks each person to connect their own, a person's
// connection is among them only for that person, whatever anybody else holds
// on the app, so one person's sentinel is useless to everyone else. The credential goes only to a host its integration names, over
// https, and a redirect the service answers comes back to the caller, whose
// next request is checked again.
//
// Every call that goes out with a credential is counted on its link, by the
// month, once it is answered (./calls.ts), and a link with a `cap` refuses
// calls past it until the month turns. The count is written after the answer,
// when the host's `defer` runs it, so no caller waits on it.
//
// What the service says of each credential a call carries is marked on its
// connection once the call is answered (@yaks/connections `heard`): the marks
// its Connections card reads as Connected or Not Connected.
//
// A request carrying no sentinel goes out as it came.
//
// A machine linked to a space calls out for itself, with no app between
// (`Machine`). Its link is what uses the connections it is given, by the same
// `uses` links, and every rule above holds. It is not trusted to say what it
// did, so each request sent for it is a `sent` row, and a credential the
// service echoes comes back to it as its sentinel (./scrub.ts).

import { type Bundle, type Comp, type Eid, mint } from '@yaks/graph'
import { type Caller, callsOut } from '@yaks/member'
export type { Caller }
import { sentinels, swap, swapBytes } from '@yaks/secrets'
import {
  among,
  approvalAt,
  callsOf,
  CONNECTION,
  credential,
  type Ctx,
  fieldsOf,
  heard,
  keyed,
  known,
  knownAll,
  knownIn,
  onlyReads,
  outside,
  permitted,
  reachOf,
  refresh,
  type Resolved,
  unapproved,
  used,
  USES,
  visitorPolicy,
  visitorsAllowed,
  waits,
  waitsAt,
  watched,
  WITHHELD,
  withheldFor,
} from '@yaks/connections'
import type { Observe } from '@yaks/outside'
import { sentOnce } from '@yaks/outside/http'
import { calling, capOf, monthOf, spent } from './calls.ts'
import { scrubbed } from './scrub.ts'

/** A machine calling out for itself: the entity that is its link to a space,
 * which the host has checked still stands. The connections it is given are
 * those the link `uses`. */
export type Machine = { machine: Eid }

/** The row each request sent for a machine leaves: `sent{link, connection,
 * method, url, status}`. */
export let SENT = 'sent'

/** A host-authorized credential, lent for one outbound call. Keep it only
 * while sending; persisted requests carry its sentinel, never its value. */
export type Grant = {
  sentinel: string
  value: string
  hosts: readonly string[]
  /** the calls that answer with a credential, never sent (@yaks/connections
   * `among`) */
  withheld?: readonly string[]
  /** the only calls it may be sent on (@yaks/connections `permitted`); every
   * call where absent */
  calls?: readonly string[]
}

/** What calling out needs of its host: @yaks/connections' context, and how
 * work the answer must not wait on is put off: counting the call on its link.
 * The host runs `work` once the call is answered (a Worker hands it to
 * `waitUntil`) and reports its failure; the caller has its answer by then. */
export type Host = Ctx & { defer: (work: () => Promise<unknown>) => void }

/** A call the egress will not send. */
export class Refused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'Refused'
  }
}

/** A call refused because its link already made the calls its cap allows
 * this month. It names the connection's owner and its integration, so a host
 * can say whose limit it is and where to connect one's own. */
export class Capped extends Refused {
  /** the space or person the connection belongs to */
  owner: Eid
  /** the integration it goes through, by name */
  integration: string
  /** what a person calls that integration */
  title: string
  /** the calls per month the link may make */
  cap: number
  constructor(owner: Eid, integration: string, title: string, cap: number) {
    super(
      `${title} calls through this connection are capped at ${cap} per month ` +
        `for this app, and this month's are used up`,
    )
    this.name = 'Capped'
    this.owner = owner
    this.integration = integration
    this.title = title
    this.cap = cap
  }
}

let comp = (b: Bundle, name: string): Comp => (b[name] ?? {}) as Comp

// A value as one character per byte: how it goes into a Basic pair, which
// atob decodes the same way.
let utf8 = (s: string) => String.fromCharCode(...new TextEncoder().encode(s))

// The body goes whole, so its length is the runtime's to say.
let SIZED = ['content-length', 'transfer-encoding']

// A Basic credential is its `user:password` in base64, which is how curl's
// `-u` sends one. A sentinel in either half is found, and swapped, in the
// pair it encodes.
let BASIC = /^(basic\s+)([A-Za-z0-9+/]+=*)$/i
let basic = (v: string) => {
  let said = BASIC.exec(v)
  if (!said) return null
  try {
    return { scheme: said[1], pair: atob(said[2]) }
  } catch {
    return null
  }
}

/** The sentinels a request carries, including either half of a Basic
 * credential. Hosts checking whether a call uses a connection scan it the
 * same way as the egress that swaps it. */
export let sentinelsIn = (
  url: string,
  headers: Iterable<[string, string]>,
  body: string | Uint8Array = '',
): string[] => [
  ...new Set([
    ...[
      url,
      ...[...headers].flatMap(([, v]) => [v, basic(v)?.pair ?? '']),
    ].flatMap((text) => sentinels(text)),
    ...sentinels(body),
  ]),
]

// One connection a request's sentinel stands for, checked, with the value that
// goes in its place and the link the app uses it through.
// `shown` is a field that is no secret, such as a bucket's region.
type Hit = Grant & {
  eid: Eid
  oauth: boolean
  link: Eid
  connection: Bundle
  shown: boolean
}

let destination = (hosts: readonly string[], url: URL, name: string) => {
  if (url.username || url.password) {
    throw new Refused('a credential cannot be sent to an address with userinfo')
  }
  if (url.protocol != 'https:' || !hosts.includes(url.host)) {
    throw new Refused(
      `${name} is sent only to ${hosts.join(', ') || 'no host'}, over https`,
    )
  }
}

// Whether a credential may go on this call: never on one that answers with a
// credential, and only on its own calls where it is limited to some.
let bounded = (
  { withheld, calls }: Pick<Grant, 'withheld' | 'calls'>,
  req: Request,
) => {
  if (among(withheld ?? [], req)) throw new Refused(WITHHELD)
  if (calls && !permitted(calls, req)) throw new Refused(outside(calls))
}

// Whether the caller may call out through a link: a person's own connection
// is theirs to spend (`used` found it for them alone); a shared one asks what
// the caller holds on the app.
let may = (
  r: Resolved,
  caller: Caller,
  i: Awaited<ReturnType<typeof known>>,
) => {
  let l = comp(r.link, USES)
  return l.each == true ||
    callsOut(visitorsAllowed(visitorPolicy(i), l.anyone), caller.level)
}

// One connection the app uses, checked for a call by the caller: whether they
// may call out through it, where the call goes, and the cap on its link.
let integrationOf = (r: Resolved) =>
  String(comp(r.connection, CONNECTION).integration)

let admitted = async (
  c: Ctx,
  caller: Caller,
  r: Resolved,
  month: string,
  req?: Request,
) => {
  let name = integrationOf(r)
  let i = await known(c.graph.read, name)
  if (!may(r, caller, i)) {
    throw new Refused(`the caller may not call out through ${name}`)
  }
  let waiting = waits(r.connection)
  if (waiting) throw new Refused(waiting)
  let [hosts, calls] = await Promise.all([
    reachOf(c.vault, i, r.connection),
    callsOf(c.vault, r.connection),
  ])
  // Refused here, before its credential is read or renewed.
  if (!hosts.length) throw new Refused(`${name} is sent to no host`)
  let withheld = withheldFor(i)
  if (req) {
    destination(hosts, new URL(req.url), name)
    bounded({ withheld, calls }, req)
  }
  let cap = capOf(r.link)
  if (cap != null && spent(r.link, month) >= cap) {
    let owner = String(comp(r.connection, CONNECTION).owner)
    throw new Capped(owner, name, i?.title || name, cap)
  }
  return {
    name,
    hosts,
    withheld,
    calls,
    oauth: !keyed(i!),
    open: fieldsOf(i!).filter((f) => f.shown).map((f) => f.name),
    link: r.link.entity.eid,
  }
}

// The connections the caller may use. A request checks its destination before
// reading credentials; a host grant lends its allowed destinations with them.
let check = async (
  c: Ctx,
  caller: Caller,
  found: readonly string[],
  month: string,
  req?: Request,
): Promise<Hit[]> => {
  let mine = await used(c, caller.app, caller.person)
  return Promise.all(found.map(async (sentinel) => {
    let r = mine.find((r) => Object.values(r.sentinels).includes(sentinel))
    if (!r) {
      throw new Refused(
        `a sentinel stands for no connected connection ${caller.app} uses`,
      )
    }
    let eid = r.connection.entity.eid
    let { name, open, ...hit } = await admitted(c, caller, r, month, req)
    let field = Object.keys(r.sentinels).find((f) => r.sentinels[f] == sentinel)
    let value = await credential(c, eid, field)
    if (!value) throw new Refused(`${name} holds no credential`)
    return {
      eid,
      sentinel,
      value,
      ...hit,
      connection: r.connection,
      shown: open.includes(field!),
    }
  }))
}

// The month a call goes out in, by the host's clock.
let now = (c: Ctx) => monthOf(c.now?.() ?? Date.now())

// Each call counted on the link it went out through, after the answer. A
// write that throws at once is a failure like one that rejects.
let count = (c: Host, hits: readonly Hit[], month: string) => {
  if (!hits.length) return
  c.defer(async () =>
    await c.graph.apply(calling(hits.map((h) => h.link), month))
  )
}

/** The connections the caller's app uses that the caller may call out
 * through, each with its link and sentinels: what the app's code may send
 * through as this caller. */
export let usable = async (c: Ctx, caller: Caller): Promise<Resolved[]> => {
  let list = await used(c, caller.app, caller.person)
  if (caller.level != null) return list
  let integrations = await knownAll(c.graph.read, [
    ...new Set(list.map(integrationOf)),
  ])
  return list.filter((r) =>
    may(r, caller, knownIn(integrations, integrationOf(r)))
  )
}

/** Admit one call through `connection` for a caller, by the rules
 * {@link forward} holds a sentinel to: refused where the app does not use it,
 * the caller may not call out through it, or its link's cap is spent, and
 * counted on the link once admitted. For a host that sends through the
 * connection itself (@yaks/connections `call`), or runs a tool that does. */
export let admit = async (
  c: Host,
  caller: Caller,
  connection: Eid,
): Promise<void> => {
  let r = (await used(c, caller.app, caller.person))
    .find((r) => r.connection.entity.eid == connection)
  if (!r) {
    throw new Refused(
      `${caller.app} uses no connected connection ${connection}`,
    )
  }
  let month = now(c)
  let { link } = await admitted(c, caller, r, month)
  c.defer(async () => await c.graph.apply(calling([link], month)))
}

/** Authorize only the requested sentinels for a vouched caller. Credentials
 * are refreshed when needed and lent only until the next outbound call. A
 * grant is lent for one call, so each is counted on its link as it is lent,
 * and a link past its cap lends none. */
export let grants = async (
  c: Host,
  caller: Caller,
  found: readonly string[],
): Promise<Grant[]> => {
  let month = now(c)
  let hits = await check(c, caller, found, month)
  count(c, hits, month)
  return hits.map(({ sentinel, value, hosts, withheld, calls }) => ({
    sentinel,
    value,
    hosts,
    ...withheld?.length ? { withheld } : {},
    ...calls ? { calls } : {},
  }))
}

// Prepare once so an OAuth retry sends the same body. Both host boundaries
// use this byte-preserving swap and prevent redirects carrying credentials.
let prepare = async (
  req: Request,
  send: typeof fetch,
  observe?: Observe,
) => {
  let url = new URL(req.url)
  // The request is the app's, and may be a write: it goes once, and the app
  // decides whether to ask again. Each time it does is a call of its own.
  let ask = sentOnce('app call', send, watched(observe, url))
  let tail = url.pathname + url.search
  let headers = [...req.headers].filter(([k]) => !SIZED.includes(k))
  // A body is searched and swapped as bytes, where they lie: an image upload
  // is megabytes, and the executor has 128 MB for all of its call.
  let body = req.body ? new Uint8Array(await req.arrayBuffer()) : null
  let found = sentinelsIn(tail, headers, body ?? '')
  let sent = (by: readonly Grant[]) => {
    let values = new Map(by.map((h) => [h.sentinel, h.value]))
    let raw = new Map(by.map((h) => [h.sentinel, utf8(h.value)]))
    let header = (v: string) => {
      let b = basic(v)
      return b && sentinels(b.pair).length
        ? b.scheme + btoa(swap(b.pair, raw))
        : swap(v, values)
    }
    let out = new Request(url.origin + swap(tail, values), {
      method: req.method,
      headers: headers.map(([k, v]): [string, string] => [k, header(v)]),
      body: body == null ? null : swapBytes(body, values),
      redirect: by.length ? 'manual' : req.redirect,
      signal: req.signal,
    })
    // Checked as it leaves: a value swapped into the path or a header can make
    // it another call than the one its caller wrote.
    for (let grant of by) bounded(grant, out)
    if (by.length && approvalAt(out.url)) {
      let rule = waitsAt(
        out,
        body == null ? '' : new TextDecoder().decode(swapBytes(body, values)),
      )
      if (rule) throw new Refused(unapproved(rule))
    }
    return ask(out)
  }
  return { url, found, sent }
}

/** Send using grants a trusted host has authorized for this call. Every
 * sentinel must have a grant for the destination; credentials follow no
 * redirects. The executor obtains grants at I/O, outside durable steps. */
export let granted = async (
  grants: readonly Grant[],
  req: Request,
  send: typeof fetch = fetch,
): Promise<Response> => {
  let { url, found, sent } = await prepare(req, send)
  let hits = found.map((sentinel) => {
    let grant = grants.find((g) => g.sentinel == sentinel)
    if (!grant) throw new Refused('a sentinel has no grant for this call')
    destination(grant.hosts, url, 'the granted credential')
    return grant
  })
  return sent(hits)
}

// The requests sent for a machine: `send` wrapped to keep each one's status,
// none where the service never answered, and the rows that record them. The
// address is the one the machine wrote, sentinels and all, without its query.
let logging = (link: Eid, req: Request, send: typeof fetch) => {
  let statuses: (number | null)[] = []
  let url = new URL(req.url)
  return {
    send: (async (input, init) => {
      let n = statuses.push(null) - 1
      let res = await send(input, init)
      statuses[n] = res.status
      return res
    }) as typeof fetch,
    rows: (hits: readonly Hit[]): Bundle[] =>
      statuses.flatMap((status) =>
        [...new Set(hits.map((h) => h.eid))].map((connection) => ({
          entity: { eid: mint() },
          [SENT]: {
            link,
            connection,
            method: req.method,
            url: url.origin + url.pathname,
            ...status == null ? {} : { status },
          },
        }))
      ),
  }
}

/** Send a request for a caller, with the credential each of its sentinels
 * stands for in its place. A service that refuses an access token (401) is
 * asked once more with a refreshed one. Once answered, the call is counted
 * on each link it went out through, once, however many times it was asked. */
export let forward = async (
  c: Host,
  caller: Caller | Machine,
  req: Request,
): Promise<Response> =>
  'machine' in caller
    ? await forMachine(c, caller.machine, req)
    : (await carried(c, caller, req, c.fetch ?? fetch)).res

// A caller held to reading (`reads`) changes nothing at a service its app has a
// connection to. It is told by the host the call goes to, since a service can
// answer a sentinel's sign-in with a token the call then carries by itself.
let reading = async (c: Ctx, caller: Caller, req: Request) => {
  let { host } = new URL(req.url)
  let list = await used(c, caller.app, caller.person)
  let rows = await knownAll(c.graph.read, [
    ...new Set(list.map(integrationOf)),
  ])
  for (let r of list) {
    let i = knownIn(rows, integrationOf(r))
    if (i?.hosts?.includes(host) && !onlyReads(i, req)) {
      throw new Refused(
        `a draft only reads through ${i.title || i.name}, and this call may ` +
          'change something there',
      )
    }
  }
}

let carried = async (
  c: Host,
  caller: Caller,
  req: Request,
  send: typeof fetch,
  needed = false,
  heldTo: (hits: readonly Hit[]) => void = () => {},
): Promise<{ res: Response; hits: Hit[] }> => {
  if (caller.reads) await reading(c, caller, req)
  let { found, sent } = await prepare(req, send, c.observed)
  if (needed && !found.length) {
    throw new Refused("a machine's call carries a connection's sentinel")
  }
  let month = now(c)
  let hits = found.length ? await check(c, caller, found, month, req) : []
  heldTo(hits)
  let res = await sent(hits)
  count(c, hits, month)
  let all = hits
  if (res.status == 401 && hits.some((h) => h.oauth)) {
    let again = await Promise.all(
      hits.map(async (h) =>
        h.oauth
          ? { ...h, value: await refresh(c, h.eid, h.value) ?? h.value }
          : h
      ),
    )
    if (again.some((h, n) => h.value != hits[n].value)) {
      await res.body?.cancel()
      res = await sent(again)
      all = [...hits, ...again]
    }
  }
  hear(c, hits, res)
  return { res, hits: all }
}

// A machine's own call: every connection its link uses is its to send through,
// each request is recorded, a failed one too, and the answer is scrubbed.
let forMachine = async (c: Host, link: Eid, req: Request) => {
  // The runtime decodes only the encodings it asked for itself, and an answer
  // it cannot read cannot be scrubbed.
  let headers = new Headers(req.headers)
  headers.delete('accept-encoding')
  let out = new Request(req, { headers })
  let log = logging(link, req, c.fetch ?? fetch)
  let through: readonly Hit[] = []
  try {
    let { res, hits } = await carried(
      c,
      { app: link, level: 'editor', person: null },
      out,
      log.send,
      true,
      (hits) => through = hits,
    )
    return scrubbed(
      res,
      new Map(hits.filter((h) => !h.shown).map((h) => [h.value, h.sentinel])),
    )
  } finally {
    let rows = log.rows(through)
    if (rows.length) c.defer(async () => await c.graph.apply(rows))
  }
}

// What the service said of each credential the call carried, marked on its
// connection after the answer (@yaks/connections `heard`). Its body is read
// from a clone taken now, before the caller reads it.
let hear = (c: Host, hits: readonly Hit[], res: Response) => {
  let once = new Map(hits.map((h) => [h.eid, h.connection]))
  for (let b of once.values()) {
    let hearing = heard(c, b, res)
    c.defer(() => hearing)
  }
}
