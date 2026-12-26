// What this computer does for a child stack (./children.ts): start its process,
// ask after it, signal it, and carry a request to its socket. The decisions are
// all in ./children.ts, which a test hands a machine in memory.
import type { Eid, Graph } from '@yaks/graph'
import { socketClient } from './http.ts'
import {
  ask,
  dirOf,
  launch,
  type Opts,
  rebooted,
  runs,
  signal,
  type Spec,
  tail,
} from './run.ts'
import { connect } from './socket.ts'
import { store } from './store.ts'
import { fsp as disk } from '#platform'

/** A child's socket took no connection, so nothing of a request was sent. */
export class Unreached extends Error {}

// A connection nobody took, under the errors fetch wraps it in.
let refused = (error: unknown): boolean => {
  let e = error as { code?: string; cause?: unknown } | undefined
  return !!e && (['ECONNREFUSED', 'ENOENT'].includes(e.code ?? '') ||
    refused(e.cause))
}

/** One computer's processes, each named by its child's entity. */
export type Machine = {
  /** the Unix socket a child answers on, in a directory only this user can
   * enter: a child admits whoever reaches its socket */
  socket: (eid: Eid) => Promise<string>
  /** start a child, recording its pid and then its exit on its entity */
  launch: (
    graph: Pick<Graph, 'read' | 'apply' | 'get'>,
    eid: Eid,
    spec: Spec,
  ) => Promise<void>
  /** whether the child's last known pid still runs */
  alive: (eid: Eid, pid: number) => Promise<boolean>
  /** TERM asks the child alone to finish; KILL ends it and all it started */
  signal: (eid: Eid, pid: number, sig: 'TERM' | 'KILL') => Promise<unknown>
  /** whether the child takes a connection */
  reached: (eid: Eid) => Promise<boolean>
  /** throws {@link Unreached} where the child took no connection */
  fetch: (
    eid: Eid,
    request: Request,
    init?: Pick<RequestInit, 'signal'>,
  ) => Promise<Response>
  /** join a WebSocket request to the child, calling `done` once it closes;
   * throws {@link Unreached} as `fetch` does */
  upgrade: (eid: Eid, request: Request, done: () => void) => Promise<Response>
  /** the last lines the child printed */
  said: (eid: Eid) => Promise<string[]>
}

/** The header a request's scheme is carried in, since a socket has none. */
export let SCHEME = 'x-forwarded-proto'

// Headers about one connection, which the next one says for itself.
let HOP = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect',
]

// A request's headers as the child is sent them.
let onward = (request: Request): Headers => {
  let headers = new Headers(request.headers)
  for (let name of HOP) headers.delete(name)
  headers.set(SCHEME, new URL(request.url).protocol.slice(0, -1))
  return headers
}

/** This computer. */
export let machine = (o: Opts = {}): Machine => {
  // A child's end is noticed soon, so the next start can follow it.
  let opts: Opts = { ...o, poll: 100 }
  let dir = `${dirOf(opts)}/sockets`
  let socket = (eid: Eid) => `${dir}/${eid}.sock`
  let clients = new Map<Eid, ReturnType<typeof socketClient>>()
  return {
    socket: async (eid) => {
      await disk.mkdir(dir, { recursive: true, mode: 0o700 })
      // One already there keeps the mode it was made with.
      await disk.chmod(dir, 0o700)
      return socket(eid)
    },
    launch: async (graph, eid, spec) => {
      // A child that was killed leaves its socket, which the next can't bind.
      await disk.rm(socket(eid), { force: true })
      let run = await launch(store(graph), spec, { ...opts, eid })
      run.done.catch((error) => console.error(`stack ${eid} —`, error))
    },
    alive: async (eid, pid) => !await rebooted(eid, opts) && await runs(pid),
    signal: (eid, pid, sig) =>
      sig == 'TERM' ? ask(pid) : signal(eid, pid, sig, opts),
    reached: async (eid) => {
      try {
        let wire = await connect({ transport: 'unix', path: socket(eid) })
        wire.close()
        return true
      } catch {
        return false
      }
    },
    fetch: async (eid, request, init) => {
      let client = clients.get(eid)
      if (!client) clients.set(eid, client = socketClient(socket(eid)))
      let url = new URL(request.url)
      let headers = onward(request)
      // The client would undo a compressed body and keep the header saying it
      // is compressed, so none is asked for.
      headers.set('accept-encoding', 'identity')
      url.protocol = 'http:'
      try {
        return await client.fetch(url, {
          method: request.method,
          headers,
          body: request.body,
          // A redirect is the caller's to follow.
          redirect: 'manual',
          signal: init?.signal ?? request.signal,
        })
      } catch (error) {
        if (refused(error)) {
          throw new Unreached(`stack ${eid} took no connection`, {
            cause: error,
          })
        }
        throw error
      }
    },
    upgrade: async (eid, request, done) => {
      // Asked first, since a socket that fails to open says no reason.
      let wire = await connect({ transport: 'unix', path: socket(eid) })
        .catch((cause) => {
          throw new Unreached(`stack ${eid} took no connection`, { cause })
        })
      wire.close()
      let { bridge } = await import('./bridge.ts')
      return await bridge(socket(eid), request, onward(request), done)
    },
    said: (eid) => tail(eid, 20, opts),
  }
}
