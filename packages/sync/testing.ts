// Shared test fixtures (not part of the published package — see deno.json): a
// recipe-box vocabulary, a server graph behind a @yaks/api handler, client
// graphs connected to it, and pairs of stand-in sockets that carry frames
// between them. Everything runs in one process: the `fetch` a client is given
// is the server's handler, and a socket is two objects passing strings.
//
// The domain is a shared recipe box — recipes with a course and a serving
// count, notes about them, cooks who wrote them — so nothing here needs
// knowledge from outside this file. `draft` is the one component that never
// leaves the client: what a cook has typed and not saved.

import { writeLog } from '@yaks/sqlite/writes'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { type Bundle, derivedEid, type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { api, type Handler, subscriptions } from '@yaks/api'
import { apiDoc } from '@yaks/api/vocab'
import { marks } from './mark.ts'
import type { Connect, Socket, Timer } from './socket.ts'
import { type Sync, sync } from './sync.ts'
import type { Trouble } from './outbound.ts'

/** The recipe-box vocabulary as written, for a test that adds words to it. */
export let boxDoc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    // A named thing: everything in this fixture vocabulary has one.
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
    // A recipe, and the cook who wrote it down.
    recipe: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      properties: {
        serves: { type: 'number' },
        course: { type: 'string', enum: ['starter', 'dinner', 'pudding'] },
        cook: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
    // A note exists about a recipe — deleting the recipe takes its notes too.
    note: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        stars: { type: 'number' },
        recipe: { type: 'string', ref: 'recipe', death: 'cascade' },
      },
    },
    // What this cook has typed and not saved. Never leaves the browser.
    draft: {
      component: true,
      type: 'object',
      sync: 'none',
      properties: { text: { type: 'string' } },
    },
    // The text in the search box: gone when the tab closes.
    sieve: {
      component: true,
      type: 'object',
      sync: 'none',
      durable: 'connection',
      properties: { text: { type: 'string' } },
    },
    // Where this cook's finger is on the page: everyone else sees it, nobody
    // stores it, and it goes with the tab.
    pointing: {
      component: true,
      type: 'object',
      sync: 'peers',
      durable: 'connection',
      properties: { x: { type: 'number' }, y: { type: 'number' } },
    },
    // How far down the recipe this cook has read: it moves every frame while
    // they scroll, and the others hear where it is ten times a second.
    reading: {
      component: true,
      type: 'object',
      sync: 'peers',
      durable: 'connection',
      pace: '100ms',
      properties: { line: { type: 'number' } },
    },
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
    updated: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  },
}

/** The recipe-box vocabulary this package's tests read and write against. */
export let box: Vocab = loadVocab([boxDoc, apiDoc])

// The series each kind is numbered in, on the server and on a client alike.
let SERIES = { doc: 'D', recipe: 'R', note: 'N' }

/** A graph over a fresh map. `adopt` is what a client store needs: the numbers
 * come from the server, not from this map. */
export let boxGraph = (adopt = false): Graph =>
  graph({
    storage: ram(box, { adopt, number: SERIES }),
    vocab: box,
    // These tests drive `land` and `snapshot` at a graph with no sync plugin,
    // which is exactly what `marks` is for.
    plugins: [marks],
  })

/** A stand-in socket, driven by hand: it records what this side sent, and
 * `emit` fires the events a WebSocket would. It starts in the connecting
 * state, so a frame sent before `emit('open')` waits exactly as it would on a
 * WebSocket. */
export type Fake = Socket & {
  /** every message this side sent, parsed, but its clock probes */
  sent: unknown[]
  /** the time each clock probe this side sent asked about */
  asked: number[]
  /** fire an event at the listeners registered on this side; a close's data
   * is its close code */
  emit: (type: string, data?: unknown) => void
}

let fake = (): Fake => {
  let at: Record<string, ((e: Event & { data?: unknown }) => void)[]> = {}
  let f: Fake = {
    readyState: 0,
    sent: [],
    asked: [],
    send: (data) => {
      let m = JSON.parse(data)
      if (typeof m?.clock == 'number' && Object.keys(m).length == 1) {
        f.asked.push(m.clock)
      } else f.sent.push(m)
    },
    close: (code) => {
      if (f.readyState == 3) return
      f.readyState = 3
      f.emit('close', code)
    },
    addEventListener: (type, listener) => {
      ;(at[type] ??= []).push(listener)
    },
    emit: (type, data) => {
      if (type == 'open') f.readyState = 1
      let event = type == 'message'
        ? new MessageEvent('message', { data })
        : type == 'close'
        ? new CloseEvent('close', { code: data as number | undefined })
        : new Event(type)
      for (let l of at[type] ?? []) l(event)
    },
  }
  return f
}

/** A pair of stand-in sockets wired to each other: what one sends the other
 * receives, and closing either closes both. */
export let pair = (): { client: Fake; server: Fake } => {
  let client = fake()
  let server = fake()
  let join = (from: Fake, to: Fake) => {
    let send = from.send
    let close = from.close
    from.send = (data) => {
      send(data)
      if (to.readyState == 1) to.emit('message', data)
    }
    from.close = (code) => {
      if (from.readyState == 3) return
      close(code)
      to.close(code)
    }
  }
  join(client, server)
  join(server, client)
  return { client, server }
}

/** A server: a graph, the request handler in front of it, and the socket
 * halves it has accepted. */
export type Server = {
  graph: Graph
  handler: Handler
  /** the server half of every socket a client has opened against it */
  sockets: Fake[]
  /** a client half waiting to be upgraded (the harness's own plumbing) */
  offer: (half: Fake) => void
  /** run the server's pending relay batches */
  flush: () => void
  /** advance the server's socket clock */
  pass: (ms: number) => void
}

/** The cook the server's handler treats every request as coming from — so a
 * stamped property the client could not have written itself shows up in a
 * read. */
export let COOK = derivedEid('fixture:cook')

/** A server graph behind a @yaks/api handler, upgrading to stand-in sockets.
 * Its graph is SQLite in memory, whose connection keeps the write log a keyed
 * write's receipt is kept in. */
export let server = (): Server => {
  let db = open(':memory:')
  let store = storage(db, box, { number: SERIES })
  store.install()
  let g = graph({ storage: store, vocab: box, plugins: [marks] })
  let sockets: Fake[] = []
  let waiting: Fake[] = []
  let now = 0
  let due: { at: number; fn: () => void }[] = []
  let pass = (ms: number) => {
    let until = now + ms
    while (due.length && due[0].at <= until) {
      let next = due.shift()!
      now = next.at
      next.fn()
    }
    now = until
  }
  let handler = api({
    graph: g,
    writes: writeLog(db),
    // The registry batches peer fan-out too; it must use this fixture's clock,
    // not leave a real timer running after idle() has returned.
    subs: subscriptions(g, {
      timer: (fn, ms) => {
        let entry = { at: now + ms, fn }
        due.push(entry)
        due.sort((a, b) => a.at - b.at)
        return () => {
          due = due.filter((one) => one != entry)
        }
      },
    }),
    authenticate: () => ({ by: COOK }),
    socketTimer: (fn, ms) => {
      due.push({ at: now + ms, fn })
      due.sort((a, b) => a.at - b.at)
    },
    socketNow: () => now,
    upgrade: () => {
      let s = waiting.shift()!
      sockets.push(s)
      return { socket: s, response: new Response(null, { status: 101 }) }
    },
  })
  return {
    graph: g,
    handler,
    sockets,
    offer: (half) => waiting.push(half),
    pass,
    flush: () => {
      while (due.length) pass(due[0].at - now)
    },
  }
}

/** A client graph connected to a server, with both transports pointed at an
 * in-process handler and a clock of its own that moves only when told:
 * `fire()` runs the next timer, a scheduled reconnect say, and `pass(ms)` runs
 * every timer due within that span. */
export type Client = {
  graph: Graph
  wire: Sync
  /** everything the sync reported */
  trouble: Trouble[]
  /** run the next timer, if one is scheduled */
  fire: () => void
  /** move the clock on, running each timer that falls due on the way */
  pass: (ms: number) => void
  /** the socket this client currently holds */
  socket: () => Fake | undefined
  /** resolves when every write in flight has been answered and every frame
   * applied */
  idle: () => Promise<void>
}

/** A client graph over its own map, connected to `srv` in this process. */
export let client = (srv: Server): Client => {
  let g = boxGraph(true)
  let trouble: Trouble[] = []
  let now = 0
  let due: { at: number; fn: () => void }[] = []
  let timer: Timer = (fn, ms) => {
    due.push({ at: now + ms, fn })
    due.sort((x, y) => x.at - y.at) // stable: a tie runs in the order set
  }
  let fire = () => {
    let next = due.shift()
    if (!next) return
    now = Math.max(now, next.at)
    next.fn()
  }
  let opening: Promise<unknown> = Promise.resolve()
  let mine: Fake | undefined
  let connect: Connect = () => {
    let { client: c, server: s } = pair()
    mine = c
    srv.offer(s)
    // The handler receives the server half and attaches to it; both ends open
    // once it has, which is when the waiting subscribe messages are sent.
    opening = Promise.resolve(srv.handler(
      new Request('http://box.test/ws', { headers: { upgrade: 'websocket' } }),
    )).then(() => {
      s.emit('open')
      c.emit('open')
    })
    return c
  }
  let wire = sync(g, {
    url: 'http://box.test',
    fetch: (request) => srv.handler(request),
    connect,
    timer,
    time: () => now,
    report: (t) => trouble.push(t),
    // A connection that held a second is opened again at once.
    held: 1_000,
    spread: 0,
    random: () => 1,
  })
  return {
    graph: g,
    wire,
    trouble,
    fire,
    pass: (ms) => {
      let until = now + ms
      while (due.length && due[0].at <= until) fire()
      now = until
      srv.pass(ms)
    },
    socket: () => mine,
    idle: async () => {
      await opening
      await wire.idle()
      srv.flush()
      await opening
      await wire.idle()
      srv.flush()
    },
  }
}

/** One entity, whole, out of a graph. */
export let at = (g: Graph, eid: string): Bundle | undefined =>
  (g.get([eid]) as Bundle[])[0]

/** One component off a bundle, for a test that wants a property out of it. */
export let comp = (
  b: Bundle | undefined,
  name: string,
): Record<string, unknown> => {
  let c = b?.[name]
  return c && typeof c == 'object' ? { ...c } as Record<string, unknown> : {}
}
