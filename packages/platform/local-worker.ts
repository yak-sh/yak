// An app's own worker on a host that keeps one release and no directory
// (./released.ts): its pages and declared commands run through the runner the
// host lends (@yaks/host/app-runner), prepared as yaks.app prepares them
// (./app-worker-run.ts), so its code is handed the same env.STORE, env.FILES
// and env.APP. Those doors come back sealed with a grant for this one store
// (./app-worker-grant.ts) under a secret made here, which dies with the
// process.
//
// A visitor here is nobody the store knows, so env.STORE writes as a page's
// own request does; env.APP writes as the app.
import { granted as sent, Refused } from '@yaks/egress'
import type { Clock } from '@yaks/fp'
import type { Actor, Bundle, Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { Unauthorized } from '@yaks/api/refuse'
import type { AppRunner } from '@yaks/host/app-runner'
import { nowhere } from '@yaks/workerd/app-runner'
import { workerReply } from './app-command.ts'
import { granted, itsApp } from './app-worker-grant.ts'
import { type AppWorkers, called, commandWorker } from './app-worker-run.ts'
import type { Who } from './caller.ts'
import type { App, Space } from './directory-types.ts'
import type { Calling } from './door.ts'
import { spaceHost } from './host.ts'
import { storeName } from './names.ts'
import { ADDRESS, GRANT } from './routes.ts'

/** What a release's worker answers where it is served. */
export type LocalWorker = {
  /** its answer to a request, whose 404 is its pass; null where the release
   * has no worker */
  page: (req: Request) => Promise<Response | null>
  /** one declared command, answered as its call's result */
  command: (
    path: string,
    args: Record<string, unknown>,
    call: Bundle,
  ) => Promise<Bundle[]>
  /** who a request through one of the worker's doors is from: the app, null
   * for its visitor, and undefined for a request that came another way. A
   * grant this host did not seal, or one that expired, is refused. */
  from: (req: Request) => Promise<Actor | null | undefined>
}

let HOST = { APEX: 'localhost' }
let SPACE = { slug: 'local' } as Space
let NOBODY: Who = { person: null, role: null }

// Mounted at the root, whatever its folder is called.
let appOf = (name: string) =>
  ({
    eid: identityEid('yak/local-app', [name]),
    slug: name.replace(/[^\w-]+/g, '-'),
    store: `local/${name}`,
    home: true,
    mount: '/',
    policy: 0,
  }) as App

let secretly = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')

/** The worker of the release called `name`, run by `runner`. */
export let localWorker = (
  { name, runner, report, clock }: {
    name: string
    runner: AppRunner<Calling>
    report?: (error: Error) => unknown
    clock?: Clock
  },
): LocalWorker => {
  let app = appOf(name)
  let store = storeName(SPACE, app)
  let secret = secretly()
  let workers: AppWorkers = {
    runner,
    host: HOST,
    secret,
    clock,
    name: () => name,
    absent: nowhere,
  }
  return {
    page: (req) => {
      // Only a host that routes custom domains says this.
      let headers = new Headers(req.headers)
      headers.delete(ADDRESS)
      return called(
        workers,
        SPACE,
        app,
        new Request(req, { headers }),
        NOBODY,
        'page',
        (res) => Promise.resolve(res),
      )
    },
    command: async (path, args, call) => {
      let { eid } = call.entity
      let res = await commandWorker(workers, SPACE, app, NOBODY, path, args, {
        call: eid,
        at: String((call.created as Comp | undefined)?.at ?? ''),
        source: String((call.call as Comp | undefined)?.source ?? eid),
        report: async (_, error) => void await report?.(error),
      })
      let said = await workerReply(res, path, name)
      return [{
        entity: { eid: '$answer' },
        content: { body: said.text },
        output: { source: eid, value: said.json ?? said.value },
      }]
    },
    from: async (req) => {
      if (!req.headers.has(GRANT)) return undefined
      let who = await granted(req, secret, store)
      if (!who) throw new Unauthorized('this grant opens nothing here')
      return itsApp(who, app) ? { by: app.eid, via: app.eid } : null
    },
  }
}

// Where a read an in-process door redirected goes next, as `fetch` follows
// one; a grant is for its own origin alone.
let onward = (req: Request, res: Response): Request | null => {
  let to = res.headers.get('location')
  if (
    !to || req.redirect != 'follow' || !['GET', 'HEAD'].includes(req.method) ||
    ![301, 302, 303, 307, 308].includes(res.status)
  ) return null
  let url = new URL(to, req.url)
  let headers = new Headers(req.headers)
  if (url.origin != new URL(req.url).origin) headers.delete(GRANT)
  return new Request(url, { method: req.method, headers, signal: req.signal })
}

/** Where a call the worker makes goes. One through its doors carries a grant
 * and is answered by `serve`, in this process, whatever address it names, so
 * a grant never leaves the host. Any other goes out through @yaks/egress,
 * which refuses a connection's sentinel, since no connection is lent here. */
export let outbound = (
  serve: (req: Request) => Response | Promise<Response>,
  send?: typeof fetch,
): (req: Request) => Promise<Response> => {
  let go = async (req: Request, hops = 20): Promise<Response> => {
    let { hostname } = new URL(req.url)
    if (req.headers.has(GRANT) || hostname == spaceHost(HOST, SPACE.slug)) {
      let res = await serve(req)
      let next = onward(req, res)
      if (!next) return res
      await res.body?.cancel()
      if (!hops) throw new TypeError('too many redirects')
      return go(next, hops - 1)
    }
    try {
      return await sent([], req, send)
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      return new Response(`This call was refused: ${e.message}`, {
        status: 403,
      })
    }
  }
  return (req: Request): Promise<Response> => go(req)
}
