// The routes facet, exported as `@yaks/api/routes`: this package is what
// makes a host answer HTTP at all.
//
// A host does not serve requests because it was composed. It serves them
// because its config names this package among its plugins, and this is the one
// module that turns routes into a handler: every listed plugin's own routes
// (`host.routes`), with `/apply`, `/query` and `/ws` behind them, and every
// plugin's filter (`host.filters`) in front of all of it. A config
// that does not name this package composes a host with no handler, no `serve`
// verb, and no reason to ask the other plugins for routes nobody would answer.
//
// It is handed the host once the graph is open and the routes are gathered,
// unlike `authenticate` beside it, which is asked for before anything is open.

import type { Bundle, Graph, News, ReadOpts, Storage } from '@yaks/graph'
import type { Authenticate } from './actor.ts'
import {
  api,
  DOORS,
  type Filter,
  type Handler,
  type Passing,
  pathOf,
  routed,
} from './route.ts'
import { type Report, served } from './request.ts'
import { subscriptions } from './subs.ts'
import type { Timer } from './relay.ts'
import { fault } from './refuse.ts'
import { refusing, type Upgrade } from './socket.ts'
import { denoUpgrade } from './deno.ts'
import { Refused } from '@yaks/graph/errors'
import { type Asker, asking } from '@yaks/graph/asker'

// The page a request came from: the one that sent it, or the one a
// navigation asks for. Its path only; a query string can carry a token.
let pageOf = (request: Request): string | undefined => {
  let from = request.headers.get('referer')
  if (from) return URL.parse(from)?.pathname
  if (request.headers.get('sec-fetch-mode') == 'navigate') {
    return new URL(request.url).pathname
  }
}

let socketing = (request: Request, under?: string) =>
  pathOf(request, under) == '/ws' &&
  (request.headers.get('upgrade') ?? '').toLowerCase() == 'websocket'

/** What this facet reads off the host it is composing into: the graph its
 * endpoints answer over, who that host says is calling, every route the
 * listed plugins contributed, every filter they put in front, and the commits
 * other hosts make to the same store, which `/ws` subscribers are told of as
 * well as this graph's own. */
export type Hosting = {
  graph: Graph
  storage?: Pick<Storage, 'revision'>
  stopping?: AbortSignal
  who: Authenticate
  routes: Passing[]
  filters?: Filter[]
  feed?: (each: (news: News) => void | Promise<void>) => () => void
  /** Host telemetry, supplied with the failing request bundle. */
  report?: (
    error: unknown,
    context: { request: Bundle; during: { request: string } },
  ) => void | Promise<void>
}

// Literal paths beat parameters, which beat prefixes. Parameter names
// have no weight. Preserve plugin order between equal matches.
let exact = (r: Passing) => !r.pattern && !r.path.endsWith('*')
let literal = (r: Passing) => r.path.replace(/:\w+/g, '').length
let closer = (a: Passing, b: Passing) => {
  if (exact(a) || exact(b)) return exact(a)
  if (a.pattern && b.pattern) return literal(a) >= literal(b)
  if (a.pattern || b.pattern) return !!a.pattern
  return a.path.length >= b.path.length
}

type Options = {
  /** Expose the raw graph API alongside plugin routes (default true). */
  doors?: boolean
  /** Time between store revision checks, in ms (default 1000). */
  every?: number
  /** Schedule a revision check and return its cancellation function. */
  timer?: Timer
  /** How a `/ws` request becomes a socket (default: Deno's). */
  upgrade?: Upgrade
  /** A path the doors answer under as well as at the root (`/api`, where a
   * page's `./api/` client finds its store). */
  under?: string
  /** What a caller may see, where the host knows more of them than who they
   * are (@yaks/api `api`) */
  read?: (
    request: Request,
  ) => ReadOpts | undefined | Promise<ReadOpts | undefined>
}

let graphDoor = (host: Hosting, options: Options, report?: Report) => {
  let graph = host.graph
  // One registry, fed twice: its own graph's `effect` phase for what this host
  // commits, and the host's feed for what every other process or thread
  // commits to the same store — a `yak` command beside `yak serve`, the effect
  // pool's thread — which that phase never runs for.
  // A commit feed already carries every commit, this process's and others',
  // as precise patches. The revision is for a store without one: it moves on
  // any write, so polling it beside a feed would reset every query each time.
  let revision = host.feed
    ? undefined
    : graph.storage.revision ?? host.storage?.revision
  let subs = subscriptions(graph, { revision })
  let stopFeed = host.feed?.(subs.hear)
  let cancel = () => {}
  let stopped = host.stopping?.aborted ?? false
  let stop = () => {
    stopped = true
    cancel()
    stopFeed?.()
    subs.stop()
  }
  if (stopped) stop()
  else host.stopping?.addEventListener('abort', stop, { once: true })
  if (revision && !host.stopping?.aborted) {
    let timer = options.timer ?? ((fn, ms) => {
      let id = setTimeout(fn, ms)
      return () => clearTimeout(id)
    })
    let look = async () => {
      try {
        await subs.check()
      } catch (error) {
        fault(error, 'store revision')
      }
      if (!stopped) cancel = timer(look, options.every ?? 1000)
    }
    cancel = timer(look, options.every ?? 1000)
  }
  return api({
    graph,
    authenticate: host.who,
    subs,
    report,
    upgrade: options.upgrade ?? denoUpgrade,
    under: options.under,
    ...options.read ? { read: options.read } : {},
  })
}

/**
 * The host's one request handler: each plugin's route, and this package's
 * three endpoints, behind every plugin's filter. A filter that throws answers
 * the request with that refusal, and nothing past it runs: a `/ws` upgrade it
 * refuses (a `Refused`) opens, and answers each subscription with it. An
 * answer at 500 or over, from a route, a filter or a door, goes to
 * `host.report` with a `request` bundle named by its route (./request.ts
 * `served`).
 *
 * The route that names the path most closely wins, whichever plugin listed it:
 * literals, then patterns, then prefixes, with longer prefixes first and
 * plugin order between equals. A route may pass by answering null, and the next
 * closest is asked. `/apply`, `/query` and `/ws` are exact paths, so a plugin's
 * catch-all (`/*`) answers only what nothing else claims. A request no route
 * claimed goes to the doors, which refuse anything they do not serve.
 */
export let handler = (host: Hosting, options: Options = {}): Handler => {
  let under = options.under
  let routes = host.routes
  let report: Report | undefined = host.report
    ? (request, error) => {
      void host.report!(error ?? 'HTTP request failed', {
        request,
        during: { request: request.entity.eid },
      })
    }
    : undefined
  let door = options.doors === false
    ? undefined
    : graphDoor(host, options, report)
  // The routes that match a request, closest first.
  let claiming = (request: Request): Passing[] => {
    let path = new URL(request.url).pathname
    let doors = door && DOORS.includes(pathOf(request, under))
    return routes
      .filter((r) => routed(r, request.method, path) && (!doors || exact(r)))
      .sort((a, b) => closer(b, a) ? closer(a, b) ? 0 : 1 : -1)
  }
  // The route that answered, where one before it passed.
  let took = new WeakMap<Request, Passing>()
  let claimed = (request: Request) => took.get(request) ?? claiming(request)[0]
  let filters = host.filters ?? []
  let routeOf = (request: Request) => {
    let path = pathOf(request, under)
    return claimed(request)?.path ??
      (door && DOORS.includes(path) ? path : undefined)
  }
  // Whatever a request starts, a read on another thread too, answers the
  // route it came through and the page that sent it (@yaks/graph/asker).
  let asker = (request: Request): Asker | undefined => {
    let door = routeOf(request)
    let page = pageOf(request)
    return door ? { door, ...(page && { page }) } : undefined
  }
  let answer = async (request: Request): Promise<Response> => {
    try {
      for (let f of filters) await f(request)
    } catch (error) {
      // A socket hears its refusal on the socket, where its client reads it.
      if (!door || !(error instanceof Refused) || !socketing(request, under)) {
        throw error
      }
      let { socket, response } = (options.upgrade ?? denoUpgrade)(request)
      refusing(socket, error)
      return response
    }
    for (let route of claiming(request)) {
      took.set(request, route)
      let answered = await asking(
        asker(request),
        () => route.handle(request),
      )
      if (!answered) continue
      return request.method == 'HEAD' ? new Response(null, answered) : answered
    }
    took.delete(request)
    return door ? door(request) : new Response(null, { status: 404 })
  }
  return served((request) => asking(asker(request), () => answer(request)), {
    graph: host.graph,
    report,
    route: routeOf,
    redact: (request) => claiming(request).some((r) => r.sensitive),
  })
}
