// The implementation behind the `tool: true` declaration in ./vocab.json,
// exported as `@yaks/api/tools`.
//
// `serve` is the only one, and it is what makes one process the one answering
// HTTP for a graph. It is a tool rather than a command of the `yak` program,
// because listening on a port is something a package contributes, the same way
// a package contributes components, rules and routes: `yak` reads the config
// and loads the plugins, and this package brings the verb. A config whose
// plugins do not include @yaks/api has no `serve` to run, and a config that
// names it can be served by anything that lists its tools.
//
// It acts on the machine rather than on the graph — it binds a port there —
// the way `land` acts on a checkout, so it belongs to the process that opened
// the graph in the first place. What it listens with is already assembled:
// `host.handler` is this package's own doors with the listed plugins' routes
// in front of them, built by ./routes.ts when the host was composed.
//
// A call that does not return. The runner writes the call row and claims it
// `running` before the tool starts, and writes the result and `done` when it
// returns (@yaks/tools). This one returns when the server stops, so the record
// of a server that is up is a call still marked `running`, and the record of
// one that has stopped is its result, carrying the address it answered on and
// how long it answered for. Two consequences worth knowing: nothing is printed
// until it stops, which is why the address is reported on stderr as soon as
// the port is bound; and a server is never run again by a sweep. Stopped by a
// signal, it stops taking requests and closes its sockets, lets the requests
// in flight finish for a grace of seconds, then cancels reads, cuts every
// answer still streaming that no admitted write is producing (an MCP call's
// event stream), lets go of a tool still running, and waits for admitted
// writes before returning. The reader then closes after the request owners
// finish, preserving edits. A killed process leaves its call claimed;
// the next server closes that process and interrupts the call (host.ts `bury`).
//
// A restart is invisible when the replacement answers before this one stops
// taking requests. `share` lets two servers listen on one port at once, and
// `ready` names a file written once this one is listening, which is what a
// supervisor waits on before stopping the old one (@yaks/cli `restart`).
// Sharing is asked for, never assumed: a second server started by mistake on a
// taken port is refused rather than quietly handed half its requests.

import { requests } from './requests.ts'
import type { Bundle } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import type { Runner } from '@yaks/tools'
import { CallError } from '@yaks/tools/errors'
import { type Clock, system } from '@yaks/fp'
import {
  denoListen,
  denoReady,
  type Listen,
  type Listener,
  rebuild,
  unsocketed,
} from './deno.ts'
import { secured } from './access.ts'
import { DB, HOSTNAME, PORT, served } from './address.ts'
import type { Handler, Route } from './route.ts'

export { HOSTNAME, PORT, served } from './address.ts'

/** Seconds a stopping server lets requests finish before cancelling reads
 * and cutting streamed answers. Admitted writes drain even after this grace
 * expires. */
export let GRACE = 10

/** How long after that grace an answer that `finishes` (./requests.ts), such
 * as a model's reply, may go on (ms). A supervisor has to wait longer than
 * both before it kills the server. */
export let FINISH = 300_000

/** What this tool needs from the host that composed it: the request handler to
 * answer with, the duties it takes over while it is up, and the config
 * that said where to listen. */
export type Serving = {
  config: { db?: string; port?: number; hostname?: string }
  /** what this host answers with. Optional because a host has one only where
   * a plugin built one, and ./routes.ts is that plugin — so a `Serving` put
   * together by hand may carry none. */
  handler?: Handler
  /** the plugins' routes: each that `says` what it is is told on listening */
  routes?: Pick<Route, 'path' | 'says'>[]
  runner: Runner
  duties: (signal?: AbortSignal) => Promise<void>
  /** close for the processes on this machine that ended without closing
   * (@yaks/cli host.ts `bury`); a host that tracks no processes has none */
  bury?: () => Promise<unknown>
  stopping: AbortSignal
  /** warm the host (@yaks/host `Host.warm`): a server taking over a port
   * (`share`) warms before it listens, any other once it listens, and every
   * server before it says it is ready; one that fails ends the server */
  warm?: () => Promise<void>
  /** told once a stopping server's every admitted request has ended */
  served?: () => void
}

let seconds = (ms: number): string => `${Math.round(ms / 1000)}s`

/** `handler`, serving the graph file `db`, for a request whose {@link DB}
 * header names the file it means: the file this server serves is answered
 * with the header said back, which is how a client knows the answer came from
 * its graph, and any other is answered 421 Misdirected Request, with nothing
 * run. A request naming none is answered as it always was.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { DB } from '@yaks/api/address'
 * import { addressed } from '@yaks/api/tools'
 *
 * let handle = addressed(() => new Response('ok'), '/g.db')
 * let asked = (db?: string) =>
 *   handle(new Request('http://x/', { headers: db ? { [DB]: db } : {} }))
 * let mine = await asked('/g.db')
 * assertEquals([mine.status, mine.headers.get(DB)], [200, '/g.db'])
 * assertEquals((await asked()).headers.get(DB), null)
 * assertEquals((await asked('/copy.db')).status, 421)
 * ```
 */
export let addressed =
  (handler: Handler, db?: string): Handler => async (request) => {
    let meant = request.headers.get(DB)
    if (meant == null) return handler(request)
    if (meant != db) {
      return new Response('this server serves another graph', { status: 421 })
    }
    let answer = await handler(request)
    if (answer.status < 200) return answer
    let headers = new Headers(answer.headers)
    headers.set(DB, meant)
    return new Response(answer.body, {
      status: answer.status,
      statusText: answer.statusText,
      headers,
    })
  }

/** What a server says once it listens at `at`: the address and the graph,
 * then each door a route says something about, at `origin`, where a client on
 * this machine reaches it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { listening } from '@yaks/api/tools'
 *
 * assertEquals(
 *   listening('http://0.0.0.0:80', 'http://127.0.0.1:80', {
 *     config: { db: 'g.db' },
 *     routes: [{ path: '/', says: 'the canvas' }, { path: '/ws' }],
 *   }),
 *   'serve — http://0.0.0.0:80 · g.db\n' +
 *     '  http://127.0.0.1:80/  the canvas\n' +
 *     'Ctrl-C stops it',
 * )
 * ```
 */
export let listening = (
  at: string,
  origin: string,
  host: Pick<Serving, 'config' | 'routes'>,
): string => {
  let told = (host.routes ?? []).filter((r) => r.says)
    .sort((a, b) => a.path.localeCompare(b.path))
  let wide = Math.max(0, ...told.map((r) => r.path.length))
  return [
    `serve — ${at} · ${host.config.db ?? 'no db'}`,
    ...told.map((r) => `  ${origin}${r.path.padEnd(wide)}  ${r.says}`),
    'Ctrl-C stops it',
  ].join('\n')
}

/** An additional transport into the same handler, with trusted headers set
 * by its listener rather than accepted from HTTP input. */
export type Endpoint = {
  port: number
  hostname?: string
  headers?: Record<string, string>
}

/** A handler whose ingress sets these headers, replacing caller input. */
export let entering =
  (handler: Handler, headers: Record<string, string> = {}): Handler =>
  (request) => {
    let marks = Object.entries(headers)
    if (!marks.length) return handler(request)
    let set = new Headers(request.headers)
    for (let [name, value] of marks) set.set(name, value)
    return handler(rebuild(request, { headers: set }))
  }

/** The implementation of the tool ./vocab.json declares. */
export let runs = (
  host: Serving,
  options: { token?: string; hosts?: string[]; listeners?: Endpoint[] } = {},
  listen: Listen = denoListen,
  clock: Clock = system,
): Runs => ({
  serve: async (call): Promise<Bundle[]> => {
    let handler = host.handler
    // A host that composed this package has a handler; one that does not has
    // nothing to listen with, and binding a port to refuse every request is
    // not a server.
    if (!handler) throw new Error('serve has no handler — compose @yaks/api')
    let args = argsOf(call)
    let port = Number(args.port ?? host.config.port ?? PORT)
    let hostname = String(args.hostname ?? host.config.hostname ?? HOSTNAME)
    let socket = typeof args.socket == 'string' ? args.socket : undefined
    let grace = Number(args.grace ?? GRACE) * 1000
    // Closing for dead processes comes before warming, which starts workers
    // for the duty roles no live process covers, and a dead one would seem
    // to cover its own. Running their unanswered calls belongs to recovery.
    // A server sharing a port takes requests from the one it replaces as soon
    // as it listens, so it listens warm. One starting alone listens at once,
    // since nothing answers there until it does, and warms once it listens.
    let warmed = async () => {
      await host.bury?.()
      await host.warm?.()
    }
    if (args.share === true) await warmed()
    let at = ''
    let began = Date.now()
    let active = requests(addressed(handler, host.config.db))
    let servers: Listener[] = []
    let server = {
      shutdown: () => Promise.all(servers.map((s) => s.shutdown())),
      get finished() {
        return Promise.all(servers.map((s) => s.finished))
      },
    }
    try {
      // A socket is the whole of where this server is, and no port is opened
      // beside it. Whoever can reach the file is admitted, so its directory is
      // the caller's to guard.
      if (socket) {
        at = socket
        servers.push(listen(
          {
            path: socket,
            onListen: () => console.error(listening(socket, '', host)),
          },
          (request) => active.handle(unsocketed(request)),
        ))
      }
      for (
        let [i, endpoint]
          of (socket ? [] : [{ port, hostname }, ...options.listeners ?? []])
            .entries()
      ) {
        servers.push(listen(
          {
            port: endpoint.port,
            hostname: endpoint.hostname ?? HOSTNAME,
            reusePort: args.share === true,
            onListen: (addr) => {
              if (i == 0) at = `http://${addr.hostname}:${addr.port}`
              console.error(
                listening(
                  `http://${addr.hostname}:${addr.port}`,
                  served(addr),
                  host,
                ),
              )
            },
          },
          secured(
            entering(active.handle, endpoint.headers),
            () => options.token,
            () => options.hosts,
          ),
        ))
      }
    } catch (error) {
      await server.shutdown()
      if (error instanceof Error && error.name == 'AddrInUse') {
        throw new CallError('address', `${hostname}:${port} is already in use`)
      }
      throw error
    }
    // Stopping: no new connection, every socket closed, and the requests in
    // flight let finish until the grace is up. Reads and streamed answers are
    // then cut, and so is a write's wait on its tool (@yaks/api `cutOf`): a
    // kept write is answered without its reply, and a call whose tool is
    // still running with where its answer will be kept (@yaks/tools
    // `Invocation.call`). Either held the drain past systemd's stop timeout.
    // Admitted writes finish before the listener and graph close.
    // The cut gives the host's own reason for stopping, which its reporter
    // knows is no failure wherever a cut read is caught.
    let cut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let graced = new Promise<void>((done) => {
      let stop = () => {
        // A body still arriving would be lost with the listener. The end of
        // the grace shuts it down regardless, below.
        void active.received().then(server.shutdown)
        timer = setTimeout(() => {
          cut = true
          console.error('serve drain —', JSON.stringify(active.open()))
          active.cancel(host.stopping.reason)
          done()
        }, grace)
      }
      if (host.stopping.aborted) stop()
      else host.stopping.addEventListener('abort', stop, { once: true })
    })
    let unready: (() => Promise<void>) | undefined
    try {
      if (args.share !== true) await warmed()
      if (typeof args.ready == 'string') unready = await denoReady(args.ready)
      // And the duties in their long-lived form: the effect pool, where this
      // process serves `effects`, and the plugins' services, each under its
      // own lease, for as long as this process is up. Commands passing
      // through leave these roles to a host that stays up.
      // Not awaited: it returns when the host closes.
      if (!host.stopping.aborted) void host.duties()
      // A listener that goes away while serving ends the host. During an
      // orderly stop, an idle listener can close before another has drained
      // its response bodies. Give those listeners the same grace.
      let closed = Promise.race(servers.map((s) => s.finished))
      await Promise.race([
        closed.then(() => host.stopping.aborted ? server.finished : undefined),
        graced,
      ])
    } finally {
      // Already stopping unless saying it was ready failed; never awaited,
      // since a shutdown settles only once every request has.
      void server.shutdown()
      clearTimeout(timer)
      active.cancel(host.stopping.reason)
      let last = clock.after(
        FINISH,
        () => active.cancel(host.stopping.reason, true),
      )
      let phase = 'request cleanup'
      let waiting = setTimeout(() =>
        console.error(
          `serve drain — waiting for ${phase}`,
          JSON.stringify(active.open()),
        ), 5000)
      try {
        await active.drain()
        phase = 'listener'
        await server.finished
      } finally {
        clearTimeout(waiting)
        last()
      }
      await unready?.()
      host.served?.()
    }
    return [{
      entity: { eid: '$served' },
      content: {
        body: `served ${at} for ${seconds(Date.now() - began)}` +
          (cut ? `, cutting what was open after ${seconds(grace)}` : ''),
      },
      output: { source: call.entity.eid },
    }]
  },
})
