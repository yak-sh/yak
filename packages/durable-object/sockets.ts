// The socket plumbing, and only the plumbing. What a subscription means — a
// saved query whose results are sent again when a committed write changes them
// — belongs to @yaks/api; this file carries frames between that registry and a
// Durable Object's WebSockets, which no standard covers.
//
// The whole difficulty is hibernation. A socket accepted with
// `ctx.acceptWebSocket` outlives the object: the runtime evicts the object
// between two frames and rebuilds it on the next one, so every subscription
// held in memory is gone while the client still believes it is watching. The
// socket's attachment preserves its subscriptions or their storage key. A
// woken object rebuilds the registry from it (`wake`) before doing anything
// else. It can resume from a snapshot already on the wire or send current
// results to resync the client.
//
// A hibernated socket fires no events either, so @yaks/api's `attach()`, which
// registers event listeners, cannot be used here: the object's own
// `webSocketMessage` and `webSocketClose` handlers take its place, calling
// {@link Sockets.message} and {@link Sockets.close}.

import {
  type Ask,
  clockReply,
  decode,
  fault,
  type Frame,
  json,
  type Opening,
  type PeerWriter,
  queue,
  receive,
  type RecoverableListening,
  refusal,
  type Revision,
  type Sink,
} from '@yaks/api'
import { BEHIND, PATIENCE } from '@yaks/api'
import type { ReadOpts } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { after, isPromise, over, resolvers } from '@yaks/fp'
import { stringify } from '@yaks/vocab/wire'
import type { DurableStorage } from './sql.ts'
import { checkpoints, holds, MissingSubscriptions } from './holds.ts'
import { type Delta, pack, unpack } from './watches.ts'

/**
 * The part of a hibernatable WebSocket this package uses: a frame out, and the
 * attachment that is the socket's only durable memory. A Cloudflare Worker's
 * server-side `WebSocket` satisfies it.
 */
export type Wire = {
  /** only an open socket can receive a frame; closing sockets may still be
   * returned by `getWebSockets()` */
  readyState: number
  /** send one frame, already serialized */
  send(data: string): void
  /** close a connection whose messages keep exceeding its relay allowance */
  close?(code?: number, reason?: string): void
  /** bytes waiting inside the socket transport */
  bufferedAmount?: number
  /** hold a value on the socket itself — it survives hibernation (2KB cap) */
  serializeAttachment(value: unknown): void
  /** read that value back, `null` when nothing was held */
  deserializeAttachment(): unknown
}

/**
 * The part of a `DurableObjectState` this package uses: accepting a socket for
 * hibernation, and finding the ones a woken object inherited.
 */
export type Hibernation = {
  /** hand a socket to the runtime, so it outlives this object's memory */
  acceptWebSocket(ws: Wire, tags?: string[]): void
  /** every socket this object is serving, hibernated or not, or those
   * accepted under `tag` */
  getWebSockets(tag?: string): Wire[]
  /** the object's storage, used when watches or delivery state exceed 2 KB */
  storage: DurableStorage
  /** Keep an asynchronous transport delivery alive after its entry answers. */
  waitUntil?(work: Promise<unknown>): void
}

/** The plumbing an object wires its handlers to. */
export type Sockets = {
  /** answer a `/ws` request: accept the socket for hibernation, return the 101 */
  accept(
    request: Request,
    opts?: ReadOpts,
    writer?: PeerWriter,
    socket?: { tags: string[]; opened: (ws: Wire) => void },
  ): Response
  /** Wait for room before reading another opening: a page's answers go out
   * together when it acknowledges the one before, so a few may be read ahead
   * (`AHEAD`), within what the whole object holds (`AHEAD_ALL`). */
  drained?(ws: Wire): void | Promise<void>
  /** a frame arrived — the object's `webSocketMessage` */
  message(
    ws: Wire,
    data: unknown,
    scope?: (
      kind: SocketKind,
      work: () => void | Promise<void>,
    ) => void | Promise<void>,
  ): void | Promise<void>
  /** a socket went away — the object's `webSocketClose` */
  close(ws: Wire): void | Promise<void>
  /** re-open the subscriptions of every socket this object inherited; call it
   * at the top of `fetch`, so a batch applied on a woken object still pushes.
   * Cold peer-only recovery may omit proven static snapshots, not interests. */
  wake(deferStatic?: boolean): void | Promise<void>
}

type Renewals = {
  at: (at: number, read: () => Promise<void>) => () => void
  run: () => Promise<number | null>
}

type LiveSockets = Sockets & {
  /** Refresh timed watches from the object's alarm and return the next due time. */
  renew(): Promise<number | null>
  /** Each open socket's read as `update` makes it, kept on the socket, then
   * checked again (`authorize`): a host told that a caller's standing moved
   * (a seat taken away) says so here, rather than reading it on each frame.
   * A socket refused closes. */
  restand(
    update: (read: ReadOpts | undefined) => ReadOpts | undefined,
  ): Promise<void>
}

/** Schedule subscription reads on the object's existing alarm. On a cold
 * alarm, the adapter restores the socket's watches and reads their current
 * answers, which supply fresh deadlines. The runtime holds no timer between
 * reads. */
export let socketRenewals = (
  arm: (at: number) => Promise<void>,
  {
    now = Date.now,
    keep,
  }: { now?: () => number; keep?: (work: Promise<void>) => void } = {},
): Renewals => {
  let held = new Map<() => Promise<void>, number>()
  let running = false
  return {
    at: (at: number, read: () => Promise<void>) => {
      held.set(read, at)
      if (!running) {
        let armed = arm(at).catch((e) => fault(e, 'socket renewal alarm'))
        keep?.(armed)
      }
      return () => void held.delete(read)
    },
    run: async (): Promise<number | null> => {
      let at = now()
      let due = [...held].filter(([, time]) => time <= at)
      running = true
      try {
        await Promise.all(due.map(([read]) => {
          if (held.delete(read)) return read()
        }))
        let next = Infinity
        for (let time of held.values()) next = Math.min(next, time)
        return next == Infinity ? null : next
      } finally {
        running = false
      }
    },
  }
}

// The runtime's socket factory: two ends of one connection, the client half
// handed back in the 101 response, the server half handed to the runtime.
// Declared structurally (the global is looked up at call time) so this package
// needs no Cloudflare dependency to compile.
//
// A plain Worker's upgrade — a pair accepted in this isolate, for @yaks/api's
// own `/ws` route — is @yaks/workerd' `workerUpgrade`. Here the socket is
// handed to the runtime instead, which is what hibernation means.
declare let WebSocketPair: { new (): { 0: unknown; 1: Wire } }

// A socket's subscriptions, stored on the socket. The runtime caps an
// attachment at 2KB, and the application may be storing fields of its own
// there, so the subscriptions live under one key and the rest is left alone.
type Held = {
  read?: ReadOpts
  writer?: PeerWriter
  subs?: Record<string, Ask>
  subref?: string
  subdelta?: Delta | string
  relay?: string[]
  acks?: boolean
  frames?: boolean
  owed?: string
  kept?: true
  seen?: string[]
  snapshots?: (Snapshot | null)[]
}
type Snapshot = { print: string; revision?: Revision }
type Seen = [string, Snapshot | null][]
let CAP = 2048
let TOKEN = '0'.repeat(36)
/** How long a burst of watch changes may take before its map is stored, ms. */
export let SETTLE = 1000

// Why a store closes a socket it will not serve as it stands: the client
// opens another, and proves who it is again on it.
let HANDSHAKE = 'authorization handshake required'
let WRITER = 'writer handshake required'
/** The reason a socket an object would not take is closed with. */
export let REFUSED_CLOSE = 'refused'

/** Whether a close asks the client to open again with a new handshake,
 * rather than with what it proved before: the socket's standing was refused
 * (a seat taken away), so credentials read before the close are stale.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * import { rehandshake } from '@yaks/durable-object'
 * assert(rehandshake(1012, 'authorization handshake required'))
 * assert(!rehandshake(1012, 'subscriptions lost'))
 * assert(!rehandshake(1006, ''))
 * ```
 */
export let rehandshake = (code?: number, reason?: string): boolean =>
  code == 1012 && [HANDSHAKE, WRITER, REFUSED_CLOSE].includes(reason ?? '')
// A `sync: peers` value is held in memory, and this object's memory does not
// survive hibernation. The attachment keeps keys; saved components are
// hydrated from storage under those surviving holders. Unsaved components
// retain keys alone so their holder's close can still clear them. The 2KB
// attachment bounds how many keys survive alongside subscriptions.
let KEYS = 16
let open = (ws: Wire) => ws.readyState == 1

let copy = <T>(values: Record<string, T> = {}): Record<string, T> =>
  Object.assign(Object.create(null), values)

let bytes = new TextEncoder()
let size = (value: unknown) => bytes.encode(JSON.stringify(value)).length
let within = (value: unknown) => size(value) <= CAP

// A delivery can grow independently of its watches. Reserve just the space
// for its storage key, including on sockets that have yet to enable ACKs.
let fits = (held: Held) =>
  within(held) && within({
    ...held,
    owed: TOKEN,
    kept: true,
    seen: undefined,
    snapshots: undefined,
  })

// Snapshot proofs only avoid redundant transfers. Keep the watches even
// when there is room for their queries and ACKs alone.
let fitted = (held: Held): Held | undefined => {
  if (fits(held)) return held
  if (!held.snapshots) return
  let short = { ...held, snapshots: undefined }
  if (fits(short)) return short
}

let snapshot = (frame: Frame) =>
  !frame.refused && (frame.transientReset !== undefined || frame.reset)

// Compare the answer itself. A new registry's revision can differ without a
// change, and rows behind an outstanding ACK can change before it wakes.
let checkpoint = (frame: Frame): Snapshot => {
  let { revision, since: _, reset: _reset, ...answer } = frame
  return { print: sha256(stringify(answer)).slice(0, 32), revision }
}

let relayOf = (ws: Wire): string[] => {
  let held = ws.deserializeAttachment() as Held | null
  let keys = held && typeof held == 'object' ? held.relay : undefined
  return Array.isArray(keys) ? keys : []
}

// The relay keys, written back beside everything else. Over the cap they are
// simply not written: a relay must never cost somebody their subscriptions.
let remember = (ws: Wire, keys: string[]) => {
  let held = ws.deserializeAttachment()
  let was = held && typeof held == 'object' ? held as Held : {}
  let relay = keys.slice(0, KEYS)
  let next = relay.length ? { ...was, relay } : { ...was, relay: undefined }
  if (fits(next)) ws.serializeAttachment(next)
}

// What a frame subscribed to, read alongside @yaks/api's own dispatch so that
// the attachment stays current. Anything malformed is not a subscription —
// `receive` rejects it.
let asked = (
  msg: unknown,
):
  | { id: string; ask?: Ask; acks?: boolean; frames?: boolean; ack?: string }
  | null => {
  if (!msg || typeof msg != 'object') return null
  if ('ack' in msg && typeof msg.ack == 'string') {
    return { id: '', ack: msg.ack }
  }
  let sub = 'subscribe' in msg ? msg.subscribe : undefined
  if (typeof sub == 'string' || sub === true) {
    return {
      id: 'id' in msg && msg.id != null ? String(msg.id) : '',
      ask: sub,
      acks: 'acks' in msg && msg.acks === true,
      frames: 'acks' in msg && msg.acks === true &&
        'frames' in msg && msg.frames === true,
    }
  }
  if ('unsubscribe' in msg && msg.unsubscribe != null) {
    return { id: String(msg.unsubscribe) }
  }
  return null
}

/** The finite protocol label a host may use for aggregate socket costs.
 * Frame ids, queries, relay values and malformed input never become labels. */
export type SocketKind = 'ack' | 'subscribe' | 'unsubscribe' | 'relay' | 'other'
export let messageKind = (msg: unknown): SocketKind => {
  if (msg && typeof msg == 'object') {
    if ('ack' in msg && typeof msg.ack == 'string') return 'ack'
    if (
      'subscribe' in msg &&
      (typeof msg.subscribe == 'string' || msg.subscribe === true)
    ) {
      return 'subscribe'
    }
    if ('unsubscribe' in msg && msg.unsubscribe != null) return 'unsubscribe'
    if ('relay' in msg && Array.isArray(msg.relay)) return 'relay'
  }
  return 'other'
}

/** Answer a client's clock probe, `received` at the object's door: true
 * when the frame was one, on a socket still open. Nothing else is read or
 * written, so an object answers one before it opens anything. */
export let probed = (
  ws: Wire,
  data: unknown,
  received: number = Date.now(),
): boolean => open(ws) && answered(ws, decode(data), received)

let answered = (
  ws: Wire,
  input: ReturnType<typeof decode>,
  received: number,
) => clockReply(ws, 'value' in input ? input.value : null, received)

// How many bytes of answers one socket may have read and waiting behind an
// unacknowledged one before its next opening is read, and how many every
// socket of an object may have between them. An object has 128 MB for
// everything (T-10462), so past either a page's openings go one at a time.
let AHEAD = 64 * 1024
let AHEAD_ALL = 2 * 1024 * 1024

/**
 * Wire a Durable Object's sockets to a subscription registry. The object keeps
 * one of these and calls it from its three handlers:
 *
 * ```ts
 * // fetch(request)                 → live.wake(); live.accept(request)
 * // webSocketMessage(ws, data)     → live.message(ws, data)
 * // webSocketClose(ws)             → live.close(ws)
 * ```
 *
 * Frames go straight to the socket; no durable write crosses it (a batch is
 * applied with `POST /apply`, and the socket is how everyone hears about it).
 * The one exception is a `sync: peers` relay, which crosses here because its
 * lifetime is this socket's — see @yaks/api's `receive`.
 */
export let sockets = (
  subs: RecoverableListening,
  ctx: Hibernation,
  report?: (error: Error) => void,
  opts: {
    /** On peer-only recovery, register static durable watch interests without
     * repeating the snapshot already held by the page. Unknown queries open. */
    deferStatic?: boolean
    /** Restore caller read context from the authenticated socket writer. */
    read?: (
      read: ReadOpts | undefined,
      writer: PeerWriter | undefined,
    ) => ReadOpts
    /** A host whose authenticated standing expires on wake can require a
     * new handshake before this writer relays again. */
    writer?: (writer: PeerWriter) => boolean | Promise<boolean>
    /** Current read/delivery authority. Denial or failure retires the socket.
     * Checked on recovery, input, and at transport delivery (including ACKs).
     * `held` is the read the socket holds, as accepted or last `restand`. */
    authorize?: (
      read: ReadOpts | undefined,
      writer: PeerWriter | undefined,
      held: ReadOpts | undefined,
    ) => boolean | Promise<boolean>
    /** Told each refusal a socket is sent, as the client reads it: an
     * object on older code than its caller restarts on one, as it does on a
     * refused request, since a socket's refusals come after its handshake was
     * answered. */
    refused?: (refusal: { error: string; message: string }) => void
    /** The subprotocol the host selected for this upgrade, if it uses one. */
    protocol?: (request: Request) => string | undefined
    /** The alarm-backed scheduler used by this registry's timed watches. */
    renewals?: Renewals
    /** How a burst of watch changes is put off until its stored map is
     * written once (default: a timer of {@link SETTLE} ms, which also keeps
     * the object from hibernating before the write is made). */
    defer?: (write: () => void) => void
  } = {},
): LiveSockets => {
  let sinks = new Map<
    Wire,
    ReturnType<typeof queue> & {
      forget: (id: string) => void
      sent: () => void | Promise<void>
    }
  >()
  let closed = new WeakSet<Wire>()
  // Sockets this incarnation accepted, and those any check has let through:
  // the handshake already asked who the caller is, so a check refusing one
  // it admitted before letting anything through is two answers to one
  // question, which is ours to hear about.
  let accepted = new WeakSet<Wire>()
  let admitted = new WeakSet<Wire>()
  let recovered = new Map<Wire, Promise<void>>()
  let waking: Promise<void> | undefined
  let queries = new Map<Wire, Record<string, Ask>>()
  let baselines = new Map<Wire, Record<string, Ask>>()
  let repo: ReturnType<typeof holds> | undefined
  let backing = () => repo ??= holds(ctx.storage)
  let saved: ReturnType<typeof checkpoints<Seen>> | undefined
  let proofs = () => saved ??= checkpoints<Seen>(ctx.storage)
  // A page changes its watches in bursts: one that walks into another tile
  // opens the tiles it reaches and closes the ones it left, a message each.
  // Its stored map is written once the burst settles, not once a message.
  let owed = new Map<string, Record<string, Ask>>()
  let reading = (held: Held | null): ReadOpts | undefined =>
    opts.read ? opts.read(held?.read, held?.writer) : held?.read
  // The registry's timers (@yaks/api `Subs`), unset the runtime's: read as a
  // timer is set, so a clock probe never touches the registry.
  let timer = (fn: () => void, ms: number) => {
    if (subs.timer) return subs.timer(fn, ms)
    let t = setTimeout(fn, ms)
    return () => clearTimeout(t)
  }
  let defer = opts.defer ?? ((write) => void timer(write, SETTLE))
  let pay = () => {
    let due = [...owed]
    owed.clear()
    for (let [ref, map] of due) backing().write(ref, map)
  }
  let owe = (ref: string, map: Record<string, Ask>) => {
    let first = !owed.size
    owed.set(ref, map)
    if (first) defer(pay)
  }
  let release = (ref: string) => {
    owed.delete(ref)
    backing().delete(ref)
  }
  let asks = (ws: Wire): Record<string, Ask> => {
    let cached = queries.get(ws)
    if (cached) return cached
    let held = ws.deserializeAttachment() as Held | null
    let found = copy(held?.subref ? backing().read(held.subref) : held?.subs)
    if (held?.subref) baselines.set(ws, copy(found))
    for (let [id, ask] of Object.entries(unpack(held?.subdelta ?? {}))) {
      if (ask === null) delete found[id]
      else found[id] = ask
    }
    queries.set(ws, found)
    return found
  }
  // Keep the small map on the socket. Once it exceeds the attachment's
  // allowance, keep only its key there and store the queries on this object.
  let hold = (
    ws: Wire,
    nextSubs: Record<string, Ask>,
    held: Held,
  ) => {
    let next: Held = {
      ...held,
      subs: nextSubs,
      subref: undefined,
      subdelta: undefined,
    }
    let inline = fitted(next)
    if (inline) {
      ws.serializeAttachment(inline)
      if (held.subref) release(held.subref)
      baselines.delete(ws)
    } else {
      let ref = held.subref ?? crypto.randomUUID()
      let short = { ...next, subs: undefined, subref: ref }
      // A watch burst changes only part of a large stored map. Keep that
      // difference on the socket; compact only when it no longer fits.
      let baseline = baselines.get(ws)
      let delta = copy<Ask | null>()
      if (baseline) {
        for (let [id, ask] of Object.entries(nextSubs)) {
          if (!Object.hasOwn(baseline, id) || baseline[id] !== ask) {
            delta[id] = ask
          }
        }
        for (let id of Object.keys(baseline)) {
          if (!Object.hasOwn(nextSubs, id)) delta[id] = null
        }
      }
      let overlay = baseline &&
        (fitted({ ...short, subdelta: delta }) ??
          fitted({ ...short, subdelta: pack(delta) }))
      if (overlay) {
        ws.serializeAttachment(overlay)
      } else {
        // Repeated query paths often compress the complete watch map below
        // the attachment limit. Its existing delta format carries the map
        // over an empty base, preserving ACK room before anything spills.
        let packed = fitted({
          ...next,
          subs: undefined,
          subdelta: pack(nextSubs),
        })
        if (packed) {
          ws.serializeAttachment(packed)
          if (held.subref) release(held.subref)
          baselines.delete(ws)
        } else {
          let attached = fitted(short)
          if (!attached) return false
          baselines.set(ws, nextSubs)
          owe(ref, nextSubs)
          ws.serializeAttachment(attached)
        }
      }
    }
    queries.set(ws, nextSubs)
    return true
  }

  let delivery = (
    ws: Wire,
    owed?: string,
    seen = new Map<string, Snapshot | undefined>(),
  ) => {
    let was = ws.deserializeAttachment() as Held | null
    let next: Held = {
      ...was,
      owed,
      kept: undefined,
      seen: seen.size ? [...seen.keys()] : undefined,
      snapshots: seen.size
        ? [...seen.values()].map((s) => s ?? null)
        : undefined,
    }
    let previous = was?.kept ? was.owed : undefined
    let inline = within(next)
    let spill = owed && seen.size && !inline ? owed : undefined
    if (spill) {
      proofs().write(
        spill,
        [...seen].map(([id, proof]) => [id, proof ?? null]),
      )
      next = { ...next, kept: true, seen: undefined, snapshots: undefined }
    }
    try {
      if (inline || within(next)) ws.serializeAttachment(next)
      // A socket inherited from before the reservation can still have its
      // watches in the space now owed to the delivery key.
      else if (!hold(ws, asks(ws), next)) {
        throw new RangeError('socket attachment has no room for an ACK key')
      }
    } catch (error) {
      if (spill && spill !== previous) proofs().delete(spill)
      throw error
    }
    if (previous && previous !== spill) proofs().delete(previous)
  }

  let drop = (ws: Wire) => {
    if (closed.has(ws)) return
    closed.add(ws)
    let to = sinks.get(ws)
    let dropped: void | Promise<void> = undefined
    if (to) {
      to.close()
      dropped = subs.drop(to.send)
    }
    sinks.delete(ws)
    queries.delete(ws)
    baselines.delete(ws)
    let held = ws.deserializeAttachment() as Held | null
    if (held?.subref || held?.kept) {
      // The socket can outlive this incarnation. Clear its pointer before
      // deleting the row, so a later wake cannot read a row we removed.
      ws.serializeAttachment({
        ...held,
        subref: undefined,
        subdelta: undefined,
        subs: undefined,
        kept: undefined,
        owed: undefined,
      })
      if (held.subref) release(held.subref)
      if (held.kept && held.owed) proofs().delete(held.owed)
    }
    return dropped
  }

  let retire = (ws: Wire, error: unknown) => {
    if (!(error instanceof MissingSubscriptions)) throw error
    finish(ws)
    try {
      ws.close?.(1012, 'subscriptions lost')
    } catch { /* the socket may already be closed */ }
    report?.(error)
  }

  // A protocol retirement has no caller to await its final saved writes.
  let finish = (ws: Wire) => {
    let out = drop(ws)
    if (out) out.catch((error) => fault(error, 'socket close'))
  }

  // The sink for a socket, created once. A socket this object has not seen
  // before may still be one it inherited, so its stored subscriptions are
  // re-opened here — the client is sent its current results, which is the
  // resync.
  let authorize = (ws: Wire): boolean | Promise<boolean> => {
    if (!opts.authorize) return true
    // A socket is closed once: two checks in flight together (a wake's and a
    // message's) both refuse it, and only the first closes it.
    let refused = (why?: unknown) => {
      if (closed.has(ws)) return false
      if (why !== undefined) {
        report?.(why instanceof Error ? why : new Error(String(why)))
      }
      finish(ws)
      try {
        ws.close?.(1012, HANDSHAKE)
      } catch { /* closed */ }
      return false
    }
    try {
      let held = ws.deserializeAttachment() as Held | null
      let out = opts.authorize(reading(held), held?.writer, held?.read)
      let admit = (ok: boolean) => {
        if (closed.has(ws)) return refused()
        if (!ok) {
          return refused(
            accepted.has(ws) && !admitted.has(ws)
              ? new Error('a socket its handshake admitted was refused')
              : undefined,
          )
        }
        admitted.add(ws)
        return true
      }
      return isPromise(out) ? out.then(admit, refused) : admit(out)
    } catch (error) {
      return refused(error)
    }
  }

  let sink = (
    ws: Wire,
    openings?: Opening[],
    deferStatic = false,
  ): Sink | Promise<Sink> => {
    let to = sinks.get(ws)?.send
    if (to) return after(recovered.get(ws), () => to!)
    let held = ws.deserializeAttachment() as Held | null
    let saved: Seen | undefined
    if (held?.owed && held.kept) {
      saved = proofs().read(held.owed)
      if (!saved) {
        let error = new Error('socket delivery checkpoint missing')
        if (report) report(error)
        else fault(error, 'socket wake')
      }
    }
    let seen = new Map<string, Snapshot | undefined>(
      saved
        ? saved.map(([id, proof]) => [id, proof ?? undefined])
        : (held?.owed ? held.seen ?? [] : []).map((id, i) => [
          id,
          held?.snapshots?.[i] ?? undefined,
        ]),
    )
    if (!held?.owed && held?.seen?.length) {
      delivery(ws)
    }
    // Gate the transport, not just the registry sink: ACKs and timer flushes
    // can release frames long after the subscription's last read.
    let waiting: string[] = []
    let sending = 0
    let delivering = false
    let deliver = async () => {
      try {
        while (waiting.length && !closed.has(ws) && open(ws)) {
          // Frames already queued can leave together. Anything queued while
          // this check is away belongs to the next authorization.
          let batch = waiting.splice(0)
          sending = batch.length
          if (!await authorize(ws) || closed.has(ws) || !open(ws)) return
          for (let data of batch) ws.send(data)
          sending = 0
        }
      } catch {
        finish(ws)
        try {
          ws.close?.(1012, HANDSHAKE)
        } catch { /* closed */ }
      } finally {
        waiting.length = sending = 0
        delivering = false
      }
    }
    // A page that fell behind its frames (@yaks/api `queue`) is let go here
    // as when it closes, and its socket closed.
    let close = (code?: number, reason?: string) => {
      finish(ws)
      try {
        ws.close?.(code, reason)
      } catch { /* closed */ }
    }
    let transport = !opts.authorize
      ? {
        get bufferedAmount() {
          return ws.bufferedAmount
        },
        send: (data: string) => ws.send(data),
        close,
      }
      : {
        get bufferedAmount() {
          return ws.bufferedAmount
        },
        close,
        send: (data: string) => {
          if (waiting.length + sending >= 64) {
            return close(1012, 'authorization delivery backlog')
          }
          waiting.push(data)
          if (delivering) return
          delivering = true
          let pending = Promise.resolve().then(deliver)
          ctx.waitUntil?.(pending)
        },
      }
    let idle: ReturnType<typeof resolvers<void>> | undefined
    let cancelIdle: (() => void) | undefined
    let ready = () => {
      cancelIdle?.()
      cancelIdle = undefined
      idle?.resolve()
      idle = undefined
    }
    let roomy = () => {
      if (!fresh.busy()) return true
      if (fresh.ahead() >= AHEAD) return false
      let all = 0
      for (let one of sinks.values()) all += one.ahead()
      return all < AHEAD_ALL
    }
    let fresh = queue(transport, timer, () => open(ws), {
      owed: held?.owed,
      sent: (frames, token) => {
        if ((ws.deserializeAttachment() as Held | null)?.frames) seen.clear()
        for (let f of frames) {
          if (snapshot(f)) seen.set(f.id, checkpoint(f))
          else if (f.revision !== undefined || f.refused) seen.delete(f.id)
        }
        delivery(ws, token, seen)
      },
      // An ACK that let the next frame out was recorded by `sent` already.
      acked: (owed) => {
        if (roomy()) ready()
        if (owed) return
        seen.clear()
        delivery(ws)
      },
    })
    let skip = new Map(seen)
    let previous = new Map<string, Revision | undefined>()
    let reopening = new Map(Object.entries(asks(ws)))
    let send: Sink = (frame) => {
      if (frame.refused) opts.refused?.(frame.refused)
      let id = frame.id
      if (reopening.has(id) && reopening.get(id) !== true) {
        reopening.delete(id)
        let sent = skip.get(id)
        skip.delete(id)
        // A proof from the old attachment lets an identical snapshot keep
        // its predecessor on the wire. A changed answer needs a full reset.
        if (
          sent && snapshot(frame) && !frame.reset &&
          sent.print === checkpoint(frame).print
        ) {
          previous.set(id, sent.revision)
          return
        }
        frame = { ...frame, reset: true }
      }
      if (frame.revision !== undefined && previous.has(id)) {
        if (frame.since !== undefined) {
          frame = { ...frame, since: previous.get(id) }
        }
        previous.delete(id)
      }
      fresh.send(frame)
    }
    let sent = () => {
      if (roomy()) return
      if (!idle) {
        idle = resolvers<void>()
        cancelIdle = timer(() => close(BEHIND, 'fell behind'), PATIENCE)
      }
      return idle.promise
    }
    sinks.set(ws, {
      ...fresh,
      close: () => {
        fresh.close()
        ready()
      },
      sent,
      send,
      forget: (id) => {
        skip.delete(id)
        previous.delete(id)
        if (!seen.delete(id)) return
        let held = ws.deserializeAttachment() as Held | null
        delivery(ws, held?.owed, seen)
      },
    })
    if (held?.acks) fresh.enable(held.frames)
    // The relay keys first: whatever else this socket did, the registry has to
    // know what it is saying before a close can stop saying it.
    let relay = relayOf(ws)
    let out = after(subs.relayed(send, relay), () => {
      if (closed.has(ws)) return
      if (
        relay.some((key) => {
          let comp = key.slice(key.indexOf(' ') + 1)
          return subs.vocab?.comp(comp)?.durable == 'connection'
        })
      ) transport.send(JSON.stringify({ id: '', resay: true }))
      return after(
        over(Object.entries(asks(ws)), ([id, ask]) => {
          if (openings) {
            openings.push({
              sink: send,
              id,
              query: ask,
              opts: reading(held),
              writer: held?.writer,
            })
          } else {
            return subs.restore([{
              sink: send,
              id,
              query: ask,
              opts: reading(held),
              writer: held?.writer,
            }], deferStatic)
          }
        }),
        () => {},
      )
    })
    if (isPromise(out)) {
      recovered.set(ws, out)
      out.then(() => recovered.delete(ws), () => recovered.delete(ws))
    }
    return after(out, () => send)
  }

  let adapter: LiveSockets = {
    accept: (request, read, writer, socket) => {
      if ((request.headers.get('upgrade') ?? '').toLowerCase() != 'websocket') {
        return json(
          { error: 'NotAllowed', message: 'this is a WebSocket endpoint' },
          405,
        )
      }
      let pair = new WebSocketPair()
      // Accepted for hibernation: the runtime holds this socket while the
      // object is evicted and wakes the object with the next frame, so an idle
      // client costs nothing.
      if (read || writer) {
        pair[1].serializeAttachment({ read, writer })
      }
      ctx.acceptWebSocket(pair[1], socket?.tags)
      accepted.add(pair[1])
      socket?.opened(pair[1])
      // The 101 carries the other end; `webSocket` is the runtime's own
      // ResponseInit field, which no standard declares.
      let protocol = opts.protocol?.(request)
      return new Response(
        null,
        {
          status: 101,
          webSocket: pair[0],
          ...protocol
            ? { headers: { 'sec-websocket-protocol': protocol } }
            : {},
        } as
          & ResponseInit
          & { webSocket: unknown },
      )
    },

    message: (ws, data, scope) => {
      if (closed.has(ws)) return
      if (!open(ws)) return
      let received = Date.now()
      let input = decode(data)
      if (answered(ws, input, received)) return
      let run = () => {
        let held = ws.deserializeAttachment() as Held | null
        let msg = 'value' in input ? input.value : undefined
        // A held identity is vouched at the handshake. A host may refresh its
        // current standing on wake without making the page reopen its socket.
        let relay = msg && typeof msg == 'object' &&
          'relay' in msg && Array.isArray(msg.relay)
        let valid = relay
          ? held?.writer === undefined
            ? false
            : opts.writer?.(held.writer) ?? true
          : true
        return after(valid, (valid) => {
          if (!valid) {
            finish(ws)
            ws.close?.(1012, WRITER)
            return
          }
          return after(
            after(
              authorize(ws),
              (ok) =>
                ok
                  ? sink(ws, undefined, !!opts.deferStatic && !!relay)
                  : undefined,
            ),
            (to) => {
              if (!to) return
              let ask = asked('value' in input ? input.value : null)
              let sender = sinks.get(ws)!
              if (ask?.ack) return sender.ack(ask.ack)
              if (ask) sender.forget(ask.id)
              if (ask?.acks) sender.enable(ask.frames)
              let was = subs.relaying(to).join('\n')
              return after(
                receive(
                  subs,
                  to,
                  data,
                  undefined,
                  input,
                  reading(ws.deserializeAttachment() as Held | null),
                  (ws.deserializeAttachment() as Held | null)?.writer,
                ),
                (verdict) => {
                  if (verdict == 'close') {
                    finish(ws)
                    ws.close?.(1008, 'relay flood')
                    return
                  }
                  // Only when it moved: a frame that relays nothing should not rewrite
                  // an attachment, and most frames relay nothing.
                  let now = subs.relaying(to)
                  if (now.join('\n') != was) remember(ws, now)
                  if (!ask) return
                  let subscriptions = copy(asks(ws))
                  if (ask.ask === undefined) delete subscriptions[ask.id]
                  else subscriptions[ask.id] = ask.ask
                  let held = ws.deserializeAttachment() as Held | null
                  if (
                    hold(ws, subscriptions, {
                      ...held,
                      ...(ask.acks ? { acks: true } : {}),
                      ...(ask.frames ? { frames: true } : {}),
                    })
                  ) return
                  subs.close(to, ask.id)
                  to({
                    id: ask.id,
                    refused: refusal(
                      new RangeError(
                        'too many subscriptions to survive hibernation',
                      ),
                    ),
                  })
                },
              )
            },
          )
        })
      }
      let kind = messageKind('value' in input ? input.value : null)
      let recover = () => {
        try {
          let out = run()
          if (isPromise(out)) return out.catch((error) => retire(ws, error))
        } catch (error) {
          retire(ws, error)
        }
      }
      return scope ? scope(kind, recover) : recover()
    },

    close: drop,

    drained: (ws) => sinks.get(ws)?.sent(),

    renew: async () => {
      if (!opts.renewals) return null
      await adapter.wake()
      return await opts.renewals.run()
    },

    restand: async (update) => {
      await Promise.all(
        ctx.getWebSockets().map((ws) => {
          if (closed.has(ws) || !open(ws)) return
          let held = ws.deserializeAttachment() as Held | null
          let read = update(held?.read)
          if (read !== held?.read) ws.serializeAttachment({ ...held, read })
          return authorize(ws)
        }),
      )
    },

    wake: (deferStatic = false) => {
      if (waking) {
        return deferStatic ? waking : waking.then(() => subs.resume?.())
      }
      let openings: Opening[] = []
      // Start the inherited readers' checks together so the host can batch
      // them. Register their sinks in order as their own checks answer.
      let inherited = ctx.getWebSockets()
        .filter((ws) => !closed.has(ws) && open(ws))
        .map((ws) => ({ ws, check: sinks.has(ws) || authorize(ws) }))
      let out = after(
        over(inherited, ({ ws, check }) => {
          if (closed.has(ws) || !open(ws)) return
          // An open sink already has its watches. Messages and delivery
          // check its standing when it next uses them.
          if (sinks.has(ws)) return recovered.get(ws)
          try {
            let restored = after(
              check,
              (ok) =>
                ok && !closed.has(ws) && open(ws)
                  ? sink(ws, openings)
                  : undefined,
            )
            if (isPromise(restored)) {
              return restored.then(() => {}, (error) => retire(ws, error))
            }
          } catch (error) {
            retire(ws, error)
          }
        }),
        () =>
          after(
            openings.length ? subs.restore(openings, deferStatic) : undefined,
            () => !deferStatic ? subs.resume?.() : undefined,
          ),
      )
      if (isPromise(out)) {
        waking = out
        out.then(() => waking = undefined, () => waking = undefined)
      }
      return out
    },
  }
  return adapter
}
