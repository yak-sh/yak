// What every request to a meta-stack passes, whichever machine it runs on: the
// address it is routed by, space isolation, one catch that reports a failure
// and lets a deliberate refusal through, and the session and transport headers
// its answer leaves with. Which child answers is ./hostnames.ts's and the
// routes'. What only the host has (its pages, its sessions) it lends.
import { CallError, refused as toolRefusal } from '@yaks/tools/errors'
import { FILED } from '@yaks/api/refuse'
import { unheard } from '@yaks/graph/errors'
import { AppWorkerTimeout } from '@yaks/store/app-worker'
import { looking, protectedCookie } from '@yaks/identity/browser-cookie'
import { apex, type Host } from '@yaks/platform/host'
import {
  admitted,
  apexMark,
  collapsed,
  cors,
  hostOf,
  jsonDoor,
  type Route,
  route,
  unmounted,
} from '@yaks/platform/routes'
import { disconnected, origin, pageAttempt } from '@yaks/tracker/report'
import { refusal } from '@yaks/tracker/unseen'
import { defect, filing, within } from '@yaks/workerd/defects'
import { carrying } from './answers.ts'
import { sealed } from './kept.ts'

/** The routes behind the gateway. */
export type Next = (req: Request) => Promise<Response>

/** What the gateway reads of its host's environment. */
export type GateEnv = Host & Parameters<typeof within>[0] & {
  SESSION_SECRET?: string
  WORKER_NAME?: string
}

/** What a host lends the gateway. */
export type Gate = {
  env: GateEnv
  /** the page a failure of ours answers, naming its request and whether it is
   * on file */
  oops: (requestId?: string, filed?: boolean, status?: number) => Response
  /** the page a refusal answers, in its own words */
  declined: (why: string, status: number) => Response
  /** an answer with the caller's session renewed, where it is due */
  slid: (req: Request, res: Response) => Promise<Response>
  /** why a sign-in that may only look (`Claims.look`) may not make this
   * request, or null where it may */
  look?: (req: Request, person: string) => Promise<Response | null>
}

/** A hostname can answer on its own or carry an admitted request to its app. */
export type HostRoute = (
  req: Request,
  host: string,
  route: Route,
  next: Next,
) => Promise<Response | ((req: Request) => Request) | null>

let hosting = async (
  req: Request,
  gate: Gate,
  next: Next,
  resolve?: HostRoute,
): Promise<Response> => {
  let { env } = gate
  req = collapsed(req)
  let host = hostOf(req, env)
  let r = route(host, new URL(req.url).pathname, env)
  try {
    req = unmounted(req)
    // A look reads and nothing more, before any part or host route sees
    // it.
    let look = await looking(req, env)
    if (look) {
      let refused = await gate.look?.(req, look.person)
      if (refused) return sealed(refused, env)
    }
    let onHost = await resolve?.(req, host, r, next)
    if (onHost instanceof Response) return onHost
    // Space isolation (@yaks/platform/routes `admitted`), before `aim`
    // moves the address, since what must match is what the browser
    // addressed.
    let given = admitted(req, host, env)
    if ('answer' in given) return sealed(given.answer, env)
    req = given.req
    if (onHost) {
      req = onHost(req)
      r = route(hostOf(req, env), new URL(req.url).pathname, env)
    }
    let answer = await next(req)
    return sealed(
      apexMark(req, host, given.anyone ? cors(answer) : answer, env),
      env,
    )
  } catch (e) {
    // A caller that left is the request's own abort, or what the runtime
    // threw from a body read for it: another error, in words of its own.
    if (req.signal.aborted && e === req.signal.reason || disconnected(e)) {
      return new Response(null, { status: 499 })
    }
    if (e instanceof AppWorkerTimeout) {
      return sealed(e.response(jsonDoor(new URL(req.url).pathname)), env)
    }
    // A refusal is not a break (unseen.ts `refusal`, T-32655). A part that
    // relays a door's deliberate no by throwing what it was answered is
    // carrying an answer out, not a failure: it files nothing. Log one
    // line for the tail, and preserve its body and 4xx at JSON doors.
    // Typed tool refusals use the tools package's JSON and HTTP status.
    // A shaped refusal without a status is a bad request (400). Pages
    // keep a page, with the refusal's status, and a typed refusal's page
    // says its reason.
    let said = e instanceof Error ? e.message : String(e)
    let carried = e as { status?: number; body?: string } | null
    let tool = e instanceof CallError ? toolRefusal(e) : null
    let body = tool
      ? await tool.text()
      : typeof carried?.body == 'string'
      ? carried.body
      : said
    let status = tool?.status ?? carried?.status
    if (refusal(body, status)) {
      status ??= 400
      let path = new URL(req.url).pathname
      console.log(
        `yak: ${req.method} ${hostOf(req, env)}${path} refused ${status}: ${
          JSON.stringify(body)
        }`,
      )
      if (jsonDoor(path)) {
        let answer: unknown
        try {
          answer = JSON.parse(body)
        } catch {
          answer = { error: { code: 'refused', message: said } }
        }
        return sealed(
          Response.json(answer, { status, headers: carrying(e) }),
          env,
        )
      }
      let page = tool ? gate.declined(said, status) : gate.oops()
      return sealed(
        new Response(page.body, {
          status,
          headers: page.headers,
        }),
        env,
      )
    }
    // Failures here belong to the platform. The app's worker has its own
    // reporting boundary.
    // The host the router routed by, not the one the socket arrived on: it
    // is what names the space and the app this was on its way to, and after
    // `aimed` it is the address the platform derived rather than the
    // customer's own domain.
    let where = `${hostOf(req, env)}${new URL(req.url).pathname}`
    let requestId = crypto.randomUUID()
    console.log(
      `yak: ${req.method} ${where} failed ${requestId}: ${
        JSON.stringify(said)
      }`,
    )
    let told = filing(e)
    // What did not answer for now is asked again: a 503, never a fault.
    let failed = unheard(e) ? 503 : 500
    defect(e, {
      request: `${req.method} ${where}`,
      space: r.space,
      app: r.app,
      request_id: requestId,
    })
    // A JSON door's caller is code (an app's worker calling `./api/service`,
    // an MCP client): it gets the failure as JSON it can read, not a page.
    if (jsonDoor(new URL(req.url).pathname)) {
      return sealed(
        Response.json({
          error: {
            code: 'failed',
            message: 'Something went wrong. Try again shortly.',
            request_id: requestId,
          },
        }, {
          status: failed,
          headers: {
            'x-request-id': requestId,
            ...told ? { [FILED]: '1' } : {},
          },
        }),
        env,
      )
    }
    return gate.oops(requestId, told, failed)
  }
}

// The session slides at half its life. Use the original request even when
// hosting carried it to a different address. On our zone, the answer says
// how long this gateway took and whether its isolate just started.
let served = 0
export let gateway = (
  req: Request,
  gate: Gate,
  next: Next,
  resolve?: HostRoute,
): Promise<Response> => {
  let { env } = gate
  return within(
    env,
    {},
    async () => {
      let started = Date.now(), cold = served++ == 0
      let res = await protectedCookie(
        req,
        env,
        await gate.slid(req, await hosting(req, gate, next, resolve)),
      )
      let host = hostOf(req, env)
      if (host != apex(env) && !host.endsWith(`.${apex(env)}`)) return res
      // Every answer on our zone, including refusals and failures, carries
      // the transport policy. A customer's domain keeps its own policy.
      // Rebuilding handles immutable asset headers; an upgrade keeps the
      // runtime's socket, as an app's own answer does.
      let headers = new Headers(res.headers)
      headers.set(
        'strict-transport-security',
        'max-age=31536000; includeSubDomains',
      )
      let timing = [
        headers.get('server-timing'),
        `gateway;dur=${Date.now() - started}`,
        cold ? 'cold;dur=1' : null,
      ].filter(Boolean).join(', ')
      headers.set('server-timing', timing)
      let attempt = pageAttempt(
        req.headers.get('x-yak-page-request'),
        req.headers.get('x-yak-page-retry'),
      )
      if (attempt && host == apex(env)) {
        console.log({
          message: 'Browser request answered',
          ...attempt,
          status: res.status,
          timing,
        })
      }
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
        webSocket: (res as { webSocket?: unknown }).webSocket,
      } as ResponseInit)
    },
    undefined,
    {
      origin: origin(
        env.WORKER_NAME ?? 'yak',
        env.CF_VERSION_METADATA?.id,
        'gateway fetch',
        req,
      ),
    },
  )
}
