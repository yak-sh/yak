// The receiving side: one WebSocket, the subscriptions held open across it,
// and the reconnect that opens them again.
//
// A socket dies for reasons that have nothing to do with the client — a laptop
// lid, a deploy, a proxy timeout — so "connected" is a state this module keeps
// track of rather than something the caller checks. There is one reconnect
// timer per instance: a second one turns a server that is merely slow into a
// client that hammers it, which is how a wedged server stays wedged.
//
// Reopening is not the same as never having disconnected. The server tracks
// each subscription's membership per connection, so a subscription opened again
// answers with the set as it stands and reports nothing about what left while
// the client was away. This module therefore tracks each subscription's members
// itself and treats the first frame after a reopen as a reset: whatever it was
// holding and did not hear about again is reported as gone. The relayed values
// this side is saying are said again first, since the server held them under
// the connection that closed.
//
// A connection can also die without closing: a laptop that sleeps or loses
// its network leaves a socket that reads as open and never hears another
// word. So every open socket is asked the time (its clock probe, which the
// server answers outside its frame queue), and one that has said nothing for
// `quiet` after being asked is given up and replaced, as if it had closed.
//
// So a drop the wire comes back from is recovered, not lost: once the socket
// is open again and every subscription has been answered again (the set as it
// now stands, or a refusal, which is said on its own), nothing was missed.
// Only a drop that has not recovered `most` after it began is a failure, and
// only while this machine reaches the server: one with no network has no
// server to fail it, and when its network comes back the wire reopens at once.
// A machine can also have a network that reaches nothing (a laptop changing
// networks, a route that went away), which the browser still calls online. So
// before a socket that never reopened is said, the server is asked over HTTP
// whether it answers at all: a server that answers anything, even a refusal,
// is there and the socket is failing; one that does not answer is out of this
// machine's reach, and what follows is timed afresh.

import type { Bundle, Eid } from '@yaks/graph'
import { after, heard } from '@yaks/fp'
import { mask } from '@yaks/query'
import { decode, stringify, unpack } from '@yaks/vocab/wire'
import type { Vocab } from '@yaks/vocab'
import { coalesced } from '@yaks/graph/bundle'
import { rayOf, REACHABILITY_PROBE, SOCKET_ATTEMPT } from '@yaks/trace/browser'
import type { Coverage } from './coverage.ts'
import { clock } from './clock.ts'
import { type Revision, revisions, type Verdict } from './revision.ts'
import type { Fetch } from './outbound.ts'

/** The part of a WebSocket this package uses. The standard `WebSocket`
 * satisfies it, and so does any stand-in a test or a caller provides. */
export type Socket = {
  /** `0` connecting, `1` open, `2` closing, `3` closed */
  readyState: number
  /** bytes already handed to the transport but not yet sent */
  bufferedAmount?: number
  /** send one frame, already serialized */
  send(data: string): void
  /** close the connection, saying why with a close code */
  close(code?: number): void
  /** listen for `open`, `message`, `close` and `error` */
  addEventListener(
    type: string,
    listener: (event: Event & { data?: unknown }) => void,
  ): void
}

/** How a socket is made: the `WebSocket` constructor, or a stand-in with the
 * same call shape. */
export type Connect = (url: string) => Socket

/** How a retry is scheduled. Defaults to `setTimeout`; a test passes its own
 * and fires the reconnect when it wants one. */
export type Timer = (fn: () => void, ms: number) => void

/** Whether this machine has a network, and how to hear that it has one again.
 * A browser says both, with `navigator.onLine` and the `online` event, and is
 * the default; a runtime that says neither is always online. */
export type Network = {
  /** false while this machine has no network at all */
  online: () => boolean
  /** call `fn` each time the network comes back; returns its removal */
  back: (fn: () => void) => () => void
  /** call `fn` each time the network goes away; returns its removal */
  away?: (fn: () => void) => () => void
}

/** What a subscriber asks for: a query, or `true` for the raw feed of every
 * committed write. */
export type Ask = string | true

/** One push from the server: the entities now in the set, the ones that left
 * it, or the refusal that closed the subscription. */
export type Frame = {
  /** A host can attach display names for referenced people. */
  refs?: string[]
  names?: Record<string, string>
  /** an opted-in subscriber echoes this after applying the frame */
  ack?: string
  transient?: import('@yaks/graph').TransientFrame[]
  transientReset?: string[]
  /** the subscription this frame answers */
  id: string
  /** the store's revision its rows were read at (./revision.ts) */
  revision?: Revision
  /** the revision its subscription's frame before it said */
  since?: Revision
  /** the entities now in the set (whole rows, unless `coverage` says what
   * each answers for), or, for a raw feed, the bundles as applied */
  bundles?: Bundle[]
  /** Per-row coverage for result bundles. Omitted entries are full rows. Each delivery
   * replaces that role's coverage. Adapters must repeat projected coverage on
   * deltas, including exclusions for deliberately omitted bodies. */
  coverage?: Record<Eid, Coverage>
  /** Rider coverage, independent even when an eid has both roles in a frame.
   * Omitted entries cover only delivered properties. */
  peerCoverage?: Record<Eid, Coverage>
  /** Payload riders, pinned by this subscription but never query members:
   * the entities a `.fields` projection's paths reach (@yaks/api). */
  peers?: Bundle[]
  /** Rider departures, independent of result membership. reset replaces both. */
  peerGone?: Eid[]
  /** entities that left the set — deleted, or no longer matching */
  gone?: Eid[]
  /**
   * `sync: peers` components the server is relaying: somebody's cursor, a
   * caret, a presence dot. The server keeps none of it, and a client holds it
   * in its graph's memory until it is cleared: a value cleared by its writer —
   * or by that writer's connection closing — arrives as the component set to
   * `null`.
   *
   * Not to be confused with `peers` above, the payload riders. The two are
   * unrelated; this one carries the `sync: peers` components.
   */
  relay?: Bundle[]
  /** why the subscription was refused, when it was */
  refused?: { error: string; message: string; [k: string]: unknown }
  /** an aggregate query's answer, in place of bundles: `.count`,
   * `.distinct=prop` and `.tally=prop` (@yaks/api) */
  count?: number
  distinct?: string[]
  tally?: Record<string, number>
  /** the first frame after a reopen: the set as it now stands, whole */
  reset?: boolean
}

/** The socket's half of a sync: what it has to be told, and what it reports. */
export type WireOpts = {
  /** Interpret binary properties only when their vocabulary declares them. */
  vocab?: Vocab
  /** Decode a packet when the vocabulary must be loaded on demand. */
  decode?: (
    value: unknown,
    payload?: Uint8Array,
    text?: string,
  ) => unknown | Promise<unknown>
  /** Resend connection-owned values after the server restores a connection. */
  resay?: () => void
  /** the server's base URL — `https://…` or `http://…` */
  url: string
  /** the socket constructor (default: the global `WebSocket`); `null` for
   * none, when subscriptions are read by `fetch` alone */
  connect?: Connect | null
  /** names each reconnect attempt, sent as `yak_socket` so the server's
   * trace and the outage's report can find it (default: a random UUID) */
  identify?: () => string
  /** Local epoch milliseconds for clock measurements (default: a monotonic epoch). */
  time?: () => number
  /** how a reconnect is scheduled (default: `setTimeout`) */
  timer?: Timer
  /** the reconnect delay in ms after a failed attempt, doubling to `most`
   * (default: 250), each drawn between half of it and all of it */
  wait?: number
  /** how long in ms a connection holds before its loss starts the backoff
   * again rather than going on with it (default: 10_000) */
  held?: number
  /** the window in ms a connection that held is opened again within, at a
   * moment drawn at random in it (default: 1_000) */
  spread?: number
  /** each draw in [0, 1) a reconnect's moment is taken from (default:
   * `Math.random`) */
  random?: () => number
  /** the longest reconnect delay in ms, and how long an outage may go
   * unresumed before it is reported (default: 30_000) */
  most?: number
  /** how long in ms an open socket may say nothing after its clock probe,
   * and a new one wait on its handshake, before it is given up as dead and
   * replaced (default: 10_000) */
  quiet?: number
  /** whether this machine has a network (default: the browser's say, where
   * there is one) */
  network?: Network
  /** how the server is asked whether it answers at all, before a socket that
   * never reopened is said dropped (default: the global `fetch`) */
  fetch?: Fetch
  /** each frame, once the reset bookkeeping has been done for it */
  land: (frame: Frame) => unknown | Promise<unknown>
  /** a subscription needs a fresh answer: opened, re-pointed or disconnected */
  pending?: (id: string) => void
  /** the `sync: peers` values this side is saying, said again on every
   * connection before its subscriptions (./saying.ts) */
  again?: () => Bundle[]
  /** anything that went wrong on the socket */
  report: (err: unknown) => void
}

/** One page's tab: whether it is visible, focused, and idle. */
export type Tab = { visible: boolean; focused: boolean; idle?: boolean }

/** A live WebSocket with subscriptions held open on it. */
export type Wire = {
  /** open the socket if it is not already opening or open */
  open: () => void
  /** subscribe (or re-point an existing id); returns the id */
  subscribe: (query: Ask, id?: string) => string
  /** drop one subscription */
  unsubscribe: (id: string) => void
  /** ask a subscription again, whole: what it holds stays until the answer
   * replaces it, and its frames still on their way from before are let go */
  ask: (id: string) => void
  /**
   * Send `sync: peers` components to the server to relay. It is the only write
   * sent over the socket rather than posted, and it goes here because its
   * lifetime is this socket's: the server holds it under this connection and
   * clears it when the connection closes. A relay message sent while the socket
   * is down is dropped, never queued: there is no backlog worth replaying, and
   * the next connection is told what is being said as it stands (`again`).
   */
  relay: (bundles: Bundle[]) => void
  /** Say whether this page's tab is visible and focused, which is where its
   * person is (@yaks/notify/whereabouts). Said now when the socket is open,
   * and again on every connection; it never opens one. */
  tab: (tab: Tab) => void
  /** Store epoch milliseconds; first use opens the socket. Every open socket
   * calibrates; until the first reply this is the local epoch, and across
   * outages it holds the offset. */
  now: () => number
  /** whether the socket is open right now */
  connected: () => boolean
  /** be called with true each time the socket opens, and with false each
   * time an open one closes under it; not called immediately. The returned
   * function removes the listener. */
  onConnection: (fn: (open: boolean) => void) => () => void
  /** whether this page is cut off from the server now: an outage is under way
   * and no socket is open, or the machine has no network. A first connection
   * still opening is not offline. */
  offline: () => boolean
  /** be called with `offline()` each time it changes; not called
   * immediately. The returned function removes the listener. */
  onOffline: (fn: (offline: boolean) => void) => () => void
  /** open a new socket in place of the one open now, at once and with no
   * outage: the server said its address now reaches another store
   * (outbound.ts `MOVED`), which the new socket subscribes to afresh */
  reopen: () => void
  /** close the socket and stop reconnecting */
  close: () => void
}

/** A connection that closed under this wire and has not resumed `most` after
 * it began: what closed it (its close code, when it gave one) and how long it
 * has been down. Resumed is open again with every subscription answered again,
 * so a drop that resumes in time, whatever its close code (a restart, a proxy
 * reloading, a laptop waking), is the system working and is never said. Said
 * once per outage, while it lasts, and never while this machine has no
 * network. Its `cause` says what it was waiting on: a socket that never
 * reopened, or the queries a reopened one has not had answered. */
export class Dropped extends Error {
  constructor(
    url: string,
    code: number | undefined,
    ms: number,
    waiting?: string,
  ) {
    super(
      `${url} closed${code ? ` (${code})` : ''} and has not resumed after ${
        secs(ms)
      }`,
      waiting ? { cause: waiting } : undefined,
    )
    this.name = 'Dropped'
  }
}

let secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** The next reconnect delay: double it, but never past the ceiling. */
export let backoff = (wait: number, most: number): number =>
  Math.min(wait * 2, most)

// `https://shelf.example/api` → `wss://shelf.example/api/ws`. The socket is
// served from the same origin as the HTTP routes, so only the scheme changes.
let httpUrl = (url: string): string => `${url.replace(/\/$/, '')}/ws`
let wsUrl = (url: string): string => httpUrl(url).replace(/^http/, 'ws')

let unpacked = (
  data: unknown,
): { value: unknown; text?: string; payload?: Uint8Array } => {
  if (data instanceof ArrayBuffer || data instanceof Uint8Array) {
    return unpack(data)
  }
  let text = String(data)
  return { text, value: JSON.parse(text) }
}

// What a subscription says beside its query: acks, grouped frames, and in a
// browser the page asking, which a failure its reads meet names.
let asking = () => {
  let page = (globalThis as { document?: Document }).document?.location
    ?.pathname
  return { acks: true, frames: true, ...(page && { page }) }
}

let OPEN = 1
let BUFFER = 8 * 1024

// A page can open its server's socket before its scripts run, and leave it
// under this key by its address (@yaks/serving/socket-ahead). The first wire
// there takes it, unless it has closed; every later one makes its own.
let AHEAD = Symbol.for('yaks.sockets')
let ahead = (url: string): Socket | undefined => {
  let held = (globalThis as { [AHEAD]?: Map<string, Socket> })[AHEAD]
  let socket = held?.get(url)
  held?.delete(url)
  return socket && socket.readyState <= OPEN ? socket : undefined
}

let global = (): Connect | undefined => {
  let W = (globalThis as { WebSocket?: new (url: string) => Socket }).WebSocket
  return W && ((url) => new W(url))
}

// The browser's say on whether this machine has a network: `navigator.onLine`
// is false only when it has none, and `online` fires when one comes back.
let browser = (): Network => {
  let g = globalThis as {
    navigator?: { onLine?: boolean }
    addEventListener?: (type: string, fn: () => void) => void
    removeEventListener?: (type: string, fn: () => void) => void
  }
  return {
    online: () => g.navigator?.onLine !== false,
    back: (fn) => {
      g.addEventListener?.('online', fn)
      return () => g.removeEventListener?.('online', fn)
    },
    away: (fn) => {
      g.addEventListener?.('offline', fn)
      return () => g.removeEventListener?.('offline', fn)
    },
  }
}

/** An outage: when it began, what closed it, the attempts made since, and
 * when a socket last opened during it, while that one is still open. */
type Outage = {
  at: number
  code?: number
  tries: number
  opened?: number
  unreadable?: boolean
  recent?: Attempt[]
}

type Attempt = {
  id: string
  at: number
  opened?: number
  ended?: string
}

/**
 * The socket half of a sync: subscriptions that survive a disconnection, one
 * reconnect timer, and a reset frame after each reopen so a client can work out
 * what left the set while it was away.
 */
export let wire = (opts: WireOpts): Wire => {
  let connect = opts.connect === undefined ? global() : opts.connect
  let identify = opts.identify ?? (() => crypto.randomUUID())
  let timer = opts.timer ?? ((fn, ms) => setTimeout(fn, ms))
  let first = opts.wait ?? 250
  let steady = opts.held ?? 10_000
  let spread = opts.spread ?? 1_000
  let random = opts.random ?? Math.random
  let most = opts.most ?? 30_000
  let quiet = opts.quiet ?? 10_000
  let network = opts.network ?? browser()
  let fetch = opts.fetch ?? (globalThis.fetch && ((r) => globalThis.fetch(r)))

  let asks = new Map<string, Ask>() // what each subscription asked for
  let tab: Tab | undefined // what this page last said of its tab
  let refused = new Set<string>() // terminal until explicitly re-pointed
  let members = new Map<string, Set<Eid>>() // who is in each set
  let resetting = new Set<string>() // ids whose next frame is a reset
  let revised = revisions() // of each row and subscription heard
  let socket: Socket | null = null
  let spoke = 0 // when the open socket last said anything
  let words = 0 // how many messages it has said
  let hangUp = () => {} // give the open socket up as dead
  let wait = first
  let retrying = false // the one timer — never a second
  let turn = 0 // the timer that is live; a network coming back retires it
  let closed = false
  // The outage under way, from the first close until the wire resumes: an
  // open socket closing, or an attempt failing, starts one, and one still
  // here `most` later is said (`Dropped`).
  let down: Outage | undefined
  let hearing = new Set<(open: boolean) => void>()
  let say = (open: boolean) => {
    for (let fn of hearing) fn(open)
    cut()
  }
  // Whether the page is cut off, said to its listeners each time it changes.
  let isOffline = () =>
    !closed && socket?.readyState != OPEN && (!!down || !network.online())
  let wasOffline = false
  let cutting = new Set<(offline: boolean) => void>()
  let cut = () => {
    let now = isOffline()
    if (now == wasOffline) return
    wasOffline = now
    for (let fn of cutting) fn(now)
  }
  let n = 0
  let waiting: Bundle[] = []
  let draining = false
  let agreed = clock(opts.time)
  let timing = false
  let trip: number | undefined
  let rounds = 0
  let clockGeneration = 0
  let clockTimers = new Set<ReturnType<typeof setTimeout>>()
  let stopClock = () => {
    clockGeneration++
    for (let t of clockTimers) clearTimeout(t)
    clockTimers.clear()
    trip = undefined
  }
  let later = (fn: () => void, ms: number) => {
    if (opts.timer) return opts.timer(fn, ms)
    let t = setTimeout(() => {
      clockTimers.delete(t)
      fn()
    }, ms)
    clockTimers.add(t)
  }
  // A deadline on the server in time this thread could hear it (@yaks/fp
  // `heard`), on `set`'s timers, beating only while it is still `owed`.
  let within = (
    ms: number,
    owed: () => boolean,
    lapse: () => void,
    set: Timer = timer,
  ) =>
    heard(ms, lapse, {
      now: agreed.read,
      after: (ms, fn) => (set(() => owed() && fn(), ms), () => {}),
    })
  // The time, asked of every open socket: its answer calibrates the clock,
  // and a socket that has said nothing `quiet` after it was asked is dead.
  let probe = () => {
    if (closed || socket?.readyState != OPEN) return
    let before = words
    trip = agreed.read()
    send({ clock: trip })
    let generation = clockGeneration
    later(() => {
      if (generation == clockGeneration) probe()
    }, rounds++ < 7 ? 1000 : 30_000)
    within(
      quiet,
      () => generation == clockGeneration && words == before,
      hangUp,
      later,
    )
  }

  let send = (msg: unknown) => {
    if (socket && socket.readyState == OPEN) socket.send(stringify(msg))
  }
  let flush = () => {
    if (!waiting.length) return
    if (!socket || socket.readyState != OPEN) {
      waiting = []
      return
    }
    if ((socket.bufferedAmount ?? 0) >= BUFFER) {
      schedule()
      return
    }
    let bundles = waiting
    waiting = []
    send({ relay: bundles })
  }
  let schedule = () => {
    if (draining) return
    draining = true
    timer(() => {
      draining = false
      flush()
    }, 16)
  }

  // An outage still under way `most` after it began is a failure, said once,
  // unless this machine has no network: then it is the machine's, and the
  // network coming back times what follows afresh. `most` is time this thread
  // could hear the server in: one that stalls is dropped by the server and
  // then reopens and reads its answers late, its own doing, not the server's.
  let overdue = (outage: Outage) =>
    within(most, () => down === outage && !closed, async () => {
      if (!network.online()) return
      let asked = agreed.read()
      let http = outage.opened === undefined ? await reaches() : undefined
      if (http === false) {
        if (down !== outage || closed) return
        down = { ...outage, at: agreed.read(), tries: 0, recent: undefined }
        return overdue(down)
      }
      if (down !== outage || closed) return
      if (http !== undefined) return judged(outage, asked, http)
      // A socket that reopened only just now has had no time to be answered:
      // it gets `quiet` from its opening to resume before the outage is said.
      let since = outage.opened === undefined ? quiet : asked - outage.opened
      if (since >= quiet) return dropped(outage)
      within(
        quiet - since,
        () => down === outage && !closed,
        () => dropped(outage),
      )
    })

  // The server answers over HTTP, so the socket is judged by an attempt made
  // on a network that reaches it. An attempt that hung on its handshake says
  // nothing of the server: the network this machine had then may have lost
  // it, and the backoff grown on such attempts can hold the next one off for
  // most of `most`, so a laptop whose network comes back late in an outage
  // would be said dropped just before its next attempt opened. So when the
  // last attempt hung and was made before the server was asked, it is given
  // up, the backoff starts again, and a fresh attempt is made at once; the
  // outage has `quiet` more to resume before it is said. Attempts that were
  // closed are the server's answer, and are said as they stand.
  let judged = (outage: Outage, asked: number, http: string) => {
    let last = outage.recent?.at(-1)
    let hung = last !== undefined && last.opened === undefined &&
      (last.ended === undefined || last.ended == 'handshake timed out')
    if (outage.opened !== undefined || !hung || last!.at >= asked) {
      return dropped(outage, http)
    }
    let s = socket
    socket = null
    if (s && !last!.ended) last!.ended = 'given up for a fresh attempt'
    s?.close()
    turn++
    retrying = false
    wait = first
    open()
    within(quiet, () => down === outage && !closed, () => dropped(outage, http))
  }

  let dropped = (outage: Outage, http?: string) => {
    let ms = agreed.read() - outage.at
    let waiting = waited(outage)
    if (outage.unreadable) {
      waiting = `received an unreadable WebSocket message; ${waiting}`
    }
    let attempts = outage.recent?.map(({ id, at, opened, ended }) =>
      `${id} at ${secs(at - outage.at)}: ${
        opened == null ? 'handshake' : `open after ${secs(opened - at)}`
      }, ${ended ?? 'waiting'}`
    )
    opts.report(
      new Dropped(
        wsUrl(opts.url),
        outage.code,
        ms,
        [waiting, http, ...(attempts ?? [])].filter(Boolean).join('; '),
      ),
    )
  }

  // Whether the server answers this machine over HTTP within `quiet`: any
  // answer, a refusal included, says it is there. A runtime with no `fetch`
  // cannot ask, and takes the server to be there.
  let reaches = async (): Promise<false | string | undefined> => {
    if (!fetch) return
    try {
      let ask = new Request(httpUrl(opts.url), {
        cache: 'no-store',
        signal: AbortSignal.timeout(quiet),
      })
      let res = await fetch(Object.assign(ask, { [REACHABILITY_PROBE]: true }))
      let ray = rayOf(res.headers.get('cf-ray'))
      await res.body?.cancel()
      return `HTTP probe returned ${res.status}${ray ? ` (ray ${ray})` : ''}`
    } catch {
      return false
    }
  }

  // What an overdue outage waits on: a socket that never reopened, or the
  // queries a reopened one has not had answered, the first few masked as a
  // trace keeps them.
  let waited = (outage: Outage): string => {
    if (outage.opened === undefined) {
      let n = outage.tries
      return `it has not reopened: ${n} attempt${n == 1 ? '' : 's'}${
        socket?.readyState == 0 ? ', the last still connecting' : ''
      }`
    }
    let held = [...asks].filter(([id, q]) => q !== true && !refused.has(id))
    let unanswered = held.filter(([id]) => resetting.has(id))
    let some = unanswered.slice(0, 3).map(([, q]) =>
      mask(String(q)).slice(0, 200)
    )
    return `it reopened after ${
      secs(outage.opened - outage.at)
    }, and ${unanswered.length} of ${held.length} queries are not answered again: ${
      some.join(', ')
    }${unanswered.length > some.length ? ', …' : ''}; the server last spoke ${
      secs(agreed.read() - spoke)
    } ago`
  }

  // Open, and every query answered since, with the set as it now stands or a
  // refusal: the outage is over, and no change in it was missed. A raw feed
  // has no set to answer with, and holds nothing up.
  let resume = () => {
    if (!down || socket?.readyState != OPEN) return
    for (let id of resetting) {
      if (asks.get(id) !== true && !refused.has(id)) return
    }
    down = undefined
  }

  // A frame that must not land (./revision.ts): its subscription is asked
  // again, whole, its set kept so the answer can say what left it. One sent
  // before the asking is let go; a frame missed is the server's failure.
  let again = (id: string, why: Verdict) => {
    if (why == 'asked') return
    if (why == 'skipped') {
      opts.report(new Error(`a frame of subscription ${id} never arrived`))
    }
    ask(id)
  }
  let ask = (id: string) => {
    let query = asks.get(id)
    if (query === undefined || refused.has(id)) return
    revised.asked(id)
    resetting.add(id)
    send({ subscribe: query, id, ...asking() })
  }

  // A frame, with the reopen bookkeeping done: a reset frame reports whatever
  // the client was holding and did not hear about again as gone, and every
  // frame keeps the membership set current so the next reset can do the same.
  let landed = (frame: Frame): unknown | Promise<unknown> => {
    // An unsubscribe can race a frame already in transit. It must not refill
    // the cache or recreate membership bookkeeping after its last owner left.
    if (frame.refused) {
      if (asks.has(frame.id)) {
        let ms = (frame.refused.retry as { after?: number } | undefined)?.after
        if (ms && ms > 0) {
          let query = asks.get(frame.id)
          timer(() => {
            if (asks.get(frame.id) === query) ask(frame.id)
          }, ms)
          return
        }
        refused.add(frame.id)
        resume()
        return opts.land(frame)
      }
      // One closed while its refusal was on the way, as a page's one-shot
      // read or a socket refused for an outdated page is: nobody asked it
      // any more, so nobody hears it. Only a refusal naming no subscription
      // (a malformed or relay request) is the client's own failure.
      if (frame.id) return
      let { error: name, message, ...detail } = frame.refused
      opts.report(Object.assign(new Error(message), detail, { name }))
      return
    }
    if (!asks.has(frame.id)) return
    let wrong = revised.check(frame)
    if (wrong) return again(frame.id, wrong)
    revised.landed(frame)
    refused.delete(frame.id)
    let set = members.get(frame.id) ?? new Set<Eid>()
    members.set(frame.id, set)
    let gone = [...(frame.gone ?? [])]
    let arrived = (frame.bundles ?? []).map((b) => b.entity.eid)
    if (!frame.refused && (resetting.delete(frame.id) || frame.reset)) {
      let seen = new Set(arrived)
      for (let eid of set) if (!seen.has(eid)) gone.push(eid)
      set.clear()
      frame = { ...frame, reset: true }
    }
    for (let eid of arrived) set.add(eid)
    for (let eid of gone) set.delete(eid)
    resume()
    return opts.land({ ...frame, gone })
  }

  // `held`: the connection that dropped had held for a while, which is what a
  // server handing over to its replacement looks like, so the next one opens
  // within `spread`, at a moment drawn at random: a deploy drops every page's
  // socket at once, and they come back spread out rather than together. A
  // connection that fails, or drops before it held, waits out the backoff,
  // each wait drawn too, so a server that accepts and hangs up is never
  // hammered, and pages that failed together do not try again together.
  let retry = (held = false) => {
    if (closed || retrying) return
    let ms = held ? random() * spread : wait * (1 + random()) / 2
    if (!held) wait = backoff(wait, most)
    if (ms <= 0) return open()
    retrying = true
    let mine = ++turn
    timer(() => {
      if (mine != turn) return
      retrying = false
      open()
    }, ms)
  }

  // The network is back, so the outage so far was this machine's: the wire
  // tries again at once from the first delay, and times what follows afresh.
  let stopBack = network.back(() => {
    if (closed || !down) return
    let now = agreed.read()
    down = {
      ...down,
      at: now,
      tries: 0,
      recent: undefined,
      opened: socket?.readyState == OPEN ? now : undefined,
    }
    overdue(down)
    turn++
    retrying = false
    wait = first
    open()
    cut()
  })
  let stopAway = network.away?.(cut) ?? (() => {})

  let open = () => {
    if (closed || !connect) return
    if (socket && socket.readyState <= OPEN) return
    if (down) down.tries++
    let attempt = down
      ? { id: identify(), at: agreed.read() } as Attempt
      : undefined
    let address = wsUrl(opts.url)
    if (attempt && down) {
      let url = new URL(address)
      url.searchParams.set(SOCKET_ATTEMPT, attempt.id)
      address = url.href
      down.recent = [...(down.recent ?? []).slice(-3), attempt]
    }
    let early = opts.connect ? undefined : ahead(address)
    let s = early ?? connect(address)
    socket = s
    let opened: number | undefined
    let begin = () => {
      if (socket != s || closed) return
      opened = agreed.read()
      if (attempt) attempt.opened = opened
      if (down) down.opened = opened
      waiting = []
      spoke = opened
      hangUp = () => {
        if (socket != s) return
        lost(undefined, 'clock response timed out')
        s.close()
      }
      agreed.reset()
      rounds = 0
      probe()
      // Said before anything is asked, so no answer hands back an older copy.
      let said = opts.again?.() ?? []
      if (said.length) s.send(stringify({ relay: said }))
      if (tab) s.send(stringify({ tab }))
      for (let [id, query] of asks) {
        if (refused.has(id)) continue
        resetting.add(id) // its answer will be the whole set, as it now stands
        revised.asked(id)
        s.send(stringify({ subscribe: query, id, ...asking() }))
      }
      resume() // at once, when nothing is asked
      say(true)
    }
    s.addEventListener('open', begin)
    let inbox: Frame[] = []
    let landing = false
    let ack = (frame: Frame) => {
      if (frame.ack && socket == s && s.readyState == OPEN) {
        s.send(stringify({ ack: frame.ack }))
      }
    }
    let drain = () => {
      if (landing || socket != s || closed) return
      while (inbox.length) {
        let frame = inbox.shift()!
        try {
          let out = landed(frame)
          if (out instanceof Promise) {
            landing = true
            out.then(() => {
              ack(frame)
              landing = false
              drain()
            }, (err) => {
              opts.report(err)
              ack(frame)
              landing = false
              drain()
            })
            return
          }
          ack(frame)
        } catch (err) {
          opts.report(err)
          ack(frame)
        }
      }
    }
    let packetOf = (value: unknown) => {
      if (socket != s || closed) return
      if (value && typeof value == 'object' && 'clock' in value) {
        if (
          trip !== undefined && value.clock === trip &&
          'received' in value && typeof value.received == 'number' &&
          'sent' in value && typeof value.sent == 'number'
        ) {
          agreed.sample(trip, value.received, value.sent)
          trip = undefined
        }
        return
      }
      if (value && typeof value == 'object' && 'resay' in value) {
        if (value.resay) opts.resay?.()
        return
      }
      let packet = value as
        | Frame
        | { frames: Frame[]; ack?: string }
      if ('frames' in packet) {
        if (!Array.isArray(packet.frames) || !packet.frames.length) {
          throw new SyntaxError('expected nonempty frames')
        }
        inbox.push(...packet.frames.map((frame, i) => ({
          ...frame,
          ack: i == packet.frames.length - 1 ? packet.ack : undefined,
        })))
      } else inbox.push(packet)
      drain()
    }
    let unreadable = () => {
      if (socket != s || closed) return
      // A missing packet can carry the ACK and any of the subscriptions.
      // Reconnect to ask for whole answers while keeping the painted rows.
      lost(undefined, 'unreadable message')
      s.close()
    }
    let message = (data: unknown) => {
      if (socket != s || closed) return
      let packet
      try {
        packet = unpacked(data)
      } catch {
        return unreadable()
      }
      let { text, value, payload } = packet
      try {
        if (opts.decode) {
          return after(opts.decode(value, payload, text), packetOf)
        }
        packetOf(
          opts.vocab ? decode(opts.vocab, value, payload) : value,
        )
      } catch (err) {
        opts.report(err)
      }
    }
    let pending: Promise<void> | undefined
    s.addEventListener('message', (e) => {
      if (socket == s) spoke = agreed.read(), words++
      if (e.data instanceof Blob || pending) {
        let data = e.data
        pending = (pending ?? Promise.resolve()).then(() =>
          data instanceof Blob
            ? data.arrayBuffer().then(message, unreadable)
            : message(data)
        ).catch(opts.report).finally(() => {
          if (pending === next) pending = undefined
        })
        let next = pending
      } else {
        let result = message(e.data)
        if (result instanceof Promise) {
          let next = pending = result.catch(opts.report).finally(() => {
            if (pending === next) pending = undefined
          })
        }
      }
    })
    // The socket is gone: it closed, or it stopped answering and was given up.
    let lost = (code?: number, ended?: string) => {
      if (socket != s) return
      if (attempt) attempt.ended = ended ?? `closed (${code ?? 'no code'})`
      socket = null
      // An open socket closing begins an outage, and so does a failed
      // attempt, which is its first.
      let outage: Outage = down ?? {
        at: agreed.read(),
        code,
        tries: opened === undefined ? 1 : 0,
      }
      let begun = outage !== down
      outage.opened = undefined
      if (ended == 'unreadable message') outage.unreadable = true
      down = outage
      stopClock()
      waiting = []
      inbox = []
      // A connection that held for a while restarts the backoff, and the
      // next one is on its way before the page hears of the loss; one that
      // failed, or dropped as soon as it opened, keeps backing off.
      let held = opened !== undefined && agreed.read() - opened >= steady
      if (held) wait = first
      retry(held)
      if (begun) overdue(outage)
      for (let id of asks.keys()) {
        if (!refused.has(id)) opts.pending?.(id)
      }
      if (opened !== undefined) say(false)
      else cut()
    }
    s.addEventListener('close', (e) => lost((e as CloseEvent).code))
    // A handshake the network holds unanswered can wait minutes before the
    // socket says it failed: one still connecting `quiet` after it was made
    // is given up as a failed attempt, and the next is made after its wait.
    within(quiet, () => socket == s && s.readyState == 0, () => {
      lost(undefined, 'handshake timed out')
      s.close()
    }, later)
    // One its page opened ahead may be open already, and says so no more.
    if (early?.readyState == OPEN) begin()
  }

  return {
    open,
    subscribe: (query, id) => {
      if (closed) throw new Error('wire is closed')
      // Opened before this is held: a socket its page opened ahead asks all
      // that is held as it is taken, and this is asked once, below.
      open()
      let key = id ?? `s${++n}`
      refused.delete(key)
      asks.set(key, query)
      members.set(key, new Set())
      resetting.add(key)
      revised.asked(key)
      opts.pending?.(key)
      send({ subscribe: query, id: key, ...asking() })
      return key
    },
    ask,
    unsubscribe: (id) => {
      asks.delete(id)
      refused.delete(id)
      members.delete(id)
      resetting.delete(id)
      revised.closed(id)
      send({ unsubscribe: id })
      resume()
    },
    tab: (now) => {
      tab = now
      send({ tab })
    },
    relay: (bundles) => {
      if (!bundles.length || !socket || socket.readyState != OPEN) return
      waiting = coalesced([...waiting, ...bundles])
      flush()
    },
    now: () => {
      if (!closed && !timing) {
        timing = true
        open()
      }
      return agreed.now()
    },
    reopen: () => {
      let s = socket
      if (closed || !s) return
      // Every listener on the old socket asks whether it is still the one.
      socket = null
      stopClock()
      waiting = []
      s.close()
      open()
    },
    connected: () => socket?.readyState == OPEN,
    onConnection: (fn) => {
      hearing.add(fn)
      return () => hearing.delete(fn)
    },
    offline: isOffline,
    onOffline: (fn) => {
      cutting.add(fn)
      return () => cutting.delete(fn)
    },
    close: () => {
      closed = true
      hearing.clear()
      cutting.clear()
      stopBack()
      stopAway()
      stopClock()
      waiting = []
      let s = socket
      socket = null
      for (let id of asks.keys()) opts.pending?.(id)
      asks.clear()
      refused.clear()
      members.clear()
      resetting.clear()
      s?.close()
    },
  }
}
