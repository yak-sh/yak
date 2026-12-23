import { apex, type Host } from './host.ts'
import { bearing, queryRequest } from './routes.ts'
import { newer, type Version } from './running.ts'
import { type Bound, readable, TIME_LEFT, timeLeft } from '@yaks/workerd/fetch'
import { headed } from '@yaks/workerd/upgrade'
import { jittered, retried } from '@yaks/durable-object/resets'
import { type Clock, system } from '@yaks/fp'

export let upgrading = (req: Request): boolean =>
  req.headers.get('upgrade')?.toLowerCase() === 'websocket'

let CALLER = 'x-yak-outbound-caller'

type Outbound = { fetch(req: Request): Promise<Response> }

/** Attribute a platform request to the app named by the dispatch binding. */
export let appRequest = (req: Request, app: string): Request => {
  let headers = new Headers(req.headers)
  headers.set('cf-connecting-ip', app)
  return new Request(req, { headers })
}

/** A worker's Store read can use the query entrypoint. That entrypoint still
 * opens the grant and checks the app, reader and Store against the directory. */
export let appQuery = (
  req: Request,
  caller: unknown,
  env: Host,
): Request | null => {
  if (
    !caller || typeof caller != 'object' || !('app' in caller) ||
    typeof caller.app != 'string' || req.method != 'GET' || !bearing(req)
  ) {
    return null
  }
  let { protocol, hostname } = new URL(req.url)
  return protocol == 'https:' && hostname.endsWith(`.${apex(env)}`) &&
      queryRequest(req, env)
    ? appRequest(req, caller.app)
    : null
}

/** Carry a call, with its caller, over the private service's HTTP interface,
 * the way every other relay here answers. Over JS RPC, a body the service
 * relays from another service could arrive with chunks swapped: a resolved
 * capnp QueuedClient let a later ByteStream write overtake an earlier one
 * (capnproto/capnproto#2919, cloudflare/workerd#8382). RPC cannot carry the
 * WebSocket of a 101 response either. */
export let outgoing = (
  req: Request,
  caller: unknown,
  service: Outbound,
): Promise<Response> => {
  let headers = new Headers(req.headers)
  headers.set(CALLER, JSON.stringify(caller))
  return service.fetch(new Request(req, { headers }))
}

/** Unwrap the caller supplied by the outbound Worker, for any call it
 * carries over HTTP. Only its private service binding reaches this
 * entrypoint. */
export let incoming = <T>(
  req: Request,
  serve: (req: Request, caller: T) => Promise<Response>,
): Promise<Response> => {
  let headers = new Headers(req.headers)
  let caller = headers.get(CALLER)
  if (!caller) return Promise.resolve(new Response(null, { status: 400 }))
  headers.delete(CALLER)
  return serve(new Request(req, { headers }), JSON.parse(caller) as T)
}

/// callerLeft(new Request('https://a.test/'), 9_000, 1_000).headers.get('x-yak-time-left') -> '8000'
/// callerLeft(new Request('https://a.test/'), undefined, 1_000).headers.get('x-yak-time-left') -> null
/** A call an app's worker makes back into the platform, saying how long the
 * request that ran the worker still waits: until `until` (ms since the
 * epoch, as dispatch handed it in the caller). The platform then answers the
 * call before the worker's own wait ends and files the stall where it is,
 * rather than the app wearing a timeout that was the platform's. A shorter
 * wait the call already says stands. */
export let callerLeft = (
  req: Request,
  until: number | undefined,
  now: number,
): Request => {
  if (until == null || !Number.isFinite(until)) return req
  let left = Math.max(0, Math.round(until - now))
  let said = timeLeft(req)
  if (said != null && said <= left) return req
  let headers = new Headers(req.headers)
  headers.set(TIME_LEFT, String(left))
  return new Request(req, { headers })
}

let BEHIND = 'x-yak-behind'

/** The answer to an app's call, marked when it refuses the call (400 to 404)
 * and the kernel giving it is an older deploy than the one that ran the app:
 * the newer one may admit what this one does not know (bug 7e4c0e69, a
 * preview link). Only two versions of one Worker compare: a sibling deployed
 * from the same commit always has its own upload time. */
export let lagging = (
  answer: Response,
  ran: Version | undefined,
  mine: Version | null,
): Response => {
  if (answer.status < 400 || answer.status > 404) return answer
  if (!ran || ran.worker != mine?.worker || !newer(ran, mine)) return answer
  let headers = new Headers(answer.headers)
  headers.set(BEHIND, '1')
  return headed(answer, headers)
}

class Behind extends Error {
  answer: Response
  constructor(answer: Response) {
    super('an older deploy refused a call from a newer one')
    this.answer = answer
  }
}

/** Send an app's read again, pausing between sends (`retried`), while an older
 * deploy than the one that ran the app refuses it (`lagging`). The last
 * refusal answers once the next pause, and a send as long as the last one,
 * would reach `until` (ms since the epoch), when the app's own caller stops
 * waiting. A write keeps its one send. */
export let caughtUp = async (
  send: () => Promise<Response>,
  req: Request,
  until: number | undefined,
  time: Clock = system,
): Promise<Response> => {
  let last: Behind
  let took = 0
  try {
    return await retried(
      async () => {
        let at = time.now()
        let answer = await send()
        took = time.now() - at
        if (!answer.headers.has(BEHIND)) return answer
        throw last = new Behind(answer)
      },
      readable(req),
      (e) => e instanceof Behind,
      async (next) => {
        if (until == null || time.now() + next + took >= until) throw last
        await last.answer.body?.cancel()
        await jittered(time)(next)
        req.signal.throwIfAborted()
      },
    )
  } catch (e) {
    if (!(e instanceof Behind)) throw e
    let headers = new Headers(e.answer.headers)
    headers.delete(BEHIND)
    return headed(e.answer, headers)
  }
}

type DispatchOptions<Caller> = {
  outbound: { CALLER: Caller }
  limits?: { cpuMs: number; subRequests: number }
}

export type Dispatch<Caller> = {
  get(
    name: string,
    args: Record<string, unknown>,
    options: DispatchOptions<Caller>,
  ): Bound
}

let DISPATCH = 'x-yak-dispatch'

/** Keep the account's outbound Worker attached to dispatch when object
 * hosts call through the kernel. HTTP carries upgrade responses as well. */
export let dispatchThrough = <Caller>(service: Bound): Dispatch<Caller> => ({
  get: (name, args, options) => ({
    fetch: (request, init) => {
      let headers = new Headers(request.headers)
      headers.set(DISPATCH, JSON.stringify([name, args, options]))
      return service.fetch(new Request(request, { headers }), init)
    },
  }),
})

export let dispatchIn = <Caller>(
  ns: Dispatch<Caller>,
  request: Request,
): Promise<Response> => {
  let headers = new Headers(request.headers)
  let arg = headers.get(DISPATCH)
  if (!arg) return Promise.resolve(new Response(null, { status: 400 }))
  headers.delete(DISPATCH)
  let [name, args, options]: Parameters<Dispatch<Caller>['get']> = JSON.parse(
    arg,
  )
  return ns.get(name, args, options).fetch(new Request(request, { headers }))
}
