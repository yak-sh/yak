// The WebSocket half: a socket wired to the subscription registry, and
// nothing else. Clients send two kinds of message, the server sends one frame
// shape back (see the README's Protocol), and no durable write ever crosses
// this connection — bundles are applied with `POST /apply`, and the socket is
// how a client learns about them.
//
// Frames sent before the socket opens are queued: an upgrade hands back a
// socket that is still connecting until its response has been returned to the
// runtime, and a subscription opened on that first tick would otherwise throw
// while sending its own initial result.

import { decode as fromWire, stringify, unpack } from '@yaks/vocab/wire'
import { fault, refusal } from './refuse.ts'
import { isPromise } from '@yaks/fp'
import { counted } from '@yaks/fp/census'
import { during, peek, scope } from '@yaks/trace'
import { mask } from '@yaks/query/core'
import type { Bundle, ReadOpts } from '@yaks/graph'
import { asker, asking } from '@yaks/graph/asker'
import { coalescer } from '@yaks/graph/bundle'
import { admission } from './admission.ts'
import type { Frame, Listening, Sink } from './subs.ts'
import type { PeerWriter } from './save.ts'

/** The part of a WebSocket this package uses: the standard `WebSocket`
 * satisfies it, and so does a Cloudflare Worker's server-side half. */
export type Socket<Frame = string> = {
  /** `0` connecting, `1` open — frames sent before it opens are queued */
  readyState: number
  /** bytes waiting inside the WebSocket transport */
  bufferedAmount?: number
  /** send one frame, already serialized */
  send(data: Frame): void
  /** stop a peer that keeps sending beyond its relay allowance */
  close?(code?: number, reason?: string): void
  /** listen for `open`, `message` and `close` */
  addEventListener(
    type: string,
    listener: (event: Event & { data?: unknown }) => void,
  ): void
}

/**
 * How the runtime turns a request into a WebSocket. This is the one thing
 * about serving that no web standard covers, so the application supplies it:
 * the Deno default is
 * {@link https://jsr.io/@yaks/api/doc/~/denoUpgrade | denoUpgrade}, and on
 * Cloudflare Workers you build one from `WebSocketPair` (see the README).
 */
export type Upgrade<Frame = string> = (
  request: Request,
) => { socket: Socket<Frame>; response: Response }

let OPEN = 1
let BUFFER = 8 * 1024
let TICK = 16
let BATCH = 32
let BATCH_BYTES = 1024 * 1024
/** How long a socket may leave its last frame unacknowledged while more
 * wait behind it, and how many may wait: past either, its page is not reading
 * (a frozen tab, a sleeping device), so the socket closes and the page reopens
 * it and reads afresh, rather than its host holding every frame since. */
export let PATIENCE = 30_000
export let WAITING = 256
/** The close code a socket that fell behind closes with: try again later. */
export let BEHIND = 1013
let MAX_MESSAGE = 64 * 1024
/** How many of one socket's subscriptions are read at once. The rest wait
 * their turn in the order they were asked, so a page asking thousands at once
 * (on a reconnect, say) takes its turns between every other request's, rather
 * than queuing all of them ahead of everyone. */
export let OPENING = 8
let utf8 = new TextEncoder()
let gates = new WeakMap<
  Listening,
  WeakMap<Sink, ReturnType<typeof admission>>
>()

/** Decode one incoming frame before anyone dispatches it. A hibernating socket
 * can use the decoded shape to route its own work without parsing it again. */
export type Incoming =
  | { error: unknown; id?: string }
  | { value: unknown; payload?: Uint8Array }

// A refusal must name the request even when its query is too large to parse.
// Scan without copying the payload, and decode only bounded top-level ids.
// The same scan can identify an id before a syntax error; nested ids and text
// inside a query are never mistaken for the request's identity.
let requestId = (raw: string): string | undefined => {
  let depth = 0
  for (let i = 0; i < raw.length; i++) {
    let c = raw[i]
    if (c == '{' || c == '[') depth++
    else if (c == '}' || c == ']') depth--
    else if (c == '"') {
      let start = i
      while (++i < raw.length) {
        if (raw[i] == '\\') i++
        else if (raw[i] == '"') break
      }
      if (depth != 1 || i - start > 32) continue
      let next = i + 1
      while (/\s/.test(raw[next] ?? '') && next < raw.length) next++
      if (raw[next++] != ':') continue
      try {
        if (JSON.parse(raw.slice(start, i + 1)) != 'id') continue
        while (/\s/.test(raw[next] ?? '') && next < raw.length) next++
        if (raw[next] != '"') continue
        let end = next
        while (++end < raw.length && end - next <= 1024) {
          if (raw[end] == '\\') end++
          else if (raw[end] == '"') {
            return JSON.parse(raw.slice(next, end + 1))
          }
        }
      } catch { /* no recoverable request id */ }
    }
  }
}

export let decode = (data: unknown): Incoming => {
  let raw = typeof data == 'string' ? data : undefined
  let large = raw !== undefined
    ? raw.length > MAX_MESSAGE ||
      utf8.encode(raw).byteLength > MAX_MESSAGE
    : data instanceof ArrayBuffer
    ? data.byteLength > MAX_MESSAGE
    : data instanceof Uint8Array
    ? data.byteLength > MAX_MESSAGE
    : data instanceof Blob && data.size > MAX_MESSAGE
  if (large) {
    let error = new Error(`socket message exceeds ${MAX_MESSAGE} bytes`)
    error.name = 'Refused'
    return { error, id: raw === undefined ? undefined : requestId(raw) }
  }
  try {
    if (data instanceof ArrayBuffer || data instanceof Uint8Array) {
      return unpack(data)
    }
    if (raw === undefined) {
      throw new SyntaxError('expected a text or binary socket message')
    }
    return { value: JSON.parse(raw) }
  } catch (error) {
    return { error, id: raw === undefined ? undefined : requestId(raw) }
  }
}

/** Answer a finite client clock token directly, outside subscription/ack queues.
 * `received` is epoch milliseconds captured at the socket's message boundary;
 * `now` supplies epoch milliseconds immediately before sending the reply.
 * Returns false for messages that are not valid clock requests. */
export let clockReply = (
  socket: Pick<Socket, 'send'>,
  value: unknown,
  received: number,
  now: () => number = Date.now,
): boolean => {
  if (!value || typeof value != 'object' || !('clock' in value)) return false
  let clock = value.clock
  if (typeof clock != 'number' || !Number.isFinite(clock)) return false
  socket.send(stringify({ clock, received, sent: now() }))
  return true
}

let gate = (subs: Listening, to: Sink, now?: () => number) => {
  let bySink = gates.get(subs)
  if (!bySink) gates.set(subs, bySink = new WeakMap())
  let one = bySink.get(to)
  if (!one) {
    bySink.set(
      to,
      one = admission(subs.pace ?? (() => null), now ?? subs.now),
    )
  }
  return one
}
let peerOnly = (frame: Frame): frame is Frame & { relay: Bundle[] } =>
  !!frame.relay && Object.keys(frame).every((k) => k == 'id' || k == 'relay')

// The frames a queue holds back, for a census of the process.
let queued = (waiting: () => Frame[]) => {
  let rows = 0
  for (let f of waiting()) {
    rows += (f.bundles?.length ?? 0) + (f.relay?.length ?? 0)
  }
  return { frames: waiting().length, rows }
}

/** A replaceable frame queue for a socket, including hibernatable sockets
 * whose incoming messages are delivered by a Durable Object method. */
export let queue = (
  socket: Pick<Socket, 'send' | 'bufferedAmount' | 'close'>,
  timer: (fn: () => void, ms: number) => void = (fn, ms) => {
    setTimeout(fn, ms)
  },
  ready: () => boolean = () => true,
  resume: {
    owed?: string
    sent?: (frames: Frame[], token: string) => void
    acked?: (owed?: string) => void
    fits?: (frames: Frame[]) => boolean
    /** the clock {@link PATIENCE} is read on */
    now?: () => number
  } = {},
): {
  send: Sink
  flush: () => void
  close: () => void
  /** whether the queue closed, by its owner or because its page fell behind */
  closed: () => boolean
  busy: () => boolean
  /** how many bytes of answers wait behind the unacknowledged one */
  ahead: () => number
  enable: (frames?: boolean) => void
  ack: (token: string) => void
} => {
  let waiting: Frame[] = []
  let draining = false
  let closed = false
  let enabled = false
  let frames = false
  let now = resume.now ?? Date.now
  let owed = resume.owed
  // When the frame `owed` names left, or the queue woke owing it.
  let since = now()
  let relays = new WeakMap<Frame, ReturnType<typeof coalescer>>()
  // Counted by `relays`, which lives as long as the queue's own functions.
  counted('socket queues', relays, () => waiting, queued)
  let size = (text: string) =>
    text.length > BATCH_BYTES ? Infinity : utf8.encode(text).byteLength
  let grouped = (frame: Frame, token: string) => {
    let group = [frame]
    if (!waiting.length) {
      return { group, text: stringify({ frames: group, ack: token }) }
    }
    let parts = [stringify(frame)]
    let head = '{"frames":['
    let tail = `],"ack":${stringify(token)}}`
    // Each answer stays whole. Keep large answers in their own messages
    // so queued reads cannot combine into one oversized transport write.
    let room = BATCH_BYTES - head.length - tail.length - size(parts[0])
    while (room > 0 && group.length < BATCH && waiting.length) {
      let next = waiting[0]
      if (peerOnly(next) || resume.fits?.([...group, next]) === false) break
      let text = stringify(next)
      room -= 1 + size(text)
      if (room < 0) break
      group.push(waiting.shift()!)
      parts.push(text)
    }
    return { group, text: head + parts.join(',') + tail }
  }
  // Each waiting answer is measured once; peer positions take no part, as they
  // never wait for an acknowledgement.
  let sizes = new WeakMap<Frame, number>()
  let ahead = () =>
    waiting.reduce((sum, frame) => {
      if (peerOnly(frame)) return sum
      let bytes = sizes.get(frame)
      if (bytes === undefined) {
        sizes.set(frame, bytes = utf8.encode(stringify(frame)).byteLength)
      }
      return sum + bytes
    }, 0)
  let schedule = () => {
    if (draining || closed) return
    draining = true
    timer(() => {
      draining = false
      flush()
    }, TICK)
  }
  let flush = () => {
    if (!ready() || closed) return
    while (waiting.length && ready() && (socket.bufferedAmount ?? 0) < BUFFER) {
      if (owed && !peerOnly(waiting[0])) break
      let frame = waiting.shift()!
      let batch = relays.get(frame)
      if (batch) frame = { ...frame, relay: batch.read() }
      if (enabled && !peerOnly(frame)) {
        let token = crypto.randomUUID()
        owed = token
        since = now()
        let { group, text } = frames
          ? grouped(frame, token)
          : { group: [frame], text: stringify({ ...frame, ack: token }) }
        resume.sent?.(group, token)
        socket.send(text)
      } else {
        socket.send(stringify(frame))
      }
    }
    if (ready() && waiting.length && (!owed || peerOnly(waiting[0]))) {
      schedule()
    }
  }
  // A page that stopped reading: close its socket and let go of its frames.
  let behind = () =>
    waiting.length >= WAITING ||
    !!owed && waiting.length > 0 && now() - since > PATIENCE
  let send: Sink = (frame) => {
    if (closed) return
    if (behind()) {
      close()
      return socket.close?.(BEHIND, 'fell behind')
    }
    // Wait one tick to send the newest peer positions in one frame. A
    // membership or durable frame flushes the preceding relays first, so
    // their order relative to joins and leaves does not change.
    if (peerOnly(frame)) {
      for (let i = waiting.length - 1; i >= 0; i--) {
        let was = waiting[i]
        if (!peerOnly(was)) break
        if (was.id == frame.id) {
          let batch = relays.get(was) ?? coalescer()
          if (!relays.has(was)) batch.add(was.relay)
          batch.add(frame.relay)
          relays.set(was, batch)
          return
        }
      }
      waiting.push(frame)
      schedule()
      return
    }
    waiting.push(frame)
    flush()
  }
  let close = () => {
    closed = true
    waiting = []
    owed = undefined
  }
  return {
    send,
    flush,
    enable: (batched = false) => {
      enabled = true
      frames ||= batched
      flush()
    },
    ack: (token) => {
      if (token != owed) return
      owed = undefined
      flush()
      resume.acked?.(owed)
    },
    close,
    closed: () => closed,
    busy: () => !!owed,
    ahead,
  }
}

/** A {@link Sink} that writes frames to a socket, queueing them until it
 * opens. */
export let sink = (
  socket: Socket,
  timer?: (fn: () => void, ms: number) => void,
): Sink => {
  let q = queue(socket, timer, () => socket.readyState == OPEN)
  socket.addEventListener('open', q.flush)
  socket.addEventListener('close', q.close)
  return q.send
}

/**
 * One message from a client, dispatched: `{subscribe, id}` opens a
 * subscription (a query string, or `true` for the raw feed of every committed
 * transaction), `{unsubscribe}` closes one, and `{relay: [...]}` forwards
 * `sync: peers` components to the other subscribers. `{tab}` is a page saying
 * whether it is in view (@yaks/client), for a host that keeps where people are
 * to read before this; here it is nothing. Anything else is refused under its
 * own id.
 *
 * A relay is the only write that crosses this connection, and it leaves the
 * connection it arrived on is what holds it. A component declaring `save`
 * also stores periodic snapshots through the graph as this connection's writer
 * — which is precisely why it cannot go through `/apply`, a separate request
 * with no connection to name.
 */
export let receive = (
  subs: Listening,
  to: Sink,
  data: unknown,
  now?: () => number,
  input: Incoming = decode(data),
  opts?: ReadOpts,
  writer?: PeerWriter,
): void | 'close' | Promise<void> => {
  let c = subs.activity && peek(subs.activity)
  if (!c) return dispatch(subs, to, now, input, opts, writer)
  let msg = 'value' in input && input.value && typeof input.value == 'object'
    ? input.value as Record<string, unknown>
    : undefined
  let name = typeof msg?.subscribe == 'string' || msg?.subscribe === true
    ? 'ws subscribe'
    : msg?.unsubscribe != null
    ? 'ws unsubscribe'
    : Array.isArray(msg?.relay)
    ? 'ws relay'
    : 'ws message'
  // A subscription's span names its query, masked and bounded as a read's
  // is, so one that never answers still says what it asked.
  let query = typeof msg?.subscribe == 'string'
    ? mask(msg.subscribe).slice(0, 512)
    : undefined
  // A Store may already have begun its own message root. Keep that parent;
  // attach() clears only the upgrade's ambient context at the event boundary.
  return during(
    c.begin({ kind: 'request', name, package: '@yaks/api', query }),
    () => dispatch(subs, to, now, input, opts, writer),
  )
}

let dispatch = (
  subs: Listening,
  to: Sink,
  now: (() => number) | undefined,
  input: Incoming,
  opts?: ReadOpts,
  writer?: PeerWriter,
): void | 'close' | Promise<void> => {
  let id = ''
  let fail = (err: unknown) => {
    fault(err, 'socket message')
    to({ id, refused: refusal(err) })
  }
  try {
    if ('error' in input) {
      id = input.id ?? ''
      throw input.error
    }
    let msg = input.value
    if (!msg || typeof msg != 'object') {
      throw new SyntaxError('expected {subscribe}, {unsubscribe} or {relay}')
    }
    id = 'id' in msg && msg.id != null ? String(msg.id) : ''
    let subscribe = 'subscribe' in msg ? msg.subscribe : undefined
    if (typeof subscribe == 'string' || subscribe === true) {
      return subs.open(to, id, subscribe, opts, writer)
    }
    if ('unsubscribe' in msg && msg.unsubscribe != null) {
      return subs.close(to, String(msg.unsubscribe))
    }
    if ('relay' in msg && Array.isArray(msg.relay)) {
      let relay = subs.vocab
        ? fromWire(
          subs.vocab,
          msg.relay,
          'payload' in input ? input.payload : undefined,
        )
        : msg.relay
      let verdict = gate(subs, to, now)(relay)
      if (verdict == 'close') return 'close'
      if (verdict == 'skip') return
      let out = (subs.enqueue ?? subs.relay)(to, relay, writer)
      if (isPromise(out)) return out.catch(fail)
      return
    }
    if ('tab' in msg) return
    throw new SyntaxError('expected {subscribe}, {unsubscribe} or {relay}')
  } catch (err) {
    fail(err)
  }
}

/**
 * A socket whose request was refused: every subscription it opens is answered
 * with that refusal, which is where a socket's client reads why. An HTTP
 * answer to its upgrade would reach no WebSocket client.
 */
export let refusing = (socket: Socket, error: unknown): void => {
  socket.addEventListener('message', (e) => {
    let input = decode(e.data)
    let msg = 'value' in input && input.value && typeof input.value == 'object'
      ? input.value as Record<string, unknown>
      : undefined
    if (clockReply(socket, msg, Date.now())) return
    if (typeof msg?.id == 'string' && msg.subscribe != null) {
      socket.send(stringify({ id: msg.id, refused: refusal(error) }))
    }
  })
}

/**
 * Connect a socket to a subscription registry: its messages become
 * subscriptions, and closing it drops them all. Returns the sink its frames
 * go to, which is also the key its subscriptions are held under. Without a
 * `now`, relay pace reads the registry's ({@link Listening}).
 */
export let attach = (
  subs: Listening,
  socket: Socket,
  timer?: (fn: () => void, ms: number) => void,
  now?: () => number,
  opts?: ReadOpts,
  writer?: PeerWriter,
): Sink => {
  let q = queue(socket, timer, () => socket.readyState == OPEN)
  let to = q.send
  let shut = false
  // Who the upgrade answered (its route); each message is asked by it, from
  // the page a subscription says it came from.
  let who = asker()
  let drop = () => {
    if (shut) return
    shut = true
    turns = []
    q.close()
    let out = subs.drop(to)
    if (isPromise(out)) out.catch((err) => fault(err, 'socket close'))
  }
  socket.addEventListener('open', q.flush)
  let message = (data: unknown) => {
    if (shut) return
    let received = (now ?? Date.now)()
    let input = decode(data)
    let msg = 'value' in input && input.value && typeof input.value == 'object'
      ? input.value as Record<string, unknown>
      : undefined
    if (clockReply(socket, msg, received, now)) return
    if (typeof msg?.ack == 'string') return q.ack(msg.ack)
    if (
      msg?.acks === true &&
      (typeof msg.subscribe == 'string' || msg.subscribe === true)
    ) q.enable(msg.frames === true)
    let page = typeof msg?.page == 'string' ? msg.page.slice(0, 512) : ''
    let run = () =>
      asking(
        who && (page ? { ...who, page } : who),
        () =>
          scope(
            undefined,
            () => receive(subs, to, data, now, input, opts, writer),
          ),
      )
    // Subscribing and unsubscribing take turns, in order; a relay or
    // anything else is answered at once.
    if (msg && ('subscribe' in msg || 'unsubscribe' in msg)) {
      turns.push(run)
      return next()
    }
    if (run() == 'close') {
      drop()
      socket.close?.(1008, 'relay flood')
    }
  }
  let turns: (() => unknown)[] = []
  let reading = 0
  let next = () => {
    // A queue that closed its socket (its page fell behind) answers nothing
    // more, so what that page still asked is let go with it.
    if (q.closed()) return drop()
    while (!shut && turns.length && reading < OPENING) {
      let out = turns.shift()!()
      if (!isPromise(out)) continue
      reading++
      out.catch((err) => fault(err, 'socket message')).finally(() => {
        reading--
        next()
      })
    }
  }
  let pending: Promise<void> | undefined
  socket.addEventListener('message', (e) => {
    if (e.data instanceof Blob && e.data.size <= MAX_MESSAGE || pending) {
      let data = e.data
      pending = (pending ?? Promise.resolve()).then(async () => {
        message(data instanceof Blob ? await data.arrayBuffer() : data)
      }).catch((error) => fault(error, 'socket message')).finally(() => {
        if (pending === next) pending = undefined
      })
      let next = pending
    } else message(e.data)
  })
  socket.addEventListener('close', drop)
  return to
}
