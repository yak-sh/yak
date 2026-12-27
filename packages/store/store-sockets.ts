// The sockets a reach watches its stores through: one per store, path and
// caller, opened again after a wait when it drops.
import { type Bundle } from '@yaks/graph'
import { type Door } from '@yaks/durable-object/door'
import { rehandshake } from '@yaks/durable-object'
import { said as told } from '@yaks/api/log'
import { status } from '@yaks/graph/errors'
import { type Clock, system } from '@yaks/fp'
import { type Frame } from '@yaks/reach'
import { rejected } from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'

// A socket as the runtime hands a Worker one: accepted before it is used.
type Wire = {
  accept: () => void
  send: (text: string) => void
  close: (code?: number) => void
  addEventListener: (
    type: 'message' | 'close' | 'error',
    fn: (e: { data?: unknown; code?: number; reason?: string }) => void,
  ) => void
}

// How long a store's socket that closed waits before it opens again: a wait
// drawn at random below `wait`, which doubles from `FIRST` to `MOST` while the
// socket keeps failing, and starts again at `FIRST` only once a socket has
// held for `HELD`. Drawn at random, a deploy that closes every tab's socket
// at once has them open again spread across the wait rather than together,
// and one a store accepts and closes again (a refusal, an overload) backs off
// rather than coming back four times a second. One the store fails to open
// is tried again the same way, and said only once the wait is `MOST`.
let FIRST = 1_000

let MOST = 30_000

let HELD = 10_000

// How long a socket that held waits before it opens again, drawn at random
// below this, by path. Every signed-in tab in every isolate holds one on the
// platform store's `/person/ws`, and that one object is reset together for a
// code update (up to 30 minutes after each deploy, wrangler.toml), so its
// sockets come back over ten seconds rather than one (bug dbe06394).
let SPREAD: Record<string, number> = { '/person/ws': 10_000 }

export type Watch = (
  door: Door,
  at: string,
  line: string,
  sink: (frame: Frame) => void,
  headers: Record<string, string>,
  path?: string,
  saying?: (say: (frame: unknown) => void) => () => void,
  handshake?: Handshake,
) => () => void

/** The caller's credentials read again, for a socket the store closed asking
 * for a new handshake (@yaks/durable-object `rehandshake`); none when the
 * caller no longer stands there. */
export type Handshake = () => Promise<Record<string, string> | undefined>

/** One socket per store, path and caller, carrying every line watched there
 * (graph.ts `/ws`), as the caller: each frame it sends, its id taken off, to
 * the line it answers. A tab keeps one (@yaks/operator/page-graph-door), so its lines at one
 * store cost that store one socket, however many it watches. A socket that
 * drops (a deploy, an evicted object) opens again after a wait (`FIRST`,
 * `MOST`, `HELD`), and each line's first answer then is said with `reset`,
 * since what left while it was away is said no other way. One the store
 * refuses to open is said to each line as the store's refusal and left
 * closed; one that failed is tried again, quietly until it has failed through
 * the longest wait. `saying`, when given, is handed
 * each socket as it opens, to say on it what the caller has to say (a tab's
 * whereabouts), and what it returns is called when that socket goes; lines
 * with something to say share a socket only with lines that do too. A socket
 * the store closed asking for a new handshake opens again with what
 * `handshake` reads then, never with the headers it refused; when it reads
 * none, each line is told the store refused it. The last line closed closes
 * the socket. */
export let socketsOf = (
  { clock = system, random = Math.random }: {
    clock?: Clock
    random?: () => number
  } = {},
): Watch => {
  let held = new Map<string, ReturnType<typeof shared>>()
  return (door, at, line, sink, headers, path = '/ws', saying, handshake) => {
    let key = JSON.stringify([path, at, headers, !!saying])
    let add = held.get(key)
    if (!add) {
      add = shared(
        door,
        at,
        headers,
        path,
        saying,
        clock,
        random,
        () => held.delete(key),
        handshake,
      )
      held.set(key, add)
    }
    return add(line, sink)
  }
}

/** One line watched on a socket of its own (`socketsOf`). */
export let watching: Watch = (...args) => socketsOf()(...args)

// One socket at a store, and the lines watched on it.
let shared = (
  door: Door,
  at: string,
  headers: Record<string, string>,
  path: string,
  saying: ((say: (frame: unknown) => void) => () => void) | undefined,
  clock: Clock,
  random: () => number,
  done: () => void,
  handshake?: Handshake,
) => {
  type Line = { line: string; sink: (frame: Frame) => void; first: boolean }
  let lines = new Map<string, Line>()
  let next = 0, wait = FIRST, again = false, opening = false, held = false
  // Whether the store last closed the socket asking for a new handshake.
  let stale = false
  let wire: Wire | undefined
  let timer: (() => void) | undefined
  let steady: (() => void) | undefined
  let unsay: (() => void) | undefined
  let each = (frame: Frame) => {
    for (let one of lines.values()) one.sink(frame)
  }
  let subscribe = (ws: Wire, id: string, one: Line) => {
    one.first = again
    ws.send(JSON.stringify({ subscribe: one.line, id }))
  }
  let gone = () => {
    unsay?.()
    unsay = undefined
    steady?.()
    steady = undefined
  }
  let open = async () => {
    if (stale) {
      let fresh = await handshake!()
      if (!fresh) {
        throw Object.assign(rejected(403, `${at}: no longer allowed`), {
          status: 403,
        })
      }
      headers = fresh
      stale = false
    }
    let res = await door(path, { headers: { upgrade: 'websocket' } }, headers)
    let ws = (res as Response & { webSocket?: Wire }).webSocket
    if (!ws) {
      let code = res.status == 101 || path != '/ws' && res.status == 404
        ? 503
        : res.status
      throw Object.assign(
        rejected(code, `${at}: ${await told(res)}`),
        { status: code },
      )
    }
    ws.accept()
    if (!lines.size) return ws.close(1000)
    wire = ws
    steady = clock.after(HELD, () => {
      wait = FIRST
      held = true
    })
    ws.addEventListener('message', (e) => {
      if (wire != ws) return
      let id: string, frame: Frame
      try {
        let { id: was, ...said } = JSON.parse(String(e.data)) as Frame
        id = String(was)
        frame = said
      } catch (error) {
        caught(error, { request: 'reach member socket frame', store: at })
        ws.close(1011)
        retry()
        return
      }
      let one = lines.get(id)
      if (!one) return
      if (one.first && frame.bundles) frame.reset = true
      if (frame.bundles) one.first = false
      one.sink(frame)
      if (path != '/ws' && frame.refused) {
        let { error } = frame.refused as { error?: string }
        if (status(Object.assign(new Error(), { name: error })) >= 500) {
          ws.close(1011)
          retry()
        }
      }
    })
    ws.addEventListener('close', (e) => {
      if (wire != ws) return
      if (handshake && rehandshake(e.code, e.reason)) stale = true
      retry()
    })
    for (let [id, one] of lines) subscribe(ws, id, one)
    unsay = saying?.((frame) => wire == ws && ws.send(JSON.stringify(frame)))
  }
  let retry = () => {
    if (!lines.size || timer !== undefined) return
    gone()
    wire = undefined
    again = true
    let within = held ? SPREAD[path] ?? wait : wait
    held = false
    timer = clock.after(random() * within, () => {
      timer = undefined
      start()
    })
    wait = Math.min(wait * 2, MOST)
  }
  let start = () => {
    if (!lines.size) return
    opening = true
    open().finally(() => opening = false).catch((e) => {
      if (!lines.size) return
      if (((e as { status?: number })?.status ?? status(e)) < 500) {
        return each({ refused: e })
      }
      // A store that failed to open (one taking new code, or one waiting on
      // another that is) is tried again quietly, and its lines are told, and
      // the failure reported, only once it has failed through the longest
      // wait.
      if (wait == MOST) {
        each({ refused: e })
        caught(e, { request: 'reach member socket', store: at })
      }
      retry()
    })
  }
  return (line: string, sink: (frame: Frame) => void) => {
    let id = `w${next++}`
    let one: Line = { line, sink, first: false }
    lines.set(id, one)
    // A socket refused for good opens again for a line asked anew.
    if (wire) subscribe(wire, id, one)
    else if (!opening && timer === undefined) start()
    return () => {
      if (!lines.delete(id)) return
      if (lines.size) {
        return void wire?.send(JSON.stringify({ unsubscribe: id }))
      }
      done()
      gone()
      timer?.()
      timer = undefined
      wire?.close(1000)
      wire = undefined
    }
  }
}

/** A read no store answers live, kept live: `read` is sent to `sink` whole
 * at once, and again each time a line it reads from moves, as `moved` watches
 * it. The first answer `moved` gives is what was just read, and a read asked
 * while one is in flight waits for it, so moves coming fast read once. What
 * `moved` refuses, and a read that fails, is said as the refusal. */
export let rereading = (
  read: () => Promise<Bundle[]>,
  moved: (sink: (frame: Frame) => void) => () => void,
  sink: (frame: Frame) => void,
): () => void => {
  let closed = false, reading = false, again = false, heard = false
  let ask = async () => {
    if (reading) return void (again = true)
    reading = true
    try {
      let bundles = await read()
      if (!closed) sink({ bundles, reset: true })
    } catch (error) {
      if (!closed) sink({ refused: error })
    }
    reading = false
    if (again && !closed) {
      again = false
      void ask()
    }
  }
  void ask()
  let stop = moved((frame) => {
    if (closed) return
    if (frame.refused) return sink({ refused: frame.refused })
    if (!frame.bundles) return
    if (heard || frame.reset) void ask()
    heard = true
  })
  return () => {
    closed = true
    stop()
  }
}
