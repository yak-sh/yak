// Subscriptions: a saved query whose result is pushed again whenever a
// committed transaction changes it.
//
// The registry registers a hook on the graph's own `effect` phase, so every
// commit is seen — the ones that arrived through `POST /apply` and the ones
// the application wrote straight to the graph. A commit is handled in two
// steps: read the changed entities once, whole, then test them against each
// subscription.
//
// The writer does not wait for that. The hook starts the pass and returns, so a
// tool call's bookkeeping rows are answered at their commit, however many tabs
// are open and however long their windows take to read. Commits that arrive
// while a pass is still reading join the next one, so a busy writer costs the
// subscribers one more pass, not one per commit.
//
// Two modes, chosen when the subscription opens:
//
//   Routed       the query asks only about each entity itself, so it joins
//                the registry's network (@yaks/match `net`), which every
//                subscription of that kind shares. A changed entity moves
//                through the network once, into the subscriptions it matches
//                and out of the ones it left — the query is never run again,
//                however large the set is, and a commit costs what it
//                changed, not how many subscriptions are open.
//   Refresh      the query follows a reference, walks, counts, orders or
//                limits, so its result can change when an entity the query
//                never named does. A dependency with a reference back to the
//                answer refreshes that entity alone. An unlocated dependency
//                or a window refreshes the whole query (./interest.ts).
//
// The membership Set is what makes "this entity no longer matches" as cheap
// as "this entity now matches": a client cannot work out that something left
// its set — it never sees the row that stopped matching — so the server is
// what remembers who is in.

import type {
  Bundle,
  Eid,
  Graph,
  News,
  Query,
  ReadOpts,
  Reads,
  Taken,
} from '@yaks/graph'
import { type Asker, asker, asking } from '@yaks/graph/asker'
import { namesBetween } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { after, anySignal, groupBy, isPromise, over } from '@yaks/fp'
import { counted } from '@yaks/fp/census'
import { during, link, parent, peek, scope, unlink } from '@yaks/trace'
import type { TransientFrame } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { coalesced, composed, dead, formed } from '@yaks/graph/bundle'
import { transient } from '@yaks/graph/read'
import type {
  Agg,
  Coverage,
  Projected,
  Projection,
  ReadView,
  Reduced,
} from '@yaks/graph'
import {
  aggregate,
  flat,
  named,
  only,
  project,
  projection,
  reduced,
} from '@yaks/graph/read'
import { comps, reserved } from '@yaks/graph/bundle'
import { Refused } from '@yaks/graph/errors'
import { matcher, net, rows as matchRows } from '@yaks/match'
import {
  type And,
  bare,
  drifts,
  line,
  parse,
  whole as said,
  windowOf,
} from '@yaks/query'
import { and, limit as atMost, or, refs as refersTo } from '@yaks/query/core'
import { paceOf, saveOf, syncOf } from '@yaks/vocab'
import { stringify } from '@yaks/vocab/wire'
import { blank, type Notes, own, release, settling } from './notes.ts'
import { published } from './publish.ts'
import { cares, type Interest, interest, refers } from './interest.ts'
import { peerPlan, peerTargets } from './peer_query.ts'
import { pool } from './pool.ts'
import { fault, type Refusal, refusal } from './refuse.ts'
import { type Relay, relay as relaying, type Timer } from './relay.ts'
import { type PeerWriter, saving } from './save.ts'

/** Which revision of the store a frame's rows were read at: one number, or,
 * from a door over several stores, each store's under its name (@yaks/reach).
 * A store's revision only moves forward, across restarts too, so of two
 * frames about one row the one with the higher revision is the newer. */
export type Revision = number | Record<string, number>

/**
 * One push to one subscriber. `bundles` are whole entities that are now in
 * the set — for the raw feed (`subscribe: true`), the committed transaction
 * as it was applied, one bundle per entity, exactly as its writer's `/apply`
 * response read. `gone` names the entities that left the set, whether they
 * were deleted or merely stopped matching. `refused` replaces both when the
 * subscription could not be opened.
 */
export type Frame = {
  /** Peer values held by this connection need to be sent again after wake. */
  resay?: true
  /** the token a socket subscriber echoes after applying this frame */
  ack?: string
  /** a whole answer replacing the subscriber's previous membership and order */
  reset?: boolean
  transient?: TransientFrame[]
  transientReset?: Eid[]
  /** the subscription this frame answers */
  id: string
  /** the store's revision when the frame left: its rows are no newer */
  revision?: Revision
  /** the revision of the subscription's previous frame, absent on its first:
   * a subscriber that last heard another has missed one */
  since?: Revision
  /** the entities now in the set (whole), or the composed transaction for a
   * raw feed */
  bundles?: Bundle[]
  /** what each of `bundles` covers, where a `.fields` projection narrowed it:
   * a property covered and left out is absent, one not covered was not read */
  coverage?: Record<Eid, Coverage>
  /** the entities a `.fields` projection's paths reach from the set, each
   * narrowed to what was read off it: carried along, never in the set */
  peers?: Bundle[]
  /** what each of `peers` covers */
  peerCoverage?: Record<Eid, Coverage>
  /** entities no path reaches any more */
  peerGone?: Eid[]
  /** entities that left the set — deleted, or no longer matching */
  gone?: Eid[]
  /**
   * `sync: peers` components being relayed: a cursor, a caret, a presence
   * dot. Components declaring `save` also retain a stored snapshot. A value cleared by its writer — or by
   * that writer's connection closing, or by its own duration running out —
   * arrives as the component set to `null`.
   */
  relay?: Bundle[]
  /** why the subscription was refused, when it was */
  refused?: Refusal
} & Partial<Reduced>

// Whether a frame says what the store holds: rows, members leaving, or a
// reduction. One carrying only relayed or transient values says what peers
// are doing, which no revision of the store orders.
let says = (f: Frame) =>
  !!(f.bundles || f.gone || f.peers || f.peerGone) ||
  'count' in f || 'tally' in f || 'distinct' in f

/** Where a subscriber's frames go. One sink per client — the socket layer
 * makes one per connection, and the registry keys subscriptions by it. */
export type Sink = (frame: Frame) => void

/** What a subscriber asks for: a query string, or `true` for the raw feed of
 * every committed transaction. */
export type Ask = string | true

/** Saved watches recovered together after their owner lost its memory, each
 * with its opener: the read it asks as and the writer its socket holds. */
export type Opening = {
  sink: Sink
  id: string
  query: Ask
  opts?: ReadOpts
  writer?: PeerWriter
}

/** The subscription registry: what the socket layer talks to, and what an
 * application can drive directly. */
export type Subs = {
  /** Vocabulary for decoding binary relay properties at the JSON door. */
  vocab?: import('@yaks/vocab').Vocab
  /** Runtime activity target, shared with the graph even through read overlays. */
  activity?: object
  /** Read bundles using the graph's query and read-option contract, with held
   * peer values unless `durable: true` selects storage alone. */
  read: Graph['read']
  /** Observe changes to held peer values after registry work has released.
   * Observers may read the registry or write the graph. */
  observe: (fn: (bundles: Bundle[]) => void | Promise<unknown>) => () => void
  /** Answer one query from storage and the peer values held right now. */
  snapshot: Reads<Bundle[] | Reduced | Promise<Bundle[] | Reduced>>
  /** open (or replace) a subscription and send its current set, as `opts`
   * reads; `writer` is who opened it, for a registry that vouches its opener
   * onward ({@link import('./reached.ts').reached}) */
  open: (
    sink: Sink,
    id: string,
    query: Ask,
    opts?: ReadOpts,
    writer?: PeerWriter,
  ) => void | Promise<void>
  /** Reopen saved watches. A cold peer-only recovery may register proven
   * static durable interests without repeating the page's held snapshot. */
  restore: (openings: Opening[], deferStatic?: boolean) => void | Promise<void>
  /** Answer deferred static watches on an explicit read/handshake. */
  resume?: () => void | Promise<void>
  /** Stop observation and cancel registry reads; admitted saves keep running. */
  stop: () => void
  /** close one subscription */
  close: (sink: Sink, id: string) => void | Promise<void>
  /** close every subscription a sink holds — a client went away */
  drop: (sink: Sink) => void | Promise<void>
  /** a transaction committed: push what changed to whoever is watching */
  commit: (applied: Bundle[]) => void | Promise<void>
  /** what other hosts committed, as a feed hands it: pushed as one pass, and
   * every answer read again first when the feed missed some */
  hear: (news: News) => void | Promise<void>
  /** Reconcile query answers when the store's revision changed outside this
   * registry. The host decides when to check; opening also checks before
   * reusing a retained answer. A registry nothing has been asked of reads no
   * revision. */
  check: () => void | Promise<void>
  /**
   * `sync: peers` components from one sink: forwarded to everyone else
   * watching those entities, and held under this sink until it closes
   * (relay.ts). Components declaring `save` also keep snapshots through apply.
   * Queries that read peer
   * components update their membership against the value now held.
   */
  relay: (
    sink: Sink,
    bundles: Bundle[],
    writer?: PeerWriter,
  ) => void | Promise<void>
  /** Socket inputs share one short fan-out batch across writers. Held values
   * and ownership change immediately; the returned promise follows delivery. */
  enqueue?: (
    sink: Sink,
    bundles: Bundle[],
    writer?: PeerWriter,
  ) => void | Promise<void>
  /** The vocabulary's cadence for a peer component, if it declares one. */
  pace?: (comp: string) => number | null
  /** The query deciding when a peer component is saved. */
  save?: (comp: string) => string | null
  /** The registry's clock, as {@link subscriptions} was given it: the time a
   * socket serving it reads (relay pace, clock replies) and how it sets its
   * timers (frame queues). Unset, the runtime's. */
  now?: () => number
  timer?: Timer
  /** The keys one sink's relayed values are held under — small enough to
   * store somewhere that outlives this process's memory. */
  relaying: (sink: Sink) => string[]
  /** Take those keys back after such a loss, so a close still clears them. */
  relayed: (sink: Sink, keys: string[]) => void | Promise<void>
}

/** What a socket asks of a registry (./socket.ts `attach`): to open, close
 * and drop subscriptions and take relayed values. A {@link Subs} is one, and
 * so is a registry over graphs it can only ask (./reached.ts). */
export type Listening =
  & Pick<Subs, 'open' | 'close' | 'drop' | 'relay'>
  & Partial<Pick<Subs, 'activity' | 'vocab' | 'enqueue' | 'pace' | 'now'>>

/** A listener that can resume the interests of a hibernating socket. */
export type RecoverableListening =
  & Listening
  & Pick<
    Subs,
    'restore' | 'resume' | 'relaying' | 'relayed' | 'timer' | 'save'
  >

type Joint<T> = {
  value: T | Promise<T>
  /** Aborted once every owner let go: an owner arriving after must start the
   * work again. */
  cancelled: AbortSignal
  /** Make the signal's owner one of the work's owners. */
  share: (signal?: AbortSignal) => void
}

type Sub = {
  /** the revision of the last frame sent ({@link Frame.since}) */
  said?: number
  /** a hash of the last whole answer sent, while nothing sent since has
   * changed what the page holds */
  whole?: string
  loading?: boolean
  dirty?: boolean
  abort?: AbortController
  id: string
  sink: Sink
  /** the raw feed of committed transactions, rather than a query */
  raw: boolean
  /** Interests stand, but the page's retained snapshot was not reread here.
   * Its first relevant durable change owes a complete scoped reset. */
  deferred?: boolean
  /** the query string (empty for a raw feed) */
  query: string
  ast?: And
  window?: boolean
  view?: ReadView
  opts?: ReadOpts
  /** who opened it, whom its reads after a commit answer too */
  asker?: Asker
  send: (frame: Frame) => void | Promise<void>
  /** each entity alone says whether the query, before its reader's policy,
   * selects it */
  alone?: boolean
  /** the entities in the set and what each sent row held (./notes.ts) */
  notes: Notes
  /** true when the registry's network decides membership, false when this
   * subscription runs its query again instead */
  routed: boolean
  network?: ReturnType<typeof net<Sub>>
  policy?: Interest | null
  policyDependencies?: readonly string[]
  policyRefs?: boolean
  /** the query reads a component held by peers rather than storage */
  peer: boolean
  /** the durable rows that may match a query reading peers */
  durable?: And | null
  candidates?: Bundle[] | Promise<Bundle[]>
  /** one reference through which this query reads a peer value */
  ref?: { comp: string; prop: string; far: Set<string> }
  /** the components its rows carry, or `null` for every one (@yaks/graph
   * `named`) */
  want?: ReadonlySet<string> | null
  /** its `.fields` projection, when it asks for one */
  plan?: Projection | null
  /** a pushed bundle cut the way the first answer was */
  cut: (b: Bundle) => Bundle
  /** the entities its projection's paths reach from the set */
  riders: Set<Eid>
  /** the reduction an aggregate query asks for, and its last answer */
  agg?: Agg
  answer?: string
  /** what a refresh or an aggregate is read from, or `null` when every
   * commit can move it */
  reads?: Interest | null
  /** the answer this subscription shares with every other asking the same */
  shared?: Shared
  /** closed, and standing only to keep its shared answer current */
  kept?: boolean
}

// A routed answer held in memory: the rows a client subscribed all along
// holds, kept current by the network from what each commit moved, never by
// asking again. Subscriptions asking the same query with the same options
// share one, and the last to close leaves it standing, so a page that lets go
// of a watch and asks for it again (a map walked back across, a reload) is
// answered from memory. Answers hold at most HELD rows; closed ones KEPT rows
// between them, and KEEP answers however few rows each holds (an empty answer
// still holds its subscription), the longest unasked let go first. The
// answers read for openings until the next commit hold OPENED rows between
// them: a page's whole set of watches on a large app store (ashcombe/ancestry's
// 22 listings and their neighbours, about 40,000 rows).
type Shared = { key: string; rows: Map<Eid, Bundle>; users: Set<Sub> }
const HELD = 512, KEPT = 8192, KEEP = 256, OPENED = 512

// What a registry holds, for a census of the process (@yaks/fp/census). `noted`
// is the rows its watches remember, notes several share counted once.
let holds = (r: {
  held: Map<Sink, Map<string, Sub>>
  shared: Map<string, Shared>
  kept: Map<string, Sub>
  opened: Map<string, { rows: number }>
  peerRows: Map<Eid, Bundle | null>
  backlinks: Map<string, { rows: Bundle[] }>
  durableCandidates: Map<string, { rows: Bundle[] | Promise<Bundle[]> }>
}) => {
  let watches = 0, notes = new Set<Notes>()
  for (let mine of r.held.values()) {
    watches += mine.size
    for (let sub of mine.values()) notes.add(sub.notes)
  }
  let sum = <T>(all: Iterable<T>, n: (one: T) => number) => {
    let total = 0
    for (let one of all) total += n(one)
    return total
  }
  return {
    sinks: r.held.size,
    watches,
    noted: sum(notes, (n) => n.fields.size),
    kept: r.kept.size,
    shared: sum(r.shared.values(), (s) => s.rows.size),
    opened: sum(r.opened.values(), (o) => o.rows),
    peers: r.peerRows.size,
    backlinks: sum(r.backlinks.values(), (b) => b.rows.length),
    candidates: sum(
      r.durableCandidates.values(),
      (c) => isPromise(c.rows) ? 0 : c.rows.length,
    ),
  }
}

// Membership and projection use storage's vocabulary; delivery uses the caller's.
// A subscriber's line is its own whole query (@yaks/query `whole`).
let queryOf = (sub: Sub, q = sub.query): Taken => {
  if (!sub.ast) return said(q)
  if (q == sub.query) return sub.ast
  return {
    ...sub.ast,
    clauses: [
      ...sub.ast.clauses,
      ...parse(q.slice(sub.query.length)).clauses,
    ],
  }
}

// What one commit did to one routed subscription: the entities now in its set,
// the ones among them that were not in it before, and the ones that left it.
type Moved = { bundles: Bundle[]; joined: Eid[]; gone: Eid[] }

// A query's answer as a subscription holds it: the entities in its set, and
// the ones its projection's paths reach from them.
type Answer = Projected | Promise<Projected>

let answered = (found: Bundle[]): Projected => ({
  found,
  reached: [],
  covers: new Map(),
})

let whole = (b: Bundle) => b

// Work several owners share, cancelled only once every owner has let go:
// one owner cancelling ends no answer another still waits on. An owner
// without a signal never lets go.
let jointly = <T>(
  work: (signal: AbortSignal) => T | Promise<T>,
): Joint<T> => {
  let joint = new AbortController()
  let owners = 0, held = false
  let offs: (() => void)[] = []
  let value = work(joint.signal)
  let settled = !isPromise(value)
  let settle = () => {
    settled = true
    for (let off of offs.splice(0)) off()
  }
  if (isPromise(value)) value.then(settle, settle)
  return {
    value,
    cancelled: joint.signal,
    share: (signal) => {
      if (settled || signal?.aborted) return
      if (!signal) return void (held = true)
      owners++
      let leave = () => {
        if (!--owners && !held) joint.abort(signal.reason)
      }
      signal.addEventListener('abort', leave, { once: true })
      offs.push(() => signal.removeEventListener('abort', leave))
    },
  }
}

let covering = (
  bundles: Bundle[],
  of: (eid: Eid) => Coverage,
): Record<Eid, Coverage> =>
  Object.fromEntries(bundles.map((b) => [b.entity.eid, of(b.entity.eid)]))

// What one commit did to each entity it touched: the components its patches
// named, and the ones it wears now, or `null` once it is deleted.
type Touch = Map<Eid, {
  named: Set<string>
  props: Set<string>
  worn: Set<string> | null
  /** the references naming it, or none known (`naming`) */
  by?: Named
  /** what it wore before it was deleted, where known (`wore`) */
  wore?: Worn
  bundle?: Bundle
  born: boolean
}>

// Whether a subscription holds the members of an answer each entity alone
// decides (./interest.ts `alone`), so that deleting an entity outside them
// cannot move it. An aggregate holds only its value, a deferred watch nothing
// yet, and a peer or view answer is read from more than storage.
let keeps = (sub: Sub) =>
  !!sub.reads?.alone && !sub.agg && !sub.deferred && !sub.peer && !sub.view

// The rows standing beside a commit that name the entity a write is to, and
// the references (`entry.session`) they name it by (`referrers`). A write not
// here may be named by any.
type Named = { links: ReadonlySet<string>; rows: ReadonlySet<Eid> }
let naming = new WeakMap<Bundle, Named>()

// Whether a write of a far component can move what a query reads of it from
// another entity.
let tells = (i: Interest, by: Named | undefined, comp: string) =>
  !i.linked || !by || i.open.has(comp) ||
  [...i.links].some((l) => by.links.has(l))

// The components a deleted entity wore as its commit found it. A deletion not
// here, such as a cascade's, may have taken any.
type Worn = ReadonlySet<string>
let wore = new WeakMap<Bundle, Worn>()

// Whether a deletion can move only the deleted entity's own place: no
// reference the query follows names it, and it wore nothing the query reads
// from afar some other way.
let buried = (sub: Sub, by: Named | undefined, worn: Worn | undefined) => {
  let i = sub.reads
  return !!i?.linked && !!by &&
    ![...i.links].some((l) => by.links.has(l)) &&
    ![...i.open, ...i.via.keys()].some((c) => !worn || worn.has(c)) &&
    !sub.agg && !sub.deferred && !sub.view
}

// A write matters when it changes what the query tests or sends. A whole-row
// projection also observes every component of an entity already in its set.
// A deletion matters unless the subscription keeps its members and the entity
// is not one of them.
// A deletion the caller asked for says `$delete`; one the graph made, such as
// a cascade's, says `tombstone` (@yaks/graph `dead` reads both).
let notices = (sub: Sub, b: Bundle): boolean => {
  if (dead(b)) {
    return !(keeps(sub) || buried(sub, naming.get(b), wore.get(b))) ||
      sub.notes.members.has(b.entity.eid)
  }
  if (
    !sub.reads || sub.reads.unseen || (sub.deferred && sub.want === null)
  ) return true
  if (sub.want === null && sub.notes.members.has(b.entity.eid)) return true
  let i = sub.reads
  if (b.created && !i.own.length) return true
  let by = naming.get(b)
  return Object.keys(b).some((c) =>
    c != 'entity' &&
    (i.near.has(c) || i.far.has(c) && tells(i, by, c) || i.via.has(c))
  )
}

// `get` is only for deciding changed entities' membership and filling their
// frames. Read the union of what open queries test and project, unless one
// query needs the entire row or a peer cache must retain it.
let components = (subs: Sub[]): string[] | undefined => {
  let names = new Set<string>()
  for (let s of subs) {
    if (s.peer || !s.reads || s.want === null) return undefined
    for (let c of s.reads.near) names.add(c)
    for (let c of s.reads.far) names.add(c)
    for (let c of s.reads.via.keys()) names.add(c)
    for (let c of s.want ?? []) names.add(c)
  }
  names.delete('entity')
  return [...names]
}

let touches = (applied: Bundle[], now: Bundle[]): Touch => {
  let out: Touch = new Map()
  for (let b of now) {
    out.set(b.entity.eid, {
      named: new Set(),
      props: new Set(),
      worn: new Set(Object.keys(b)),
      bundle: b,
      born: false,
    })
  }
  let known = new Map<Eid, Named | undefined>()
  for (let b of applied) {
    let t = out.get(b.entity.eid) ?? {
      named: new Set<string>(),
      props: new Set<string>(),
      worn: null,
      born: false,
    }
    out.set(b.entity.eid, t)
    let by = naming.get(b), had = known.get(b.entity.eid)
    t.by = !known.has(b.entity.eid) ? by : by && had && {
      links: new Set([...by.links, ...had.links]),
      rows: new Set([...by.rows, ...had.rows]),
    }
    known.set(b.entity.eid, t.by)
    if (dead(b)) {
      t.worn = null
      t.wore = wore.get(b)
    }
    if (b.created) t.born = true
    for (let k of Object.keys(b)) {
      if (k == 'entity' || k[0] == '$') continue
      t.named.add(k)
      let patch = b[k]
      if (patch && typeof patch == 'object') {
        for (let prop of Object.keys(patch)) t.props.add(k + '.' + prop)
      }
    }
  }
  return out
}

// The answer's entities a write can have moved. `null` means that the query
// must run whole: a far dependency has no owner, or a reference moved/deleted
// and the old owner cannot be read after the commit.
let affected = (
  sub: Sub,
  touch: Touch,
  relevant: Set<Eid>,
  relayed: (comp: string) => boolean,
): Set<Eid> | null | undefined => {
  let i = sub.reads
  if (!i || i.unseen) return null
  let ids = new Set<Eid>()
  for (let [eid, t] of touch) {
    if (!relevant.has(eid)) continue
    // A deleted entity moves only its own place in an answer each entity alone
    // decides; any other answer may have read it from elsewhere.
    if (!t.worn) {
      if (!keeps(sub) && !buried(sub, t.by, t.wore)) return null
      if (sub.notes.members.has(eid)) ids.add(eid)
      continue
    }
    // What another entity's answer reads here moved only if this write named
    // it. A peer query reads a relayed component from its holder, never from
    // the stored row, so storing one moves no answer that follows it.
    if (
      [...i.far].some((c) =>
        t.named.has(c) && tells(i, t.by, c) && !(sub.peer && relayed(c))
      )
    ) return null
    if (
      sub.notes.members.has(eid) ||
      refers(i, t.bundle) && (
          (t.born && !i.own.length) ||
          (cares(i, t.named, t.worn) &&
            i.fixed.every(({ comp, prop, value }) =>
              (t.bundle?.[comp] as Record<string, unknown> | undefined)
                ?.[prop] === value
            ))
        )
    ) ids.add(eid)
    for (let [comp, prop] of i.via) {
      if (!t.named.has(comp) && !t.worn.has(comp)) continue
      let owner = (t.bundle?.[comp] as Record<string, unknown> | undefined)
        ?.[prop]
      if (typeof owner != 'string') return null
      if (t.props.has(comp + '.' + prop) && !t.born) return null
      ids.add(owner)
    }
  }
  return ids.size ? i.whole ? null : ids : undefined
}

/**
 * A subscription registry over a graph. It registers an `effect` hook on that
 * graph, so every transaction that commits — through this API or not —
 * reaches whoever is watching. Build one per graph;
 * {@link https://jsr.io/@yaks/api | api()} makes one when you do not pass
 * your own.
 *
 * ```ts ignore
 * let subs = subscriptions(graph)
 * subs.open(sink, 'cheap', '.book&.book.price<20')
 * ```
 */
export let subscriptions = (graph: Graph, opts: {
  /** The composed graph when `graph` is only its read overlay. */
  activity?: object
  /** A store token that changes for commits through other graph instances. */
  revision?: () => unknown
  /** A host may budget and page reads of a subscription's stored rows. */
  readWindow?: (
    query: Taken,
    read: (query: Taken) => Bundle[] | Promise<Bundle[]>,
    signal?: AbortSignal,
  ) => Bundle[] | Promise<Bundle[]>
  /** Give other requests a turn between inherited snapshot reads. */
  yieldRecovery?: () => Promise<void>
  /** A query may depend on entities outside its result (for example a computed
   * session status depends on transcript entries). Returning true refreshes
   * that subscription after this commit. It does not subscribe to those rows. */
  invalidate?: (query: string, applied: Bundle[]) => boolean
  /** How every timer of the registry is set: a `durable: "5s"` relayed
   * value's expiry, a pending save's retry, a relay batch's flush and the
   * frame queue of a socket serving it (default: setTimeout). */
  timer?: Timer
  /** The registry's time: what pending save queries and the relay pace of a
   * socket serving it read (default: Date.now). */
  now?: () => number
  /** How many closed answers stand at once for a page to ask again (default
   * 256). */
  keep?: number
  /** Told of every subscription the registry refuses and closes, with its
   * query: the caller's own refusals too, which `fault` leaves unreported,
   * for a host that knows whose query it was to judge. */
  refused?: (error: unknown, query: string) => void
} = {}): Subs => {
  let base = graph
  let ending = new AbortController()
  let readingOpts = (opts?: ReadOpts): ReadOpts => {
    ending.signal.throwIfAborted()
    return {
      ...opts,
      signal: opts?.signal
        ? anySignal([ending.signal, opts.signal])
        : ending.signal,
    }
  }
  graph = {
    ...base,
    get vocab() {
      return base.vocab
    },
    read: (q, opts) => base.read(q, readingOpts(opts)),
    rows: (q, opts) => base.rows(q, readingOpts(opts)),
    get: (ids, comps, opts) => base.get(ids, comps, readingOpts(opts)),
  }
  // The store's revision as this registry knows it (Frame `revision`): it
  // moves on with every commit the registry hears, and with every change it
  // learns of only from the store's token. It starts at the time, so a
  // registry made again after a restart starts past every frame the one
  // before it sent.
  let now = opts.now ?? Date.now
  let rev = now()
  let advance = () => {
    rev = Math.max(rev + 1, now())
    opened.clear()
    aims.clear()
  }
  // The store's own token, first read when something is asked of this
  // registry ({@link baseline}). A host may build one and ask it nothing, as a
  // command does for an upload, and a read begun then is still running when
  // that host closes.
  let revision: unknown
  let based: { done: unknown } | undefined
  // A read its registry's stop cut off is no failure.
  let cutOff = (error: unknown) => {
    if (!ending.signal.aborted) throw error
  }
  let baseline = () => {
    if (based || !opts.revision) return
    let done = after(opts.revision(), (value) => {
      revision = value
    })
    based = {
      done: isPromise(done)
        ? done.catch(cutOff).catch((error) => {
          revision = undefined
          fault(error, 'store revision')
        })
        : done,
    }
  }
  let held = new Map<Sink, Map<string, Sub>>()
  let all = () =>
    [...held.values()].flatMap((m) => [...m.values()].filter((s) => !s.loading))
  let durableNet = net<Sub>(graph.vocab)
  let peerNet = net<Sub>(graph.vocab)
  // Keep storage rows only while a peer value makes their entity relevant.
  // A missing row is cached too: a peer-only entity must not hit storage on
  // every movement.
  let peerRows = new Map<Eid, Bundle | null>()
  // A reference's durable answer changes only with a commit that writes its
  // component, or writes an entity among its rows. Keep its full rows across
  // peer movements and other commits, including empty answers, with a fixed
  // bound for spaces that hold many peer values at once.
  let backlinks = new Map<
    string,
    { comp: string; peer: Eid; rows: Bundle[] }
  >()
  const BACKLINK_LIMIT = 512
  let linkKey = (comp: string, prop: string, peer: Eid) =>
    JSON.stringify([comp, prop, peer])
  let linked = (
    ref: { comp: string; prop: string },
    targets: Eid[],
  ): Bundle[] | Promise<Bundle[]> => {
    let answers = new Map<Eid, Bundle[]>()
    for (let peer of targets) {
      let rows = backlinks.get(linkKey(ref.comp, ref.prop, peer))?.rows
      if (rows) answers.set(peer, rows)
    }
    let missing = targets.filter((peer) => !answers.has(peer))
    let fresh = missing.length
      ? after(
        graph.read(
          line`.${ref.comp}.${ref.prop}=${missing}`,
          { durable: true, native: true },
        ),
        (refs) =>
          refs.length
            ? graph.get(refs.map((b) => b.entity.eid), undefined, {
              native: true,
            })
            : [],
      )
      : []
    return after(fresh, (rows) => {
      for (let peer of missing) {
        let key = linkKey(ref.comp, ref.prop, peer)
        let matching = rows.filter((b) =>
          (b[ref.comp] as Record<string, unknown> | undefined)
            ?.[ref.prop] == peer
        )
        answers.set(peer, matching)
        backlinks.set(key, { comp: ref.comp, peer, rows: matching })
      }
      while (backlinks.size > BACKLINK_LIMIT) {
        backlinks.delete(backlinks.keys().next().value!)
      }
      let held = peers.referencing(ref.comp, ref.prop, targets)
      return [...targets.flatMap((peer) => answers.get(peer) ?? []), ...held]
    })
  }
  // Whether what is pushed to this reader is screened here: their visibility
  // has a part no plugin's answer hook applies.
  let screens = (readOpts: ReadOpts = {}) =>
    (!!readOpts.visibility ||
      graph.plugins.some((p) => p.scope && !p.answer)) &&
    !!graph.scope(readOpts).visibility?.entity
  // Rows a commit or a peer moved, as this reader may see them. They were read
  // whole, so what the reader's visibility hides is taken out here; a plugin
  // that scopes and answers screens its own (@yaks/graph `Plugin.answer`). An
  // entity storage holds no row of (deleted, or only relayed) has nothing to
  // judge it by, and is left to the answer hooks. `screened` rows were read
  // under the visibility already.
  let screen = (
    rows: Bundle[],
    readOpts: ReadOpts = {},
    screened = false,
  ): Bundle[] | Promise<Bundle[]> => {
    if (screened || !rows.length || !screens(readOpts)) {
      return graph.answer(rows, readOpts, screened)
    }
    let ids = [...new Set(rows.map((b) => b.entity.eid))]
    return after(
      graph.get(ids, [], { native: true }),
      (stored) =>
        after(
          graph.get(ids, [], { ...readOpts, patch: undefined, native: true }),
          (seen) => {
            let shown = new Set(seen.map((b) => b.entity.eid))
            let hidden = new Set(
              stored.map((b) => b.entity.eid).filter((id) => !shown.has(id)),
            )
            return graph.answer(
              rows.filter((b) => !hidden.has(b.entity.eid)),
              readOpts,
            )
          },
        ),
    )
  }
  let scopedNets = new Map<string, ReturnType<typeof net<Sub>>>()
  let network = (sub: Sub) => {
    if (sub.network) return sub.network
    if (
      sub.opts?.person === undefined &&
      !graph.scope(sub.opts).visibility
    ) return sub.network = sub.peer ? peerNet : durableNet
    let key = JSON.stringify([sub.peer, sub.opts ?? null])
    let found = scopedNets.get(key)
    if (!found) scopedNets.set(key, found = net<Sub>(graph.vocab))
    return sub.network = found
  }
  // The routed subscriptions on each network, so letting go of one asks only
  // its own network whether anyone still routes there. Scanning every held
  // subscription for each one dropped made a socket's close quadratic in its
  // watches: 3.8 s of CPU for one page on jeff/youtube-archive (T-4735).
  let routers = new Map<ReturnType<typeof net<Sub>>, Set<Sub>>()
  let routeOn = (sub: Sub, query: string | And, ids: Iterable<Eid>) => {
    let routing = network(sub)
    sub.routed = routing.add(sub, query, ids)
    let on = routers.get(routing)
    if (sub.routed) {
      if (!on) routers.set(routing, on = new Set())
      on.add(sub)
    } else on?.delete(sub)
    return sub.routed
  }
  let dropNetwork = (sub: Sub) => {
    let routing = network(sub)
    routing.drop(sub)
    sub.routed = false
    let on = routers.get(routing)
    on?.delete(sub)
    if (on?.size) return
    routers.delete(routing)
    for (let [key, found] of scopedNets) {
      if (found === routing) scopedNets.delete(key)
    }
  }
  let routable = (sub: Sub) =>
    !!sub.reads?.alone && !sub.reads.unseen && !sub.reads.far.size &&
    !sub.reads.via.size && !sub.plan?.reaches.length && sub.opts?.now == null
  let peerComp = (name: string) => syncOf(graph.vocab, name) == 'peers'
  let references = (sub: Sub) => {
    let vocab = sub.view?.vocab ?? graph.vocab
    return [...sub.want ?? vocab.all].some((name) =>
      vocab.props(name).some((prop) =>
        vocab.prop(name, prop)?.category == 'ref'
      )
    )
  }
  // Whether an answer can show a reference to `eid`: one its sent rows hold,
  // or any while its rows are still being read or are read from more than
  // its members (a view, a projection's peers, relayed values).
  let shows = (sub: Sub, eid: Eid) =>
    sub.loading || !!sub.view || !!sub.plan?.reaches.length || sub.peer ||
    [...sub.notes.targets.values()].some((to) => to.includes(eid))
  // Reference values depend on their targets' visibility, even when the
  // unchanged referring entity remains in a routed or retained answer. A
  // deleted target can only hide the references to it, so it moves only an
  // answer that shows one; a write to what the policy reads may also reveal
  // a reference the answer hides.
  // A write to an entity moves no reference a page is shown when no row
  // naming it is in the page's answer, such as the store's own queued work,
  // and the policy reads through none of the references that do.
  let unshown = (sub: Sub, b: Bundle) => {
    let by = naming.get(b), policy = sub.policy
    return !!by && !!policy?.linked && !policy.open.size && !policy.via.size &&
      !sub.loading && !sub.deferred && !sub.view &&
      ![...policy.links].some((l) => by.links.has(l)) &&
      ![...by.rows].some((eid) =>
        sub.notes.members.has(eid) || sub.riders.has(eid)
      )
  }
  let policyMoved = (sub: Sub, applied: Bundle[]) =>
    !!sub.policyDependencies?.length &&
      applied.some((b) =>
        dead(b) || sub.policyDependencies!.some((name) => name in b)
      ) || sub.policyRefs && sub.policy !== undefined &&
      (!sub.policy ||
        applied.some((b) =>
          !unshown(sub, b) &&
          (dead(b)
            ? shows(sub, b.entity.eid)
            : comps(b).some(([name]) =>
              sub.policy!.near.has(name) || sub.policy!.far.has(name) ||
              sub.policy!.via.has(name)
            ))
        ))
  // A crowd's every watch reads who may see an entity through its references,
  // and every create stamps what that reads. One read of what names the
  // entities a commit made, deleted or restamped spares each watch its own.
  // It only narrows the pass: without an answer every watch is asked.
  const ASKED = 64, NAMING = 16
  let refProps = graph.vocab.refProps()
  let referrers = (applied: Bundle[]): void | Promise<void> => {
    let names = new Set<string>()
    for (let mine of held.values()) {
      for (let { reads, policy } of mine.values()) {
        for (let c of reads?.far ?? []) names.add(c)
        for (let c of policy?.near ?? []) names.add(c)
        for (let c of policy?.far ?? []) names.add(c)
      }
    }
    if (!names.size) return
    let eids = [
      ...new Set(
        applied.filter((b) => dead(b) || comps(b).some(([c]) => names.has(c)))
          .map((b) => b.entity.eid),
      ),
    ]
    if (!eids.length || eids.length > ASKED) return
    // A row born in this commit reaches each watch by its own write.
    let born = new Set(
      applied.filter((b) => b.created).map((b) => b.entity.eid),
    )
    let most = born.size + NAMING
    let found = graph.read(
      and(
        or(...eids.map((eid) => refersTo(eid))),
        ...parse('.fields=entity.eid').clauses,
        atMost(most),
      ),
      { durable: true, native: true, unordered: true },
    )
    return after(found, (found) => {
      if (found.length >= most) return
      let ids = found.map((b) => b.entity.eid).filter((eid) => !born.has(eid))
      let rows = ids.length
        ? graph.get(ids, [...new Set(refProps.map(([comp]) => comp))], {
          native: true,
        })
        : []
      return after(rows, (rows) => {
        let by = new Map(
          eids.map((
            eid,
          ) => [eid, { links: new Set<string>(), rows: new Set<Eid>() }]),
        )
        let placed = new Set<Eid>()
        for (let [comp, prop] of refProps) {
          for (let row of rows) {
            let value = (row[comp] as Record<string, unknown> | undefined)
              ?.[prop]
            for (let to of [value].flat()) {
              let names = by.get(to as Eid)
              if (!names) continue
              names.links.add(`${comp}.${prop}`)
              names.rows.add(row.entity.eid)
              placed.add(row.entity.eid)
            }
          }
          if (!peerComp(comp)) continue
          for (let eid of eids) {
            for (let row of peers.referencing(comp, prop, [eid])) {
              by.get(eid)!.links.add(`${comp}.${prop}`)
              by.get(eid)!.rows.add(row.entity.eid)
            }
          }
        }
        // A row naming one in a way no property here shows.
        if (ids.some((eid) => !placed.has(eid))) return
        for (let b of applied) {
          let names = by.get(b.entity.eid)
          if (names) naming.set(b, names)
        }
      })
    })
  }
  // Policies read dependencies without changing what the caller selected or
  // requiring their private components on otherwise public members.
  // Dependency sets are read-only; their contents, not the reader, determine
  // whether a commit can affect the subscription.
  let interests = pool<Interest>(() => true)
  let internInterest = (i: Interest | null) =>
    i && interests(
      JSON.stringify(i, (_, value) =>
        value instanceof Set || value instanceof Map ? [...value] : value),
      i,
    )
  let dependencies = (reads: Interest | null, readOpts?: ReadOpts) =>
    internInterest(depending(reads, readOpts))
  let depending = (reads: Interest | null, readOpts?: ReadOpts) => {
    let visibility = graph.scope(readOpts).visibility
    let policies = [
      visibility?.entity,
      ...Object.values(visibility?.components ?? {}),
    ].filter((q): q is Query => q !== undefined)
    if (!reads || !policies.length) return reads
    let policy = interest(
      {
        kind: 'and',
        clauses: policies.map((q) => typeof q == 'string' ? parse(q) : q),
      },
      graph.vocab,
      graph.worn,
    )
    if (!policy) return null
    let via = new Map(reads.via), far = new Set([...reads.far, ...policy.far])
    let open = new Set([...reads.open, ...policy.open])
    for (let [comp, prop] of policy.via) {
      if (via.has(comp) && via.get(comp) != prop) {
        via.delete(comp)
        far.add(comp)
        open.add(comp)
      } else if (!far.has(comp)) via.set(comp, prop)
    }
    return {
      ...reads,
      near: new Set([...reads.near, ...policy.near]),
      far,
      via,
      links: new Set([...reads.links, ...policy.links]),
      open,
      linked: reads.linked && policy.linked,
      whole: reads.whole || policy.whole,
      alone: reads.alone && policy.alone,
      unseen: reads.unseen || policy.unseen,
    }
  }
  let pendingWork: Promise<void> | undefined
  let observers = new Set<(bundles: Bundle[]) => void | Promise<unknown>>()
  let observed: Bundle[] = []
  let observing = false
  let notify = (bundles: Bundle[]) => {
    if (!observers.size || !bundles.length) return
    observed.push(...bundles)
    if (observing) return
    observing = true
    let released = () => {
      // Registry work never awaits an observer: it may read this registry or
      // write through a graph hook that queues more registry work.
      if (pendingWork) return void pendingWork.then(released)
      observing = false
      let changes = coalesced(observed)
      observed = []
      for (let fn of observers) {
        try {
          let out = fn(changes)
          if (isPromise(out)) out.catch((err) => fault(err, 'peer observer'))
        } catch (err) {
          fault(err, 'peer observer')
        }
      }
    }
    queueMicrotask(released)
  }

  let ordered = <T>(fn: () => T | Promise<T>): T | Promise<T> => {
    let out = pendingWork ? pendingWork.then(fn) : fn()
    if (isPromise(out)) {
      let done = out.then(() => {}, () => {})
      pendingWork = done
      done.then(() => {
        if (pendingWork === done) pendingWork = undefined
      })
    }
    return out
  }
  // Saved peer edits belong to the writer, beyond subscription observation.
  let saves = saving<Sink>(base, (fn, ms) =>
    (opts.timer ?? ((fn, ms) => {
      let t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    }))(() => {
      let out = ordered(fn)
      if (isPromise(out)) out.catch((err) => fault(err, 'peer saving'))
    }, ms), (sink, err) => {
    fault(err, 'peer saving')
    sink({ id: '', refused: refusal(err) })
  }, opts.now)
  let saved = (bundles: Bundle[]) =>
    bundles.some((b) =>
      comps(b).some(([comp]) => saveOf(graph.vocab, comp) != null)
    )
  let relays = new Map<Sink, { bundles: Bundle[]; done: Promise<void> }>()
  let shared = new Map<string, Shared>()
  let opened = new Map<string, { joint: Joint<Projected>; rows: number }>()
  let aims = new Map<string, Query | Promise<Query>>()
  // Moving peer predicates can ask the same stored question. Keep that
  // answer across watches, including empty answers, until a commit moves it.
  let durableCandidates = new Map<string, {
    sub: Sub
    rows: Bundle[] | Promise<Bundle[]>
  }>()
  // The closed subscriptions keeping a shared answer, longest unasked first.
  let kept = new Map<string, Sub>()
  counted('watches', held, {
    held,
    shared,
    kept,
    opened,
    peerRows,
    backlinks,
    durableCandidates,
  }, holds)
  let keyOf = (sub: Sub) => JSON.stringify([sub.query, sub.opts ?? null])
  let unshare = (share: Shared) => {
    if (shared.get(share.key) === share) shared.delete(share.key)
    for (let s of share.users) {
      s.shared = undefined
      if (!s.kept) continue
      kept.delete(share.key)
      dropNetwork(s)
    }
    share.users.clear()
  }
  // A routed subscription that reads only what each entity holds, now and
  // later alike, takes up the answer others asking the same share, or starts
  // one for them when its own is small enough to hold.
  let join = (sub: Sub, ast: And, bundles: Bundle[]) => {
    if (
      sub.view || sub.peer || sub.agg || sub.plan || sub.reads?.via.size ||
      moving(ast)
    ) return
    let share = shared.get(keyOf(sub))
    if (!share) {
      if (bundles.length > HELD) return
      share = {
        key: keyOf(sub),
        rows: new Map(bundles.map((b) => [b.entity.eid, b])),
        users: new Set(),
      }
      shared.set(share.key, share)
    }
    for (let k of share.users) {
      if (!k.kept) continue
      share.users.delete(k)
      kept.delete(share.key)
      dropNetwork(k)
    }
    share.users.add(sub)
    sub.shared = share
  }
  // A subscription let go of, by its sink closing it or by a new one under
  // its id: the network lets go of it too, unless it is the last keeping a
  // shared answer, which it keeps current while the answer stays kept.
  let forget = (sub: Sub | undefined, keep = true) => {
    if (!sub) return
    sub.abort?.abort()
    sub.abort = undefined
    if (!sub.routed) return release(sub)
    let share = sub.shared
    share?.users.delete(sub)
    if (share && !share.users.size) {
      if (!keep) return unshare(share)
      sub.kept = true
      share.users.add(sub)
      kept.set(share.key, sub)
      let rows = 0, answers = 0
      for (let k of [...kept.values()].reverse()) {
        rows += k.shared!.rows.size
        answers++
        if (rows > KEPT || answers > (opts.keep ?? KEEP)) unshare(k.shared!)
      }
      return
    }
    dropNetwork(sub)
    release(sub)
  }

  // A subscription whose query is refused is closed, not kept: a query the
  // graph cannot answer would otherwise throw on every commit for the life of
  // the socket.
  let cut = (sub: Sub, err: unknown) => {
    if (held.get(sub.sink)?.get(sub.id) !== sub) return
    held.get(sub.sink)?.delete(sub.id)
    forget(sub, false)
    fault(err, 'subscription')
    try {
      opts.refused?.(err, sub.query)
    } catch (why) {
      fault(why, 'subscription refused')
    }
    sub.sink({ id: sub.id, refused: refusal(err) })
  }

  let seenAlike = pool<ReadonlySet<Eid>>((a, b) =>
    a.size == b.size && Array.from(a).every((eid) => b.has(eid))
  )
  let delivery = (
    sink: Sink,
    id: string,
    readOpts?: ReadOpts,
    raw = false,
  ): Sub['send'] => {
    let owner = () => held.get(sink)?.get(id)
    let sub: Sub | undefined
    let sendPublished: Sink = (frame) => {
      sub ??= owner()
      if (sub && owner() !== sub) return
      let out: Frame = { ...frame }
      if (says(frame)) {
        out.revision = rev
        if (sub?.said !== undefined) out.since = sub.said
        if (sub) sub.said = rev
      }
      for (let key of ['bundles', 'peers', 'relay'] as const) {
        if (frame[key]) out[key] = published(graph.vocab, frame[key])
      }
      for (let key of ['coverage', 'peerCoverage'] as const) {
        if (!frame[key]) continue
        out[key] = Object.fromEntries(
          Object.entries(frame[key]).map(([eid, coverage]) => [
            eid,
            coverage === true ? true : Object.fromEntries(
              Object.entries(coverage).filter(([comp]) =>
                syncOf(graph.vocab, comp) != 'none'
              ),
            ),
          ]),
        )
      }
      if (frame.transient) {
        out.transient = frame.transient.filter((f) =>
          syncOf(graph.vocab, f.component) != 'none'
        )
      }
      return sink(out)
    }
    if (!graph.rewrites(readOpts) && !screens(readOpts)) return sendPublished
    let seen: ReadonlySet<Eid> = new Set()
    let riders: Set<Eid> | undefined
    let patchOpts = { ...readOpts, patch: true }
    let waiting: Promise<void> | undefined
    // A stored subscription's own rows were read under this reader's scopes,
    // by its query or by the routing that screens a commit's rows for its
    // network (`routeAll`), so a scope's hooks pass them as screened, and the
    // coverage naming those same entities with them. What peers relay, what
    // a raw feed carries and what a view assembles were not.
    let screened = (key: 'bundles' | 'peers' | 'relay') =>
      key == 'bundles' && !raw && !!sub && !sub.view && !sub.peer
    let send = (frame: Frame) => {
      let rewritten: Frame = { ...frame }
      return after(
        over(['bundles', 'peers', 'relay'] as const, (key) => {
          let bundles = frame[key]
          if (!bundles) return
          return after(
            screen(
              published(graph.vocab, bundles),
              key == 'relay' || raw && key == 'bundles' ? patchOpts : readOpts,
              screened(key),
            ),
            (out) => {
              rewritten[key] = raw && key == 'bundles'
                ? out.filter((b) => !dead(b) || seen.has(b.entity.eid))
                : out
            },
          )
        }),
        () =>
          after(
            over(['coverage', 'peerCoverage'] as const, (key) => {
              let coverage = frame[key]
              if (!coverage) return
              let whole = Object.keys(coverage).filter((eid) =>
                coverage[eid] === true
              )
              let got = whole.length
                ? graph.get(whole, undefined, readOpts)
                : []
              return after(got, (held) => {
                let rows: Bundle[] = Object.entries(coverage).flatMap(
                  ([eid, scope]) => {
                    if (scope === true) {
                      return held.filter((b) => b.entity.eid == eid)
                    }
                    return [{
                      entity: { eid },
                      ...Object.fromEntries(
                        Object.entries(scope).map((
                          [comp, props],
                        ) => [
                          comp,
                          props === true
                            ? {}
                            : Object.fromEntries(props.map((p) => [p, null])),
                        ]),
                      ),
                    }]
                  },
                )
                return after(
                  screen(
                    published(graph.vocab, rows),
                    readOpts,
                    key == 'coverage' && screened('bundles'),
                  ),
                  (out) => {
                    rewritten[key] = Object.fromEntries(
                      out.map((
                        row,
                      ) => [
                        row.entity.eid,
                        Object.fromEntries(
                          comps(row).map(([name, props]) => {
                            let original = coverage[row.entity.eid]
                            let fields = props && typeof props == 'object'
                              ? Object.keys(props)
                              : []
                            return [
                              name,
                              original === true || original[name] === true ||
                                !fields.length
                                ? true
                                : fields,
                            ]
                          }),
                        ),
                      ]),
                    )
                  },
                )
              })
            }),
            () => {
              // The set records what was actually sent after rewriting, not
              // what the query matched. Equal audiences can share it, but
              // never change it in place or use another reader's answer.
              let current: Set<Eid> | undefined
              let edit = () => current ??= new Set(seen)
              for (let rows of [rewritten.bundles, rewritten.relay]) {
                for (let b of rows ?? []) {
                  if (!seen.has(b.entity.eid)) edit().add(b.entity.eid)
                }
              }
              let visible = (eid: Eid) => (current ?? seen).has(eid)
              for (let b of rewritten.peers ?? []) {
                ;(riders ??= new Set()).add(
                  b.entity.eid,
                )
              }
              if (frame.gone) rewritten.gone = frame.gone.filter(visible)
              if (frame.peerGone) {
                rewritten.peerGone = frame.peerGone.filter((eid) =>
                  riders?.has(eid)
                )
              }
              if (frame.transientReset) {
                rewritten.transientReset = frame.transientReset.filter(visible)
              }
              for (let eid of rewritten.gone ?? []) edit().delete(eid)
              if (current) {seen = sub?.raw
                  ? current
                  : seenAlike(sub?.query ?? id, current)}
              for (let eid of rewritten.peerGone ?? []) riders?.delete(eid)
              if (!frame.transient?.length) return sendPublished(rewritten)
              let rows: Bundle[] = frame.transient.map((f) => ({
                entity: { eid: f.entity },
                [f.component]: { [f.property]: null },
              }))
              return after(screen(rows, patchOpts), (visible) => {
                rewritten.transient = frame.transient!.filter((f) =>
                  visible.some((b) =>
                    b.entity.eid == f.entity && b[f.component] &&
                    f.property in (b[f.component] as Record<string, unknown>)
                  )
                )
                return sendPublished(rewritten)
              })
            },
          ),
      )
    }
    return (frame) => {
      sub ??= owner()
      let fail = (err: unknown) => {
        if (sub) cut(sub, err)
      }
      try {
        let out = waiting ? waiting.then(() => send(frame)) : send(frame)
        if (isPromise(out)) {
          let pending = out.catch(fail)
          waiting = pending
          pending.then(() => {
            if (waiting === pending) waiting = undefined
          })
          return pending
        }
      } catch (err) {
        fail(err)
      }
    }
  }

  let attempt = (sub: Sub, fn: () => void | Promise<void>) => {
    if (!sub.kept && held.get(sub.sink)?.get(sub.id) !== sub) return
    try {
      let out = fn()
      return isPromise(out) ? out.catch((err) => cut(sub, err)) : out
    } catch (err) {
      cut(sub, err)
    }
  }

  // Watches over the same rows note the same things of them: one copy each.
  let fieldsAlike = pool<ReadonlySet<string>>()
  let targetsAlike = pool<readonly Eid[]>()
  let openedAlike = pool<Bundle>()
  let settle = settling()
  const rememberFields = (sub: Sub, bundles: Bundle[], gone: Eid[] = []) => {
    let vocab = sub.view?.vocab ?? graph.vocab
    let notes = bundles.length || gone.length ? own(sub) : sub.notes
    for (let eid of gone) {
      notes.fields.delete(eid)
      notes.targets.delete(eid)
    }
    for (const b of bundles) {
      let to: Eid[] = []
      let fields = new Set<string>()
      for (let comp of Object.keys(b)) {
        let value = b[comp]
        if (!value || typeof value != 'object') continue
        for (let [prop, v] of Object.entries(value)) {
          fields.add(comp + '.' + prop)
          if (reserved(comp) || vocab.prop(comp, prop)?.category != 'ref') {
            continue
          }
          for (let e of [v].flat()) if (typeof e == 'string') to.push(e)
        }
      }
      let { eid } = b.entity
      if (to.length) notes.targets.set(eid, targetsAlike(eid, to))
      else notes.targets.delete(eid)
      notes.fields.set(eid, fieldsAlike([...fields].join(), fields))
    }
    settle(sub)
  }
  const visible = (sub: Sub, f: TransientFrame) =>
    sub.notes.members.has(f.entity) &&
    sub.notes.fields.get(f.entity)?.has(f.component + '.' + f.property)

  let reading = (sub: Sub, signal = sub.abort?.signal) => ({
    ...sub.opts,
    signal,
  })

  // What a subscription's query answers now. A projection whose paths reach
  // other entities is read as its rows (@yaks/graph `project`), which tell the
  // entities it selects from the ones they reach; any other query is the
  // graph's read, the same answer `/query` gives.
  // Under the subscription's own signal, or one it shares with others.
  let ask = (sub: Sub, q: string, signal?: AbortSignal): Answer =>
    asking(sub.asker, () => asked(sub, q, signal))
  let asked = (sub: Sub, q: string, signal?: AbortSignal): Answer =>
    sub.view
      ? viewed(sub.view, reading(sub, signal))
      : sub.plan?.reaches.length
      ? project(graph, sub.plan, {
        ...reading(sub, signal),
        durable: true,
        native: true,
      })
      : after(windowRows(sub, q, signal), answered)
  let windowRows = (sub: Sub, q: string, signal?: AbortSignal) => {
    let query = queryOf(sub, q)
    let optsForRead = {
      ...reading(sub, signal),
      durable: true,
      native: !!sub.ast || graph.rewrites(sub.opts) || sub.opts?.native,
    }
    let read = (query: Taken) => graph.read(query, optsForRead)
    return opts.readWindow
      ? opts.readWindow(query, read, optsForRead.signal)
      : read(query)
  }

  // The bundles a frame carries, and what each covers where a projection
  // narrowed them, so a replica clears only a property the projection named.
  // A projection that reaches sends its riders whole each time, and names the
  // ones no path reaches any more.
  let framed = (
    sub: Sub,
    bundles: Bundle[],
    { reached, covers }: Projected = answered([]),
    initial = false,
  ): Partial<Frame> => {
    // Current held values outrun saved snapshots. New replicas initialize
    // from the saved value; subsequent updates carry the live one when held.
    if (!initial && !sub.view) {
      let latest = (b: Bundle) => {
        let out = { ...b }
        let held = peers.values([b.entity.eid])[0]
        for (let [comp, patch] of held ? comps(held) : []) {
          if (saveOf(graph.vocab, comp) != null) out[comp] = patch
        }
        return out
      }
      bundles = bundles.map((b) => sub.cut(latest(b)))
      reached = reached.map((b) => {
        let out = latest(b), coverage = covers.get(b.entity.eid)
        if (!coverage) return b
        return {
          entity: out.entity,
          ...Object.fromEntries(
            Object.entries(coverage).flatMap(([comp, props]) => {
              let value = out[comp] as Record<string, unknown> | undefined
              return value
                ? [[
                  comp,
                  Object.fromEntries(
                    props.filter((p) => p in value).map((p) => [p, value[p]]),
                  ),
                ]]
                : []
            }),
          ),
        }
      })
    }
    let p = sub.plan
    if (!p) {
      // A component-selected answer knows whole components, not the entity.
      // Include absent requested components so snapshots clear stale values.
      if (sub.want == null) return { bundles }
      let scope: Coverage = Object.fromEntries(
        [...sub.want].map((comp) => [comp, true]),
      )
      return { bundles, coverage: covering(bundles, () => scope) }
    }
    let own = { bundles, coverage: covering(bundles, () => p.own) }
    if (!p.reaches.length) return own
    let now = new Set(reached.map((b) => b.entity.eid))
    let peerGone = [...sub.riders].filter((eid) => !now.has(eid))
    sub.riders = now
    return {
      ...own,
      peers: reached,
      peerCoverage: covering(reached, (eid) => covers.get(eid)!),
      ...peerGone.length ? { peerGone } : {},
    }
  }

  // A path no component declares (`.kind`) may be anything: it drifts.
  let moving = (ast: And): boolean =>
    drifts(ast, (c) => {
      let leaf = graph.vocab.aim(c.path.join('.'), bare(c)).at(-1)
      return leaf && graph.vocab.prop(leaf.comp, leaf.prop)?.scalar
    })

  let windowed = (ast: And) => {
    let { limit, after } = windowOf(ast)
    return limit != null || after != null
  }

  let parallel = <T>(items: T[], run: (item: T) => void | Promise<void>) => {
    let work = items.map(run).filter(isPromise)
    if (work.length) return Promise.all(work).then(() => {})
  }

  // What an opening read, shared by every opening of the same query under the
  // same options while the store and its words stand as they were: the
  // sockets of one reader restoring the same watches on a wake, and the
  // pages that open them one message at a time, read each answer once.
  // A commit lets them all go (`advance`), and an answer joined while its read
  // is still running is cancelled only once every opening joined has let go.
  // Settled answers are kept up to OPENED rows between them. A registry that
  // learns of commits from the store's token may not have heard of one yet,
  // so it keeps none past its read.
  // Each reader's answer is its own, but the rows readers see alike are one
  // copy between them: a crowd of guests opens the same world.
  let alike = (answer: Projected): Projected => ({
    ...answer,
    found: answer.found.map((b) =>
      openedAlike(b.entity.eid + ' ' + Object.keys(b).join(), b)
    ),
  })
  let opening = (sub: Sub, read: (signal: AbortSignal) => Answer): Answer => {
    let key = keyOf(sub)
    let held = opened.get(key)
    if (held && !held.joint.cancelled.aborted) {
      opened.delete(key)
      opened.set(key, held)
    } else {
      let joint = jointly((signal) => after(read(signal), alike))
      let entry = held = { joint, rows: 0 }
      opened.set(key, entry)
      let release = () => {
        if (opened.get(key) === entry) opened.delete(key)
      }
      let keep = (answer: Projected) => {
        if (opts.revision) return release()
        entry.rows = 1 + answer.found.length + answer.reached.length
        if (entry.rows > OPENED) return release()
        let rows = 0
        for (let o of opened.values()) rows += o.rows
        // Past the bound, the latest asked before this one go first: openings
        // that come round in the same order again (each socket's page asking
        // its watches in turn) find the earlier answers still here, and the
        // one just read is kept for the openings asking it next.
        for (let [k, o] of [...opened].reverse()) {
          if (rows <= OPENED) break
          if (o === entry) continue
          opened.delete(k)
          rows -= o.rows
        }
      }
      if (isPromise(joint.value)) joint.value.then(keep, release)
      else keep(joint.value)
    }
    held.joint.share(sub.abort?.signal)
    return held.joint.value
  }

  // The query an opening asks once the graph has said what its words name
  // (an `.after` anchor, a reader's rewrites), the same for every opening of
  // it under the same options until a commit (`advance`), as `opening` keeps
  // its answer.
  let aimed = (sub: Sub, ask: () => Query | Promise<Query>) => {
    if (opts.revision) return ask()
    let key = keyOf(sub)
    let held = aims.get(key)
    if (!held) {
      if (aims.size >= KEEP) aims.delete(aims.keys().next().value!)
      aims.set(key, held = ask())
      if (isPromise(held)) held.catch(() => aims.delete(key))
    }
    return held
  }

  // Only completed answers are shared: pending work still belongs to the
  // opening that may cancel it.
  let cache = <T>(
    map: Map<string, T | Promise<T>> | undefined,
    key: string,
    value: T | Promise<T>,
  ) => {
    if (!map) return
    if (isPromise(value)) value.then((v) => map.set(key, v), () => {})
    else map.set(key, value)
  }

  // A slow opening owns only its own read; a replaced or closed opening owes
  // no answer. One a commit crossed still answers with what it read, and is
  // then read again in turn, as a live answer a commit invalidates is: an
  // answer the box's commits move faster than it can be read would otherwise
  // be read again for as long as they keep coming, and its page never hears it.
  let initial = <T>(
    sub: Sub,
    value: T,
    use: (value: T) => void | Promise<void>,
  ): void | Promise<void> => {
    if (held.get(sub.sink)?.get(sub.id) !== sub) return
    let crossed = sub.dirty
    sub.dirty = false
    sub.loading = false
    let sent = use(value)
    if (crossed && isPromise(sent)) sent.then(() => caughtUp(sub), () => {})
    else if (crossed) caughtUp(sub)
    return sent
  }

  // Not awaited by the opening: it is ordered work, and an opening may be
  // part of ordered work itself (`resync`).
  let caughtUp = (sub: Sub) => {
    let out = ordered(() => attempt(sub, () => reread(sub, ask)))
    if (isPromise(out)) out.catch((err) => fault(err, 'subscription catch-up'))
  }

  let open = (
    sink: Sink,
    id: string,
    query: Ask,
    readOpts?: ReadOpts,
    answers?: Map<string, Reduced | Promise<Reduced>>,
    deferStatic = false,
    reset = false,
  ): void | Promise<void> => {
    flush()
    let mine = held.get(sink) ?? new Map<string, Sub>()
    held.set(sink, mine)
    let line = query === true ? '' : query
    let options = readOpts
    let abort = new AbortController()
    readOpts = { ...readOpts, signal: abort.signal }
    let visibility = graph.scope(readOpts).visibility
    let sub: Sub = {
      abort,
      policyDependencies: visibility?.dependencies,
      loading: query !== true,
      policy: visibility?.entity === undefined
        ? undefined
        : internInterest(interest(
          typeof visibility.entity == 'string'
            ? parse(visibility.entity)
            : visibility.entity,
          graph.vocab,
          graph.worn,
        )),
      id,
      sink,
      raw: query === true,
      query: line,
      opts: options,
      asker: asker(),
      send: delivery(sink, id, readOpts, query === true),
      notes: blank(),
      routed: false,
      peer: false,
      cut: whole,
      riders: new Set(),
    }
    let deliver = sub.send
    sub.send = (frame) =>
      held.get(sink)?.get(id) === sub ? deliver(frame) : undefined
    forget(mine.get(id))
    mine.set(id, sub)
    // a raw feed carries whole transactions, not a membership set
    if (sub.raw) return
    return attempt(sub, () => {
      // Parsed here, before the network is asked, so a query that cannot be
      // parsed is refused rather than quietly demoted to a subscription that
      // runs it again on every commit forever.
      return after(graph.view(line, readOpts), (view) => {
        if (view) {
          sub.view = view
          sub.ast = view.original
          sub.window = windowed(view.original)
          sub.reads = dependencies(
            interest(view.original, view.vocab, graph.worn),
            readOpts,
          )
          sub.peer = view.dependencies?.some(peerComp) ?? false
          sub.agg = aggregate(view.original)
          sub.want = named(view.vocab, view.original)
          sub.plan = projection(view.vocab, view.original)
          sub.cut = sub.plan?.cut ?? only(sub.want)
          sub.policyRefs = references(sub)
          // The view already speaks the caller's words.
          let deliver = delivery(sink, id, { ...readOpts, native: true })
          sub.send = (frame) =>
            held.get(sink)?.get(id) === sub ? deliver(frame) : undefined
          if (sub.agg) return tell(sub, true, answers)
          let loaded = opening(
            sub,
            (signal) => viewed(view, { ...readOpts, signal }),
          )
          return after(loaded, (answer) =>
            initial(sub, answer, (answer) => {
              for (let b of answer.found) own(sub).members.add(b.entity.eid)
              rememberFields(sub, answer.found)
              return sub.send({
                id,
                ...framed(sub, answer.found, answer, true),
                ...reset ? { reset: true } : {},
              })
            }))
        }
        let parsed = parse(line)
        return after(
          graph.rewrites(readOpts) ||
            parsed.clauses.some((c) => c.kind == 'after')
            ? aimed(sub, () => graph.ask(line, readOpts))
            : line,
          (q) => {
            let ast = typeof q == 'string' ? parsed : q
            if (typeof q != 'string') sub.ast = ast
            sub.window = windowed(ast)
            let asks = interest(ast, graph.vocab, graph.worn)
            sub.alone = !!asks?.alone && !asks.whole
            sub.reads = dependencies(asks, readOpts)
            let plan = peerPlan(ast, graph.vocab)
            sub.peer = plan.peers
            sub.durable = plan.durable
            sub.ref = plan.ref
            sub.agg = aggregate(ast)
            sub.want = named(graph.vocab, ast, q !== line)
            sub.plan = projection(graph.vocab, ast)
            sub.cut = sub.plan?.cut ?? only(sub.want)
            sub.policyRefs = references(sub)
            if (
              deferStatic && !sub.peer && sub.reads && !sub.reads.unseen &&
              sub.opts?.now == null && !sub.agg &&
              !moving(ast) &&
              [...sub.reads.near, ...sub.reads.far, ...sub.reads.via.keys()]
                .every((c) => syncOf(graph.vocab, c) != 'peers')
            ) {
              sub.deferred = true
              sub.loading = false
              return
            }
            if (sub.agg) return tell(sub, true, answers)
            if (sub.peer && sub.plan?.reaches.length) {
              throw new Refused(
                'a projection through a reference is not read over relayed values',
              )
            }
            let share = shared.get(keyOf(sub))
            let loaded = share
              ? answered([...share.rows.values()])
              : sub.peer
              ? after(read(sub), answered)
              : opening(sub, (signal) => ask(sub, line, signal))
            return after(loaded, (answer) =>
              initial(sub, answer, (answer) => {
                let bundles = answer.found
                for (let b of bundles) own(sub).members.add(b.entity.eid)
                // A query over a computed component is never routed: the entities it
                // selects move without a bundle that names them (./interest.ts). Nor
                // is a projection that reaches: what it reaches moves without the
                // entities it selects moving.
                if (
                  held.get(sink)?.get(id) === sub && routable(sub)
                ) {
                  routeOn(sub, ast, sub.notes.members)
                  if (sub.routed) join(sub, ast, bundles)
                }
                rememberFields(sub, bundles)
                const snapshots = live.snapshots().filter((f) =>
                  visible(sub, f)
                )
                // The relayed values other connections already hold for this set, so
                // a subscriber that arrives late still sees the cursors that were
                // there before it.
                let now = peers.snapshot(
                  sink,
                  (eid) => sub.notes.members.has(eid),
                )
                return sub.send({
                  id,
                  ...framed(sub, bundles, answer, true),
                  ...reset ? { reset: true } : {},
                  transientReset: bundles.map((b) => b.entity.eid),
                  ...snapshots.length ? { transient: snapshots } : {},
                  ...now.length ? { relay: now } : {},
                })
              }))
          },
        )
      })
    })
  }

  // An aggregate's answer, sent when it is new: always on open, and after a
  // commit only when the value moved. A count or a tally is a question about
  // the whole set, so it is asked again after every commit.
  let tell = (
    sub: Sub,
    first = false,
    answers?: Map<string, Reduced | Promise<Reduced>>,
  ): void | Promise<void> => {
    let key = sub.opts ? JSON.stringify([sub.query, sub.opts]) : sub.query
    let value = answers?.get(key)
    if (!value) {
      value = sub.view
        ? after(
          viewValues(sub.view, reading(sub)),
          (bundles) =>
            reduced(
              sub.agg!,
              matchRows(sub.view!.original, sub.view!.vocab, sub.opts)(bundles),
            ),
        )
        : after(
          sub.peer
            ? after(
              source(sub),
              (bundles) =>
                matchRows(queryOf(sub), graph.vocab, sub.opts)(bundles),
            )
            : graph.rows(queryOf(sub), {
              ...reading(sub),
              durable: true,
              native: !!sub.ast || graph.rewrites(sub.opts) || sub.opts?.native,
            }),
          (rows) => reduced(sub.agg!, rows),
        )
      cache(answers, key, value)
    }
    let send = (value: Reduced) => {
      let answer = JSON.stringify(value)
      if (!first && answer == sub.answer) {
        return
      }
      sub.answer = answer
      return sub.send({ id: sub.id, ...value })
    }
    return after(
      value,
      (value) => first ? initial(sub, value, send) : send(value),
    )
  }

  // What a commit did to one routed subscription, sent cut to what the query
  // names.
  let send = (sub: Sub, moved?: Moved) => {
    if (!moved) return
    let { bundles, joined, gone } = moved
    let share = sub.shared
    if (share) {
      for (let b of bundles) share.rows.set(b.entity.eid, b)
      for (let eid of gone) share.rows.delete(eid)
      if (share.rows.size > HELD) unshare(share)
    }
    if (sub.kept) return
    rememberFields(sub, bundles, gone)
    if (bundles.length || gone.length) {
      sub.whole = undefined
      return sub.send({
        id: sub.id,
        ...framed(sub, bundles),
        gone,
        ...hail(sub, joined),
      })
    }
  }

  // What the peers are already saying about entities that just joined a set,
  // as a subscription that opens is told it: a writer relays a value when it
  // changes, so one relayed before its entity joined would otherwise not be
  // heard again until it moved.
  let hail = (sub: Sub, joined: Eid[]): { relay?: Bundle[] } => {
    if (!joined.length || sub.view) return {}
    let fresh = new Set(joined)
    let now = peers.snapshot(sub.sink, (eid) => fresh.has(eid))
    return now.length ? { relay: now } : {}
  }

  // A whole answer asked again is often the one the page already holds: a
  // ranking or a window is read again for a write that turns out to move
  // nothing. Says whether it is, and remembers this one where it is not.
  let unmoved = (sub: Sub, frame: Partial<Frame>, gone: Eid[]): boolean => {
    // A scoped reader's frame is rewritten as it is sent, so an equal frame
    // here may not reach the page equal.
    if (graph.rewrites(sub.opts)) return false
    let said = sha256(stringify(frame))
    if (said == sub.whole && !gone.length) return true
    sub.whole = said
    return false
  }

  // A refresh runs against the affected entities where it can locate them.
  // A limit, order or unlocated dependency still needs the whole answer, and
  // so does a projection that reaches: what it reaches is the whole answer's.
  let push = (
    sub: Sub,
    scope?: Set<Eid>,
    load: (sub: Sub, q: string) => Answer = ask,
    prepared?: Bundle[] | Promise<Bundle[]>,
    joinsOnly = false,
  ) => {
    if (sub.agg) return tell(sub)
    if (sub.plan?.reaches.length) scope = undefined
    let query = scope
      ? sub.query + '&.entity.eid=' + [...scope].join(',')
      : sub.query
    let loaded = sub.view
      ? viewed(sub.view, reading(sub))
      : sub.peer
      ? after(read(sub, scope, prepared), answered)
      : load(sub, query)
    return after(loaded, (answer) => {
      let set = answer.found
      let ids = new Set(set.map((b) => b.entity.eid))
      let gone = [...(scope ?? sub.notes.members)].filter((e) =>
        sub.notes.members.has(e) && !ids.has(e)
      )
      // An entity can join without being touched: a hop or a computed
      // property moved it from the far side.
      let joined = [...ids].filter((e) => !sub.notes.members.has(e))
      if (scope) {
        for (let e of gone) own(sub).members.delete(e)
        for (let e of ids) own(sub).members.add(e)
      } else own(sub).members = ids
      if (sub.routed) network(sub).add(sub, queryOf(sub), sub.notes.members)
      // A far peer movement changes membership, not stored answer rows.
      // Existing members need no second copy of their unchanged row.
      let changed = joinsOnly
        ? set.filter((b) => joined.includes(b.entity.eid))
        : set
      rememberFields(sub, changed, gone)
      let frame = framed(sub, changed, answer)
      if (changed.length || gone.length || frame.peerGone) {
        if (scope || joinsOnly) sub.whole = undefined
        else if (unmoved(sub, frame, gone)) return
        return sub.send({
          id: sub.id,
          ...frame,
          ...sub.window && !scope && !joinsOnly ? { reset: true } : {},
          gone,
          ...hail(sub, joined),
        })
      }
    })
  }

  // One pass over the transactions that committed since the last: each one
  // to the raw feeds, then all of them at once to the queries.
  let fanout = (txs: Bundle[][]) => {
    let target = opts.activity ?? base
    let c = peek(target)
    if (!c) return commitNow(txs)
    // Refreshes can run after the writer has already answered. The box host
    // treats a missing/completed parent as an independent request; a Store
    // still recording that write keeps this pass in its existing tree.
    return scope(undefined, () =>
      during(
        c.begin({
          kind: 'request',
          name: 'ws refresh',
          package: '@yaks/api',
          parent: parent(target, txs[0]),
        }),
        () =>
          during(
            c.begin({
              kind: 'fanout',
              name: 'subscriptions',
              package: '@yaks/api',
            }),
            () => commitNow(txs),
            'ok',
            () => ({
              transactions: txs.length,
              bundles: txs.reduce((n, b) => n + b.length, 0),
              subscriptions: all().length,
            }),
          ),
      ))
  }

  // A live answer asked again whole, and what moved sent: the set as it now
  // stands, what left it and what joined.
  let reread = (
    s: Sub,
    load: (s: Sub, q: string) => Answer,
  ): void | Promise<void> => {
    // An answer asked again whole is no longer one kept current.
    if (s.shared) unshare(s.shared)
    if (s.kept) return
    let reset = s.deferred
    if (s.agg) return tell(s)
    let loaded = s.view
      ? viewed(s.view, reading(s))
      : s.peer
      ? after(read(s), answered)
      : load(s, s.query)
    return after(loaded, (answer) => {
      s.deferred = false
      let set = answer.found
      let ids = new Set(set.map((b) => b.entity.eid))
      let gone = [...s.notes.members].filter((id) => !ids.has(id))
      let joined = [...ids].filter((id) => !s.notes.members.has(id))
      own(s).members = ids
      if (
        reset && routable(s)
      ) routeOn(s, queryOf(s), ids)
      else if (s.routed) network(s).add(s, queryOf(s), ids)
      if (s.routed) join(s, s.ast ?? parse(s.query), set)
      rememberFields(s, set, gone)
      let frame = framed(s, set, answer)
      if (unmoved(s, frame, gone) && !reset) return
      return s.send({
        id: s.id,
        ...frame,
        ...reset || s.window ? { reset: true } : {},
        gone,
        ...hail(s, joined),
      })
    })
  }

  let commitNow = (txs: Bundle[][]) => {
    if (ending.signal.aborted) return
    flush()
    let applied = txs.flat()
    if (backlinks.size) {
      let wrote = new Set(applied.map((b) => b.entity.eid))
      let named = new Set(applied.flatMap((b) => Object.keys(b)))
      for (let [key, link] of backlinks) {
        if (
          named.has(link.comp) || link.rows.some((b) => wrote.has(b.entity.eid))
        ) backlinks.delete(key)
      }
    }
    for (let [key, held] of durableCandidates) {
      if (
        opts.invalidate || policyMoved(held.sub, applied) ||
        applied.some((b) => notices(held.sub, b))
      ) durableCandidates.delete(key)
    }
    let subs = all()
    // A raw feed sends each transaction to a client, and this hook is handed
    // what the phases passed to each other — one patch each, with the `$`
    // keys still on them. So it is composed here, the same way `apply()`
    // composes what it returns: a subscriber receives exactly what the writer
    // did.
    let raw = subs.filter((s) => s.raw)
    for (let tx of raw.length ? txs : []) {
      let bundles = composed(tx)
      for (let s of raw) s.send({ id: s.id, bundles })
    }
    let queries = [...subs.filter((s) => !s.raw), ...kept.values()]
    let invalidated = new Set(
      queries.filter((s) =>
        s.deferred && applied.some((b) => notices(s, b)) ||
        policyMoved(s, applied) ||
        opts.invalidate?.(s.query, applied) ||
        s.view && applied.some((b) =>
            dead(b) ||
            !s.view!.dependencies || comps(b).some(([comp]) =>
              s.view!.dependencies!.includes(comp)
            )
          )
      ),
    )
    for (let s of invalidated) {
      if (!s.policyDependencies?.length) continue
      let visibility = graph.scope(s.opts).visibility
      let query = visibility?.entity
      s.policy = query === undefined ? undefined : internInterest(interest(
        typeof query == 'string' ? parse(query) : query,
        graph.vocab,
        graph.worn,
      ))
      s.reads = dependencies(
        interest(parse(s.query), graph.vocab, graph.worn),
        s.opts,
      )
    }
    let noticedBy = new Map<Sub, Set<Eid>>()
    let noticed = new Set<Eid>()
    for (let s of queries) {
      let ids = new Set<Eid>()
      for (let b of applied) {
        if (!notices(s, b)) continue
        ids.add(b.entity.eid)
        noticed.add(b.entity.eid)
      }
      noticedBy.set(s, ids)
    }
    let relevant = new Set(
      queries.filter((s) => invalidated.has(s) || noticedBy.get(s)!.size),
    )
    for (let s of relevant) if (s.peer) s.candidates = undefined
    let touched = [
      ...new Set(
        applied.filter((b) =>
          peerRows.has(b.entity.eid) || invalidated.size ||
          noticed.has(b.entity.eid)
        ).map((b) => b.entity.eid),
      ),
    ]
    if (!relevant.size && !touched.length) return
    // One read for every subscription asking the same thing in this pass,
    // owned by all of them: a socket that drops mid-pass cancels no answer
    // another page is waiting on.
    let reads = new Map<string, Joint<Projected>>()
    let load = (s: Sub, q: string) => {
      let key = s.opts ? JSON.stringify([q, s.opts]) : q
      let got = reads.get(key)
      if (!got || got.cancelled.aborted) {
        reads.set(key, got = jointly((signal) => ask(s, q, signal)))
      }
      got.share(s.abort?.signal)
      return got.value
    }
    let names = touched.some((eid) => peerRows.has(eid))
      ? undefined
      : components(queries)
    return after(graph.get(touched, names, { native: true }), (now) => {
      let changed = new Map(now.map((b) => [b.entity.eid, b]))
      for (let eid of touched) {
        if (peerRows.has(eid)) {
          let row = changed.get(eid)
          peerRows.set(eid, row ? lasting(row) : null)
        }
      }
      if (!queries.length) return
      // Only an answer the network could not route asks what each patch named.
      let touching: Touch | undefined
      let touch = () => touching ??= touches(applied, now)
      // The touched entities a query selects before any reader's policy, found
      // once for every reader asking it. `undefined` is a query only storage
      // can answer.
      let picks = new Map<string, Set<Eid> | undefined>()
      let picked = (s: Sub) => {
        if (!s.alone || s.peer || s.view || s.opts?.now != null) return
        if (!picks.has(s.query)) {
          let ids: Set<Eid> | undefined
          try {
            ids = new Set(
              matcher(queryOf(s), graph.vocab)(now).map((b) => b.entity.eid),
            )
          } catch { /* storage answers it */ }
          picks.set(s.query, ids)
        }
        return picks.get(s.query)
      }
      return after(routeAll(() => now, touched, false), (durable) =>
        after(
          routeAll(
            () => overlay(now.map(stored), peers.values(touched)),
            touched,
            true,
          ),
          (peer) => {
            let routing = new Map([...durable, ...peer])
            return after(
              over(queries, (s) =>
                attempt(s, () => {
                  if (!relevant.has(s)) return
                  if (invalidated.has(s)) return reread(s, load)
                  if (s.routed && !s.reads?.via.size) {
                    let moved = routing.get(s)
                    if (moved) {
                      let joined = new Set(moved.joined)
                      moved.bundles = moved.bundles.filter((b) =>
                        joined.has(b.entity.eid) ||
                        noticedBy.get(s)!.has(b.entity.eid)
                      )
                    }
                    return send(s, moved)
                  }
                  // An ordered window can change only at the named local rows.
                  // Re-select its existing members plus those rows, not every old
                  // entry. A missing replacement (delete/filter exit) falls back to
                  // the full query, since an unseen row may fill the window then.
                  let ast = s.ast ?? parse(s.query)
                  let limit = ast.clauses.find((c) => c.kind == 'limit')
                  if (
                    limit?.kind == 'limit' && !s.peer && !s.view && !s.agg &&
                    s.reads && !s.reads.unseen && !s.reads.far.size &&
                    !s.reads.via.size && s.reads.own.length &&
                    !ast.clauses.some((c) => c.kind == 'after') &&
                    (s.notes.members.size < limit.n ||
                      ![...noticedBy.get(s)!].some((id) =>
                        s.notes.members.has(id)
                      ))
                  ) {
                    let local = affected(
                      { ...s, reads: { ...s.reads, whole: false } },
                      touch(),
                      noticedBy.get(s)!,
                      peerComp,
                    )
                    if (local === undefined) return
                    if (local) {
                      if (
                        s.notes.members.size < limit.n &&
                        local.size == 1 &&
                        [...s.notes.members].every((id) => local.has(id)) &&
                        !s.plan?.reaches.length
                      ) {
                        // Commit facts can answer the whole window when only
                        // one entity can belong to it. Otherwise the Store
                        // must put affected and unchanged rows in query order.
                        return after(
                          screen(
                            now.filter((b) => local.has(b.entity.eid)),
                            { ...s.opts, native: true },
                          ),
                          (rows) =>
                            push(s, undefined, () =>
                              answered(
                                matcher(queryOf(s), graph.vocab, s.opts)(rows)
                                  .map(s.cut),
                              )),
                        )
                      }
                      let candidates = [
                        ...new Set([...s.notes.members, ...local]),
                      ]
                      if (
                        candidates.some((id) => !/^[a-zA-Z0-9_-]+$/.test(id))
                      ) return push(s, undefined, load)
                      let q = s.query + '&.entity.eid=' + candidates.join(',')
                      let loaded = load(s, q)
                      return after(loaded, (answer) => {
                        return push(s, undefined, () =>
                          s.notes.members.size >= limit.n &&
                            answer.found.length < limit.n
                            ? load(s, s.query)
                            : answer)
                      })
                    }
                  }
                  let scope = affected(s, touch(), noticedBy.get(s)!, peerComp)
                  if (scope === undefined) return
                  let among = scope && picked(s)
                  if (
                    scope && among &&
                    ![...scope].some((id) =>
                      among.has(id) || s.notes.members.has(id)
                    )
                  ) {
                    return
                  }
                  return push(s, scope ?? undefined, load)
                })),
              () =>
                undefined,
            )
          },
        ))
    })
  }
  // A commit that finds earlier work still running waits for it, beside every
  // commit that arrives meanwhile: when their turn comes they are one pass.
  let waiting: { txs: Bundle[][]; done: Promise<void> } | undefined
  let commits = (txs: Bundle[][]): void | Promise<void> => {
    if (ending.signal.aborted || !txs.length) return
    advance()
    let applied = txs.flat()
    // A store that answers later, or fails to, leaves this pass the wider one.
    for (let tx of txs) {
      try {
        let asked = referrers(tx)
        if (isPromise(asked)) asked.catch((e) => fault(e, 'commit referrers'))
      } catch (e) {
        fault(e, 'commit referrers')
      }
    }
    for (let mine of held.values()) {
      for (let sub of mine.values()) {
        if (
          sub.loading && (!sub.reads || policyMoved(sub, applied) ||
            applied.some((b) => notices(sub, b)) ||
            opts.invalidate?.(sub.query, applied))
        ) sub.dirty = true
      }
    }
    flushPeers()
    if (waiting) {
      waiting.txs.push(...txs)
      return waiting.done
    }
    if (!pendingWork) return ordered(() => fanout(txs))
    let next = { txs: [...txs], done: Promise.resolve() }
    waiting = next
    next.done = ordered(() => {
      waiting = undefined
      return fanout(next.txs)
    }) as Promise<void>
    return next.done
  }
  let commit = (applied: Bundle[]) => commits([applied])
  // What other hosts committed comes as one pass. When some of it never
  // arrived, every answer is read again first: the patches that did arrive
  // cannot say what the missing ones moved.
  let hear = ({ applied, missed }: News): void | Promise<void> => {
    let reset = missed ? (flushPeers(), ordered(resync)) : undefined
    let pass = commits(applied)
    return isPromise(reset) || isPromise(pass)
      ? Promise.all([reset, pass]).then(() => {})
      : undefined
  }

  // Each caller context routes only mandatory-policy-filtered canonical rows.
  // Its network and shared answers never contain another person's aspects.
  // `rows` is asked only when some subscription routes there.
  let routeAll = (
    rows: () => Bundle[],
    touched: Eid[],
    peer: boolean,
    joinsOnly = false,
  ): Map<Sub, Moved> | Promise<Map<Sub, Moved>> => {
    let groups = new Map<ReturnType<typeof net<Sub>>, ReadOpts | undefined>()
    for (let sub of [...all(), ...kept.values()]) {
      if (sub.routed && sub.peer === peer) groups.set(network(sub), sub.opts)
    }
    let out = new Map<Sub, Moved>()
    if (!groups.size) return out
    let found = rows()
    return after(
      over([...groups], ([routing, readOpts]) =>
        after(
          screen(found, { ...readOpts, native: true }),
          (visible) => {
            for (
              let [sub, moved] of route(visible, touched, routing, joinsOnly)
            ) {
              out.set(sub, moved)
            }
          },
        )),
      () => out,
    )
  }

  // The entities a transaction changed, read whole, each moved through the
  // network once: what joined and what left every routed subscription.
  let route = (
    now: Bundle[],
    touched: Eid[],
    routing: ReturnType<typeof net<Sub>>,
    joinsOnly = false,
  ): Map<Sub, Moved> => {
    let out = new Map<Sub, Moved>()
    let of = (s: Sub) => {
      let m = out.get(s)
      if (!m) out.set(s, m = { bundles: [], joined: [], gone: [] })
      return m
    }
    let seen = new Set<Eid>()
    for (let b of now) {
      let eid = b.entity.eid
      seen.add(eid)
      let { into, out: left } = routing.move(b)
      for (let s of left) {
        own(s).members.delete(eid)
        of(s).gone.push(eid)
      }
      for (let s of into) {
        let joined = !s.notes.members.has(eid)
        if (joined) of(s).joined.push(eid)
        own(s).members.add(eid)
        // Peer relays change routing but not stored data. Existing members
        // already heard the patch from cast(); only new members need a
        // full stored bundle and the held relay from hail().
        if (joined || !joinsOnly) {
          of(s).bundles.push(s.cut(s.peer ? stored(b) : b))
        }
      }
    }
    // An entity storage no longer holds at all has left every set too.
    for (let eid of touched) {
      if (seen.has(eid)) continue
      for (let s of routing.forget(eid)) {
        own(s).members.delete(eid)
        of(s).gone.push(eid)
      }
    }
    return out
  }

  // Deliver a relay patch to the old members before that patch changes a
  // peer-aware query's membership. A raw feed receives every patch.
  let cast = (bundles: Bundle[], except?: Sink) => {
    for (let [sink, mine] of held) {
      if (sink === except) continue
      for (let sub of mine.values()) {
        // Views refresh after the canonical movement; their whole answer
        // includes the reconstructed relay value in the caller's vocabulary.
        if (sub.view) continue
        let seen = sub.raw
          ? bundles
          : bundles.filter((b) => sub.notes.members.has(b.entity.eid))
        if (seen.length) sub.send({ id: sub.id, relay: seen })
      }
    }
  }
  let peers: Relay<Sink> = relaying(
    graph.vocab,
    (b) => {
      flushPeers()
      let out = ordered(() => peerChange(b))
      if (isPromise(out)) out.catch((err) => fault(err, 'peer expiry'))
    },
    opts.timer,
  )

  // A peer query is answered from durable candidates and the relay's current
  // values together. The query plan keeps unrelated durable rows out of this
  // read, even when an OR has both stored and peer branches.
  let overlay = (rows: Bundle[], values: Bundle[]): Bundle[] => {
    let out = new Map(rows.map((b) => [b.entity.eid, b]))
    for (let peer of values) {
      let was = out.get(peer.entity.eid) ?? { entity: peer.entity }
      out.set(peer.entity.eid, { ...was, ...peer })
    }
    return [...out.values()]
  }
  let stored = (b: Bundle): Bundle => {
    let out: Bundle = { entity: b.entity }
    for (let [name, patch] of comps(b)) {
      if (!peerComp(name)) out[name] = patch
    }
    return out
  }
  // A stored row a watch keeps between commits, one copy for every window
  // that reads it.
  let rowsAlike = pool<Bundle>()
  let lasting = (b: Bundle): Bundle => rowsAlike(b.entity.eid, stored(b))
  let durableRows = (ids: Eid[]): Bundle[] | Promise<Bundle[]> => {
    let missing = ids.filter((eid) => !peerRows.has(eid))
    let collect = () => ids.flatMap((eid) => peerRows.get(eid) ?? [])
    if (!missing.length) return collect()
    return after(graph.get(missing, undefined, { native: true }), (rows) => {
      let found = new Map(rows.map((b) => [b.entity.eid, lasting(b)]))
      for (let eid of missing) peerRows.set(eid, found.get(eid) ?? null)
      return collect()
    })
  }
  let candidatesOf = (sub: Sub): Bundle[] | Promise<Bundle[]> => {
    let targets = peerTargets(sub.ast ?? parse(sub.query))
    if (!sub.durable) {
      return targets.length
        ? after(
          graph.get(targets, undefined, { ...reading(sub), native: true }),
          (roots) => roots.map(lasting),
        )
        : []
    }
    let options = {
      ...reading(sub),
      durable: true,
      native: !!sub.ast || graph.rewrites(sub.opts) || sub.opts?.native,
    }
    let rowsOf = (query: Taken) => graph.read(query, options)
    let read = () =>
      after(
        opts.readWindow
          ? opts.readWindow(sub.durable!, rowsOf, options.signal)
          : rowsOf(sub.durable!),
        (rows) => {
          return targets.length
            ? after(
              graph.get(targets, undefined, { ...reading(sub), native: true }),
              (roots) => [...rows, ...roots].map(lasting),
            )
            : rows.map(lasting)
        },
      )
    if (sub.opts?.now != null || moving(sub.durable)) return read()
    let key = JSON.stringify([sub.durable, sub.opts ?? null, targets])
    let found = durableCandidates.get(key)
    if (
      found && (!isPromise(found.rows) ||
        found.sub.abort === sub.abort)
    ) return found.rows
    if (found) return read()
    let held: { sub: Sub; rows: Bundle[] | Promise<Bundle[]> } = {
      sub: {
        ...sub,
        reads: dependencies(
          interest(sub.durable, graph.vocab, graph.worn),
          sub.opts,
        ),
        notes: blank(),
        want: null,
      },
      rows: [],
    }
    durableCandidates.set(key, held)
    let release = () => {
      if (durableCandidates.get(key) === held) durableCandidates.delete(key)
    }
    try {
      held.rows = after(read(), (rows) => {
        own(held.sub).members = new Set(rows.map((b) => b.entity.eid))
        if (rows.length > HELD) release()
        let n = 0
        for (let [key, entry] of [...durableCandidates].reverse()) {
          n += entry.sub.notes.members.size
          if (n > KEPT) durableCandidates.delete(key)
        }
        return rows
      })
      if (isPromise(held.rows)) {
        held.rows = held.rows.catch((err) => {
          release()
          throw err
        })
      }
    } catch (err) {
      release()
      throw err
    }
    while (durableCandidates.size > HELD) {
      durableCandidates.delete(durableCandidates.keys().next().value!)
    }
    return held.rows
  }
  let gathered = (
    sub: Sub,
    scope?: Set<Eid>,
    scoped?: Bundle[] | Promise<Bundle[]>,
  ): Bundle[] | Promise<Bundle[]> => {
    let targets = peerTargets(sub.ast ?? parse(sub.query))
    let candidates = scope
      ? after(
        scoped ?? after(
          graph.get([...scope], undefined, { native: true }),
          (rows) => rows.map(stored),
        ),
        (rows) =>
          targets.length
            ? after(
              graph.get(targets, undefined, { ...reading(sub), native: true }),
              (roots) => [...rows, ...roots].map(stored),
            )
            : rows,
      )
      : sub.candidates ??
        (sub.candidates = candidatesOf(sub))
    if (scope) {
      return after(candidates, (rows) => {
        let ids = new Set(scope)
        if (sub.ref) {
          for (let row of overlay(rows, peers.values(scope))) {
            let eid = (row[sub.ref.comp] as Record<string, unknown> | undefined)
              ?.[sub.ref.prop]
            if (typeof eid == 'string') ids.add(eid)
          }
        }
        let values = peers.values(ids)
        return after(
          durableRows(values.map((b) => b.entity.eid)),
          (held) => overlay([...rows, ...held], values),
        )
      })
    }
    let values = peers.values()
    let ids = [...new Set(values.map((b) => b.entity.eid))]
    let refs = sub.ref && !scope && ids.length ? linked(sub.ref, ids) : []
    return after(
      candidates,
      (rows) =>
        after(
          refs,
          (linked) =>
            after(durableRows(ids), (held) =>
              overlay([...rows, ...linked, ...held], values)),
        ),
    )
  }
  let source = (
    sub: Sub,
    scope?: Set<Eid>,
    scoped?: Bundle[] | Promise<Bundle[]>,
  ) =>
    after(
      gathered(sub, scope, scoped),
      (rows) => screen(rows, { ...reading(sub), native: true }),
    )
  let read = (
    sub: Sub,
    scope?: Set<Eid>,
    prepared?: Bundle[] | Promise<Bundle[]>,
  ): Bundle[] | Promise<Bundle[]> => {
    if (sub.view) return after(viewed(sub.view, reading(sub)), flat)
    if (!sub.peer) {
      return graph.read(queryOf(sub), {
        ...reading(sub),
        durable: true,
        native: !!sub.ast || graph.rewrites(sub.opts) || sub.opts?.native,
      })
    }
    return after(
      after(
        prepared ?? gathered(sub, scope),
        (rows) => screen(rows, { ...reading(sub), native: true }),
      ),
      (bundles) => {
        let chosen = matcher(queryOf(sub), graph.vocab, sub.opts)(bundles)
        return chosen.filter((b) => !scope || scope.has(b.entity.eid))
          .map((b) => sub.cut(lasting(b)))
      },
    )
  }

  let snapshot = (
    line: Taken,
    readOpts: ReadOpts = {},
    nested = false,
    reduce = true,
  ): Bundle[] | Reduced | Promise<Bundle[] | Reduced> => {
    let ast = typeof line == 'string' ? parse(line) : line
    let op = reduce ? aggregate(ast) : null
    if (readOpts.durable) {
      return op
        ? after(graph.rows(line, readOpts), (rows) => reduced(op, rows))
        : graph.read(line, readOpts)
    }
    let plan = peerPlan(ast, graph.vocab)
    let p = op ? null : projection(graph.vocab, ast)
    let cut = p?.cut ??
      only(named(graph.vocab, line, nested || !!readOpts.native))
    if (!plan.peers) {
      if (op) {
        return after(
          graph.rows(ast, {
            ...readOpts,
            durable: true,
            native: nested || readOpts.native || graph.rewrites(readOpts),
          }),
          (rows) => reduced(op, rows),
        )
      }
      // A projection answers what is stored, the entities it reaches too.
      if (p) {
        return graph.read(ast, {
          ...readOpts,
          durable: true,
          native: nested || readOpts.native || graph.rewrites(readOpts),
        })
      }
      return after(
        graph.read(ast, {
          ...readOpts,
          durable: true,
          native: nested || readOpts.native || graph.rewrites(readOpts),
        }),
        (rows) =>
          rows.map((row) =>
            cut(overlay([row], peers.values([row.entity.eid]))[0])
          ),
      )
    }
    if (p?.reaches.length) {
      throw new Refused(
        'a projection through a reference is not read over relayed values',
      )
    }
    let sub: Sub = {
      id: '',
      sink: () => {},
      send: () => {},
      raw: false,
      query: typeof line == 'string' ? line : '',
      ast: typeof line == 'string' ? undefined : line,
      opts: { ...readOpts, native: nested || readOpts.native },
      notes: blank(),
      routed: false,
      peer: true,
      durable: plan.durable,
      ref: plan.ref,
      cut,
      riders: new Set(),
    }
    return after(
      source(sub),
      (bundles) =>
        op
          ? reduced(op, matchRows(line, graph.vocab, readOpts)(bundles))
          : matcher(line, graph.vocab, readOpts)(bundles).map(cut),
    )
  }

  // A durable watch kept by the page may still carry relays for its rows.
  // Recover only the touched owners' membership, never its retained catalog.
  let recoverMembership = (bundles: Bundle[]): void | Promise<void> => {
    let deferred = all().filter((s) => s.deferred)
    if (!deferred.length || !bundles.length) return
    let ids = [...new Set(bundles.map((b) => b.entity.eid))]
    return after(
      graph.get(ids, undefined, { native: true }),
      (rows) =>
        after(
          over(deferred, (s) => {
            let i = s.reads!
            let candidates = rows.filter((row) => i.own.every((c) => c in row))
            if (!candidates.length) return
            if (
              i.whole || i.far.size || i.via.size || s.plan?.reaches.length
            ) return open(s.sink, s.id, s.query, s.opts)
            for (
              let row of matcher(queryOf(s), graph.vocab, s.opts)(candidates)
            ) own(s).members.add(row.entity.eid)
          }),
          () => {},
        ),
    )
  }
  // Whether a relayed value can move only its own entity's place in a peer
  // answer: the query reads no relayed value through a reference, and keeps
  // no order, limit or count over the set.
  let local = (sub: Sub) =>
    !!sub.reads && !sub.reads.unseen && !sub.reads.whole && !sub.reads.refs &&
    ![...sub.reads.far, ...sub.reads.via.keys()].some(peerComp)
  let peerChange = (
    bundles: Bundle[],
    except?: Sink,
    casted = false,
  ): void | Promise<void> => {
    if (ending.signal.aborted || !bundles.length) return
    for (let mine of held.values()) {
      for (let sub of mine.values()) {
        if (sub.loading && (!sub.reads || sub.peer)) sub.dirty = true
      }
    }
    if (!casted) {
      return after(recoverMembership(bundles), () => {
        cast(bundles, except)
        return peerChange(bundles, except, true)
      })
    }
    notify(bundles)
    // Old members hear the patch that moved a row out; new members receive
    // its full held value in the membership frame below.

    let touched = [...new Set(bundles.map((b) => b.entity.eid))]
    let values = peers.values(touched)
    let active = new Set(values.map((b) => b.entity.eid))
    let release = () => {
      for (let eid of touched) {
        if (active.has(eid)) continue
        peerRows.delete(eid)
        for (let [key, value] of backlinks) {
          if (value.peer == eid) backlinks.delete(key)
        }
      }
    }
    if (!all().some((s) => s.peer)) {
      release()
      return
    }
    // Every watch that follows the same reference sees the same rows for
    // this movement. The cross-movement cache avoids SQL; this batch map
    // avoids rebuilding the combined answer for every watch.
    let batchLinks = new Map<string, Bundle[] | Promise<Bundle[]>>()
    let batchSources = new Map<string, Bundle[] | Promise<Bundle[]>>()
    return after(durableRows(touched), (rows) => {
      return after(
        routeAll(() => overlay(rows, values), touched, true, true),
        (routing) => {
          release()
          return after(
            over(
              all().filter((s) => s.peer),
              (s) =>
                attempt(
                  s,
                  () => {
                    if (s.view) return push(s)
                    if (s.routed) return send(s, routing.get(s))
                    if (local(s)) {
                      return push(
                        s,
                        new Set(touched),
                        undefined,
                        undefined,
                        true,
                      )
                    }
                    if (!s.ref || s.window) return push(s)
                    let roots = new Set(
                      bundles.filter((b) => s.ref!.comp in b)
                        .map((b) => b.entity.eid),
                    )
                    let moved = bundles.filter((b) =>
                      Object.keys(b).some((c) => s.ref!.far.has(c))
                    )
                    if (!moved.length && !roots.size) return
                    let ids = [...new Set(moved.map((b) => b.entity.eid))]
                    let key = JSON.stringify([s.ref.comp, s.ref.prop, ids])
                    let found = batchLinks.get(key)
                    if (!found) {
                      found = ids.length ? linked(s.ref, ids) : []
                      batchLinks.set(key, found)
                    }
                    return after(
                      found,
                      (refs) => {
                        let scope = new Set([
                          ...roots,
                          ...refs.map((b) => b.entity.eid),
                        ])
                        if (!scope.size) return
                        let own = rows.filter((b) => roots.has(b.entity.eid))
                        let sourceKey = JSON.stringify([key, [...roots]])
                        let prepared = batchSources.get(sourceKey)
                        if (!prepared) {
                          prepared = source(s, scope, [...refs, ...own])
                          batchSources.set(sourceKey, prepared)
                        }
                        return push(s, scope, undefined, prepared, true)
                      },
                    )
                  },
                ),
            ),
            () => undefined,
          )
        },
      )
    })
  }

  const live = transient(base)
  const pending = new Map<Sink, Map<string, TransientFrame[]>>()
  let scheduled = false
  const flush = () => {
    scheduled = false
    const batch = [...pending]
    pending.clear()
    for (const [sink, ids] of batch) {
      for (const [id, frames] of ids) {
        held.get(sink)?.get(id)?.send({ id, transient: frames })
      }
    }
  }
  let stopLive = live.subscribe((frame) => {
    if (syncOf(graph.vocab, frame.component) == 'none') return
    for (const mine of held.values()) {
      for (const sub of mine.values()) {
        if (!sub.raw && !visible(sub, frame)) continue
        let ids = pending.get(sub.sink)
        if (!ids) pending.set(sub.sink, ids = new Map())
        const frames = ids.get(sub.id) ?? []
        frames.push(frame)
        ids.set(sub.id, frames)
      }
    }
    if (!scheduled) {
      scheduled = true
      queueMicrotask(flush)
    }
  })

  // What the entities a transaction deletes stood as when it began.
  let standing = new WeakMap<object, Map<Eid, Bundle>>()

  // The writer is answered at its commit, and the pass it starts goes on
  // without it. A pass that fails is said here, where nobody waits on it.
  graph.use({
    name: '@yaks/api',
    // This hook follows its registry's reading. A namespace view supplies
    // that namespace at registration.
    namespace: null,
    // Its precondition only reads, and notes what it read under a transaction
    // nobody keeps.
    admission: () => true,
    hooks: {
      precondition: hook(
        ['$delete', 'tombstone'],
        (bundles, tx, _err, context) => {
          let at = context?.transaction
          if (!at || !held.size) return bundles
          let eids = [
            ...new Set(bundles.filter(dead).map((b) => b.entity.eid)),
          ]
          if (!eids.length) return bundles
          return after(tx.get(eids), (rows) => {
            standing.set(at, new Map(rows.map((b) => [b.entity.eid, b])))
            return bundles
          })
        },
      ),
      effect: (bundles, _tx, _err, context) => {
        if (ending.signal.aborted) return bundles
        let stood = context?.transaction && standing.get(context.transaction)
        for (let b of stood ? bundles.filter(dead) : []) {
          let row = stood!.get(b.entity.eid)
          if (!row) continue
          let relayed = peers.values([b.entity.eid])
          wore.set(b, new Set([row, ...relayed].flatMap(Object.keys)))
        }
        let target = opts.activity ?? base
        if (context?.parent && peek(target)) {
          link(target, bundles, context.parent)
        }
        let pass = commit(bundles)
        if (isPromise(pass)) {
          pass.finally(() => unlink(target, bundles)).catch(() => {})
        } else unlink(target, bundles)
        if (isPromise(pass)) pass.catch((err) => fault(err, 'subscriptions'))
        return bundles
      },
    },
  })

  let batch: {
    writes: Map<string, { sink: Sink; row: Bundle }>
    done: Promise<void>
    resolve: () => void
    reject: (err: unknown) => void
    cancel: () => void
  } | undefined
  let flushPeers = () => {
    let next = batch
    if (!next) return
    batch = undefined
    next.cancel()
    let run = () => {
      let writes = new Map<Sink, Bundle[]>()
      for (let { sink, row } of next.writes.values()) {
        let rows = writes.get(sink) ?? []
        rows.push(row)
        writes.set(sink, rows)
      }
      let bundles = coalesced([...next.writes.values()].map((w) => w.row))
      return after(recoverMembership(bundles), () => {
        for (let [sink, rows] of writes) cast(coalesced(rows), sink)
        return peerChange(bundles, undefined, true)
      })
    }
    try {
      let out = ordered(run)
      if (isPromise(out)) out.then(next.resolve, next.reject)
      else next.resolve()
    } catch (err) {
      next.reject(err)
    }
  }
  let enqueue = (sink: Sink, bundles: Bundle[], writer?: PeerWriter) => {
    bundles = formed(bundles)
    baseline()
    let stage = (accepted: Bundle[]) => {
      if (ending.signal.aborted) return
      let rows = peers.write(sink, accepted)
      if (!rows.length) return
      if (!batch) {
        let resolve!: () => void, reject!: (err: unknown) => void
        let done = new Promise<void>((yes, no) => {
          resolve = yes
          reject = no
        })
        let cancel = (opts.timer ?? ((fn, ms) => {
          let t = setTimeout(fn, ms)
          return () => clearTimeout(t)
        }))(flushPeers, 16)
        batch = { writes: new Map(), done, resolve, reject, cancel }
      }
      for (let row of rows) {
        for (let [comp, patch] of comps(row)) {
          let key = JSON.stringify([row.entity.eid, comp])
          let was = batch.writes.get(key)?.row[comp]
          let previous = was && typeof was == 'object' ? was : {}
          batch.writes.set(key, {
            sink,
            row: {
              entity: row.entity,
              [comp]: patch == null ? null : { ...previous, ...patch },
            },
          })
        }
      }
      return batch.done
    }
    // The fan-out promise must not lock the registry while its batch is
    // gathering more inputs. Flush orders delivery after storage work.
    let delivery: void | Promise<void>
    let out = ordered(() =>
      after(
        saves.write(
          sink,
          bundles,
          writer,
          peers.values(bundles.map((b) => b.entity.eid)),
        ),
        (accepted) => {
          delivery = stage(accepted)
        },
      )
    )
    return after(out, () => delivery)
  }
  // Views supply canonical candidates first; peer values are overlaid before
  // reconstructing and selecting the caller's components.
  let viewValues = (view: ReadView, readOpts: ReadOpts = {}) =>
    after(
      graph.read(view.query, { ...readOpts, native: true, durable: true }),
      (rows) =>
        after(view.expand ? view.expand(rows) : rows, (expanded) => {
          // Canonical live reads strip even positions reconstructed from an
          // unmoved saved source. A durable caller component keeps its saved
          // baseline; held values replace that baseline under active holders.
          let baseline = view.saved || readOpts.durable
            ? expanded
            : expanded.map(stored)
          return view.answer(overlay(baseline, peers.values()))
        }),
    )
  let viewed = (view: ReadView, readOpts: ReadOpts = {}): Answer =>
    after(viewValues(view, readOpts), (bundles) => {
      let p = projection(view.vocab, view.original)
      if (p) return p.fold(matchRows(p.query, view.vocab, readOpts)(bundles))
      return answered(
        matcher(view.original, view.vocab, readOpts)(bundles)
          .map(only(named(view.vocab, view.original))),
      )
    })
  let answering = (query: Taken, readOpts: ReadOpts = {}, reduce = true) => {
    if (readOpts.durable) return snapshot(query, readOpts, false, reduce)
    return after(graph.view(query, readOpts), (view) => {
      if (view) {
        let op = reduce ? aggregate(view.original) : null
        return op
          ? after(
            viewValues(view, readOpts),
            (bundles) =>
              reduced(
                op,
                matchRows(view.original, view.vocab, readOpts)(bundles),
              ),
          )
          : after(viewed(view, readOpts), flat)
      }
      return after(
        graph.ask(query, readOpts),
        (q) =>
          after(
            snapshot(q as Taken, readOpts, q !== query, reduce),
            (out) => Array.isArray(out) ? graph.answer(out, readOpts) : out,
          ),
      )
    })
  }

  // A commit feed gives precise patches; a revision proves whether anything
  // changed even when no feed is installed. Such a change has no write set,
  // and neither have commits a feed missed, so every query gets an
  // authoritative reset and retained answers let go.
  let check = (): void | Promise<void> => {
    if (ending.signal.aborted || !based) return
    let out = after(
      based.done,
      () =>
        ending.signal.aborted ? undefined : after(opts.revision!(), (next) => {
          if (Object.is(next, revision)) return
          revision = next
          return resync()
        }),
    )
    return isPromise(out) ? out.catch(cutOff) : out
  }
  let resync = (): void | Promise<void> => {
    if (ending.signal.aborted) return
    advance()
    for (let mine of held.values()) {
      for (let sub of mine.values()) if (sub.loading) sub.dirty = true
    }
    for (let share of shared.values()) unshare(share)
    peerRows.clear()
    backlinks.clear()
    durableCandidates.clear()
    let answers = new Map<string, Reduced | Promise<Reduced>>()
    return after(
      parallel(
        all().filter((s) => !s.raw),
        (s) => open(s.sink, s.id, s.query, s.opts, answers, false, true),
      ),
      () => {},
    )
  }

  let stopVocabulary = base.onVocabulary?.((previous) => {
    let out = ordered(() => {
      let watched = [...held.values()].flatMap((mine) => [...mine.values()])
      let queries = watched.filter((s) => !s.raw)
      for (let sub of queries) {
        let mine = held.get(sub.sink)!
        mine.delete(sub.id)
        forget(sub, false)
      }
      for (let share of shared.values()) unshare(share)
      scopedNets.clear()
      routers.clear()
      durableNet = net<Sub>(graph.vocab)
      peerNet = net<Sub>(graph.vocab)
      peerRows.clear()
      backlinks.clear()
      durableCandidates.clear()
      advance()
      let names = namesBetween(previous, graph.vocab)
      return parallel(queries, (sub) => {
        let mine = held.get(sub.sink)!
        mine.set(sub.id, sub)
        try {
          let query = names.query(sub.query)
          return open(
            sub.sink,
            sub.id,
            query,
            names.opts(sub.opts),
            undefined,
            false,
            true,
          )
        } catch (error) {
          cut(sub, error)
        }
      })
    })
    if (isPromise(out)) {
      out.catch((error) => fault(error, 'subscription vocabulary'))
    }
  })

  let checking = () => {
    if (!based) return baseline()
    let out = check()
    if (isPromise(out)) out.catch((err) => fault(err, 'subscription revision'))
  }

  let reopen = (sub: Sub) => {
    if (sub.deferred && held.get(sub.sink)?.get(sub.id) === sub) {
      return open(sub.sink, sub.id, sub.query, sub.opts)
    }
  }
  let resuming: Promise<void> | undefined
  let resume = () => {
    if (resuming) return resuming
    let deferred = all().filter((sub) => sub.deferred)
    let turn = opts.yieldRecovery
    if (!turn || !deferred.length) return parallel(deferred, (s) => reopen(s))
    return resuming = (async () => {
      // Restore equal queries under the same reader together, so each
      // after the first is answered from the one it read (`opening`).
      let groups = groupBy(deferred, keyOf)
      for (let group of groups.values()) {
        for (let sub of group) {
          await turn()
          await reopen(sub)
        }
      }
    })().finally(() => resuming = undefined)
  }

  return {
    stop: () => {
      if (ending.signal.aborted) return
      ending.abort(new Refused('subscription registry stopped'))
      let subs = [...held.values()].flatMap((mine) => [...mine.values()])
      held.clear()
      for (let sub of subs) forget(sub, false)
      for (let share of shared.values()) unshare(share)
      stopVocabulary?.()
      stopLive()
      peers.close()
      pending.clear()
      observers.clear()
      batch?.cancel()
      batch?.resolve()
      batch = undefined
    },
    get vocab() {
      return graph.vocab
    },
    activity: opts.activity ?? base,
    // A host can read while its own graph apply is saving a relay. This read
    // takes the currently admitted held values without entering ordered work.
    read: (query, readOpts) =>
      after(
        answering(query as Taken, readOpts, false),
        (out) => out as Bundle[],
      ),
    observe: (fn) => {
      observers.add(fn)
      return () => void observers.delete(fn)
    },
    snapshot: (query, readOpts) => {
      flushPeers()
      checking()
      return after(
        answering(query as Taken, readOpts),
        (out) => Array.isArray(out) ? published(graph.vocab, out) : out,
      )
    },
    enqueue,
    open: (sink, id, query, readOpts) => {
      ending.signal.throwIfAborted()
      flushPeers()
      checking()
      return open(sink, id, query, readOpts)
    },
    restore: (openings, deferStatic = false) => {
      ending.signal.throwIfAborted()
      flushPeers()
      checking()
      let answers = new Map<string, Reduced | Promise<Reduced>>()
      return parallel(
        openings,
        ({ sink, id, query, opts }) =>
          open(sink, id, query, opts, answers, deferStatic),
      )
    },
    resume,
    close: (sink, id) => {
      flushPeers()
      pending.get(sink)?.delete(id)
      let sub = held.get(sink)?.get(id)
      held.get(sink)?.delete(id)
      forget(sub)
    },
    drop: (sink) => {
      flushPeers()
      pending.delete(sink)
      let mine = held.get(sink)
      held.delete(sink)
      for (let sub of mine?.values() ?? []) forget(sub)
      if (ending.signal.aborted) return saves.drop(sink)
      return ordered(() => {
        // Connection-lifetime values leave with their writer. Timed values
        // remain available for another writer until their own expiry.
        return after(saves.drop(sink), () => {
          let off = peers.drop(sink)
          if (off.length) return peerChange(off)
        })
      })
    },
    commit,
    hear,
    check: () => {
      flushPeers()
      return ordered(check)
    },
    relay: (sink, bundles, writer) => {
      bundles = formed(bundles)
      baseline()
      flushPeers()
      // Admit before queueing, so even a patch superseded while waiting still
      // gets the same refusal as one sent without a backlog.
      if (saved(bundles)) {
        return ordered(() =>
          after(
            saves.write(
              sink,
              bundles,
              writer,
              peers.values(bundles.map((b) => b.entity.eid)),
            ),
            (accepted) => {
              if (ending.signal.aborted) return
              let out = peers.write(sink, accepted)
              return peerChange(out, sink)
            },
          )
        )
      }
      return after(
        saves.write(
          sink,
          bundles,
          writer,
          peers.values(bundles.map((b) => b.entity.eid)),
        ),
        (accepted) => {
          if (ending.signal.aborted) return
          let waiting = relays.get(sink)
          if (waiting) {
            waiting.bundles = coalesced([...waiting.bundles, ...accepted])
            return waiting.done
          }
          let run = (rows: Bundle[]) =>
            ending.signal.aborted
              ? undefined
              : peerChange(peers.write(sink, rows), sink)
          if (!pendingWork) return ordered(() => run(accepted))
          let next = { bundles: accepted, done: Promise.resolve() }
          relays.set(sink, next)
          next.done = ordered(() => {
            relays.delete(sink)
            return run(next.bundles)
          }) as Promise<void>
          return next.done
        },
      )
    },
    relaying: (sink) => peers.holds(sink),
    relayed: (sink, keys) =>
      ordered(() => {
        baseline()
        let before = new Set(peers.holds(sink))
        peers.adopt(sink, keys)
        let restored = peers.holds(sink).filter((key) => {
          let comp = key.slice(key.indexOf(' ') + 1)
          return !before.has(key) && saveOf(graph.vocab, comp) != null
        })
        if (!restored.length) return
        let ids = [...new Set(restored.map((k) => k.slice(0, k.indexOf(' '))))]
        return after(
          graph.get(ids, undefined, { native: true, durable: true }),
          (rows) => {
            let held = new Set(restored)
            let values = rows.flatMap((row) => {
              let value: Bundle = { entity: row.entity }
              for (let [comp, patch] of comps(row)) {
                if (held.has(row.entity.eid + ' ' + comp) && patch != null) {
                  value[comp] = patch
                }
              }
              return comps(value).length ? [value] : []
            })
            return peerChange(peers.write(sink, values), sink)
          },
        )
      }),
    pace: (comp) => peerComp(comp) ? paceOf(graph.vocab, comp) : null,
    save: (comp) => saveOf(graph.vocab, comp),
    now: opts.now,
    timer: opts.timer,
  }
}
