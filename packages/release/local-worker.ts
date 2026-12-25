// An app's own worker in a child stack on this machine (./app-stack.ts): its
// pages and declared commands run through the runner the host lends
// (@yaks/host/app-runner), prepared as yaks.app prepares them
// (./app-worker-run.ts), so its code is handed the same env.STORE, env.FILES
// and env.APP. Those doors come back sealed with a grant for this one store
// (./app-worker-grant.ts) under a secret that dies with the process.
import { rebuild } from '@yaks/api'
import { Unauthorized } from '@yaks/api/refuse'
import { workerReply } from '@yaks/connector/app-command'
import { granted as sent, Refused } from '@yaks/egress'
import type { Clock } from '@yaks/fp'
import type { Comp } from '@yaks/graph'
import type { AppRunner } from '@yaks/host/app-runner'
import { type Vouch, vouchOf } from '@yaks/member/app-authority'
import { nobody, vouched, vouchedAs } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { spaceHost } from '@yaks/platform/host'
import { ADDRESS, GRANT, MOUNT } from '@yaks/platform/routes'
import { type Calling, forwarding } from '@yaks/store/door'
import type { LocalWorker } from '@yaks/store/local-worker-type'
import { nowhere } from '@yaks/workerd/app-runner'
import { granted } from './app-worker-grant.ts'
import { type AppWorkers, called, commandWorker } from './app-worker-run.ts'

export type { LocalWorker } from '@yaks/store/local-worker-type'

let HOST = { APEX: 'localhost' }

/** The app a child stack holds, as its parent keeps it. */
export type Held = {
  /** the child's name, which its worker's grants are for */
  name: string
  space: Space
  app: App
  /** who works at this machine, the app's owner */
  person?: string
  /** what the worker's grants are sealed with */
  secret: string
}

/** A secret for one process's grants. */
export let secretly = (): string =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')

/** Who a request is from: whom a worker's grant names, or whom the parent
 * stack vouched. None for a request that names no app, which is the parent's
 * own. A grant this process did not seal is refused. */
export let caller =
  ({ name, secret }: Pick<Held, 'name' | 'secret'>) =>
  async (req: Request): Promise<Vouch | undefined> => {
    if (!req.headers.has(GRANT)) {
      return req.headers.has('x-yak-app') ? vouchOf(req) : undefined
    }
    let who = await granted(req, secret, name)
    if (!who) throw new Unauthorized('this grant opens nothing here')
    return vouchOf(new Request(req.url, { headers: vouched(who) }))
  }

/** The worker of the app held, run by `runner`. */
export let localWorker = (
  { name, space, app, person, secret, runner, report, clock }: Held & {
    runner: AppRunner<Calling>
    report?: (error: Error) => unknown
    clock?: Clock
  },
): LocalWorker => {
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
      // A worker is asked at its app's own segment, as on yaks.app.
      let url = new URL(req.url)
      url.pathname = `/${app.slug}${url.pathname}`
      return called(
        workers,
        space,
        app,
        rebuild(req, {}, url),
        vouchedAs(req.headers),
        'page',
        (res) => Promise.resolve(res),
      )
    },
    command: async (path, args, call) => {
      let { eid } = call.entity
      let made = call.created as Comp | undefined
      let who = person && made?.by == person
        ? { person, role: 'owner' as const }
        : nobody
      let res = await commandWorker(workers, space, app, who, path, args, {
        call: eid,
        at: String(made?.at ?? ''),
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
 * a grant never leaves the host. What the call says of who is asking is
 * dropped: only its grant is believed. Any other goes out through
 * @yaks/egress, which refuses a connection's sentinel, since no connection is
 * lent here. */
export let outbound = (
  { name, space, app }: Pick<Held, 'name' | 'space' | 'app'>,
  serve: (req: Request) => Response | Promise<Response>,
  send?: typeof fetch,
): (req: Request) => Promise<Response> => {
  let mount = `/${app.slug}/`
  let inside = (req: Request): Request => {
    let url = new URL(req.url)
    if (url.pathname.startsWith(mount)) {
      url.pathname = url.pathname.slice(mount.length - 1)
    }
    let asked = rebuild(req, { headers: new Headers(req.headers) }, url)
    forwarding(asked, name, { eid: app.eid, space: space.eid, access: '' })
    asked.headers.delete('x-yak-access')
    asked.headers.set(MOUNT, mount)
    asked.headers.set(ADDRESS, req.url)
    return asked
  }
  let go = async (req: Request, hops = 20): Promise<Response> => {
    let { hostname } = new URL(req.url)
    if (req.headers.has(GRANT) || hostname == spaceHost(HOST, space.slug)) {
      let res = await serve(inside(req))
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
