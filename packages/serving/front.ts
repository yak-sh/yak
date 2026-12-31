import { preferSite } from './public-site-choice.ts'
// yak-front takes yaks.app's routes and answers what Site's cache holds, so a
// request answered from the edge never waits for the kernel to start (T-133886,
// D-133933). A Worker's isolate pays for everything uploaded with it, used or
// not, and a hit through a service binding runs no code of the Worker behind it,
// so the gateway's first question lives here, in an upload of its own.
//
// Everything else goes on to the kernel unchanged. The front answers if the
// request reaches its deadline. It holds no secret and sends a background
// wake to the Store a kept page names.
// What it can't decide from the request alone (a
// signature, who someone is, whether a custom domain is anybody's) is the
// kernel's, so a person's cookie it may rely on is read only to route: a forged
// one earns the slow path, and the kernel verifies whatever comes to it. A
// custom domain is asked of Site by its own hostname, and Site reads the
// directory for it on a miss.
import { caught, origin, queue, type Sink } from '@yaks/tracker/report'
import type { Fetcher } from '@yaks/store/door'
import { apex, type Host } from '@yaks/platform/host'
import {
  asked,
  homed,
  isListing,
  listing,
  LOGIN,
  remember,
  SITE_CHECKED,
  type Timer,
} from './kept-page.ts'
import { page as documentPath } from '@yaks/platform/file-rules'
import {
  dataAtEdge,
  fixed,
  packageAt,
  publicRead,
  recordsUse,
  releaseAddress,
  scope,
  sealed,
  type Seen,
  shareable,
  stranger,
  UNKEPT_AT,
  uploaded,
} from './kept.ts'
import { opens } from '@yaks/platform/answers'
import { packagePath } from '@yaks/platform/routes'
import { cookieValue, HOST_COOKIE } from '@yaks/platform/cookie'
import {
  badgeFollowed,
  FRONT_VIEW,
  isHome,
  isPage,
  isView,
  pointOf,
  stepOf,
  type Visited,
} from '@yaks/visits/view-point'
import {
  type Conversion,
  conversionOf,
  keep,
} from '@yaks/visits/platform-arrival'
import {
  ADMIN_BROWSE,
  apexMark,
  appGuideRead,
  BROWSE,
  collapsed,
  DASHBOARD_WARM_VERSION,
  foreign,
  guarded,
  handedOff,
  hostOf,
  loopback,
  managed,
  platform,
  previewRead,
  previewWait,
  previewWaiting,
  QUERY_PASS,
  queryRequest,
  sameOrigin,
  signInReturn,
  spaced,
  spaceDoor,
  timedOut,
} from '@yaks/platform/routes'
import { BROWSE_ID, relayBrowseBody, WIRE } from '@yaks/browser/visit-wire'
import { type Clock, within } from '@yaks/fp'
import { VERSION } from '@yaks/workerd/worker'
import {
  answerBy,
  type Bound,
  budgeted,
  hedged,
  readable,
  readWithFallback,
  resending,
} from '@yaks/workerd/fetch'
import { dispatchRetryWindow, workerWaits } from '@yaks/store/app-worker'
import { gzipped } from '@yaks/workerd/gzip'
import { ANSWERS, pageKind } from './interaction.ts'
import { releaseFile, releaseScript } from '@yaks/web/release-assets'
import { wakeStore } from '@yaks/store/store-waking'
import { visitorLocation } from '@yaks/visits/visitor-location'
import type { Children } from '@yaks/host/children'
import {
  browserRequestId,
  rayOf,
  rayTiming,
  socketAttempt,
} from '@yaks/trace/browser'

/** The header the front's own deploy is said in, beside the kernel's. */
export let FRONT_VERSION: string = 'x-yak-front-version'

export type Lent = { waitUntil: (work: Promise<unknown>) => void }

export type FrontEnv = Host & {
  // The uncached gateway, cached Site, and the Store named by a kept page.
  KERNEL: Bound
  RELEASE_ASSETS?: Bound
  QUERY?: Pick<Fetcher, 'fetch'>
  SITE: Pick<Fetcher, 'fetch'>
  PUBLIC_SITE?: Pick<Fetcher, 'fetch'>
  PUBLIC_SITE_HOST?: string
  STORE: Children
  USES: {
    used(eid: string): Promise<void> | void
  }
  ADS?: { told(c: Conversion): Promise<void> }
  // The sandbox CLI this Worker's assets carry (wrangler.toml `[assets]`).
  CLI: Pick<Fetcher, 'fetch'>
  VIEWS?: { writeDataPoint(point: unknown): void }
  ROUTE_MEMORY?: { writeDataPoint(point: unknown): void }
  ERRORS?: { send: (body: never) => Promise<void> }
  WORKER_NAME?: string
  CF_VERSION_METADATA?: { id: string }
  CLOCK?: Clock
}

// A session lives ninety days and slides at half of that (session.ts `slid`).
let HALF_LIFE = 45 * 24 * 60 * 60

// The cookie's readable half, for routing only. A browser seal is `{via, exp}`,
// a session `{person, space, via, exp}`.
let claimed = (token: string) => {
  try {
    let body = token.split('.')[0].replaceAll('-', '+').replaceAll('_', '/')
    return JSON.parse(atob(body)) as {
      person?: string
      via?: string
      exp?: number
    }
  } catch {
    return null
  }
}

/** Whether this request's cookie owes it nothing from the kernel on the way
 * out: past half its life it is re-minted (session.ts `browsing`, `slid`), and
 * a session with no browser in it gains one. No cookie owes nothing here: a
 * visitor gets their instrument at the first door that uses one. */
let routedCookie = (req: Request) => {
  let header = req.headers.get('cookie')
  return cookieValue(header, HOST_COOKIE) ?? cookieValue(header)
}

export let settled = (
  req: Request,
  now: number = Date.now(),
  _env: Host = {},
): boolean => {
  let token = routedCookie(req)
  if (!token) return true
  let claims = claimed(token)
  return !!claims?.via && typeof claims.exp == 'number' &&
    claims.exp - now / 1000 > HALF_LIFE
}

/** The session this request's cookie holds where it names a person, read only
 * to route: the kernel serves a signed-in request for a page kept for
 * strangers (kept-page.ts `asked`). */
let session = (req: Request) => {
  let token = routedCookie(req)
  return token && claimed(token)?.person ? token : null
}

// An existing anonymous browser seal can route to a public query. The
// gateway still verifies the browser before identifying it in /who.
let browser = (req: Request): boolean => {
  let token = routedCookie(req)
  let claims = token && claimed(token)
  return !!claims && typeof claims == 'object' && !('person' in claims) &&
    typeof claims.via == 'string'
}

// What an answer from here says about the time it took, under the same names
// the gateway uses for its own.
let served = 0
let SITE_WAIT = 60
// A bare app file may still need the app worker after Site passes. Give Site
// time for a normal hit without putting a slow fill and the app in series.
let FILE_SITE_WAIT = 250
// Let the kernel finish retrying a refused app dispatch before treating
// its entire hop as lost. The kernel still times out an ordinary slow app.
let APP_HOP_WAIT = workerWaits.page + dispatchRetryWindow + 5_000
// No other Site hop holds a visitor longer than this: the kernel answers
// whatever Site holds, and a Site that stalls finishes behind it.
let SITE_STALL = 2_000
// Give the query worker the first read while keeping the gateway available
// if its service hop stalls.
let QUERY_GRACE = 2_000
// Leave most of the 1.5 s picture-open budget for the answer and its paint.
let CONNECTIONS_GRACE = 650
// A release file reaches the kernel's assets in tens of milliseconds, rarely
// more than half a second. Every module holds the page from being usable, so
// one whose hop stalls is asked for again then, not after five seconds.
let RELEASE_GRACE = 500
let finished = (
  res: Response,
  req: Request,
  env: Host,
  at: number,
  cold: boolean,
  said: string[],
) => {
  let out = sealed(res, env)
  out.headers.set(
    'strict-transport-security',
    'max-age=31536000; includeSubDomains',
  )
  out.headers.set(
    'server-timing',
    [
      out.headers.get('server-timing'),
      ...said,
      `front;dur=${Date.now() - at}`,
      cold ? 'cold;dur=1' : null,
      htmlRay(req, out),
    ].filter(Boolean).join(', '),
  )
  return out
}

let htmlRay = (req: Request, res: Response) =>
  res.headers.get('content-type')?.includes('text/html')
    ? rayTiming(req)
    : undefined

// The elapsed service call includes the cache and Worker startup. Site's own
// timings account for work after the handler began.
let timer = (said: string[]): Timer => ({
  time: async (_name, work, status) => {
    let at = Date.now()
    let answer = await work()
    let cache = status?.(answer)
    said.push(
      `site_binding;dur=${Date.now() - at}${cache ? `;desc="${cache}"` : ''}`,
    )
    return answer
  },
  include: (timing) => {
    if (timing) said.push(timing)
  },
})

// A use is a receipt the platform store keeps an hour (@yaks/directory/used):
// one a key per hour from this isolate, whatever the traffic.
let HOUR = 60 * 60 * 1000
let receipts = new Map<string, number>()
let remembered = (eid: string, now = Date.now()) => {
  if ((receipts.get(eid) ?? 0) > now) return true
  if (receipts.size >= 1000) receipts.clear()
  receipts.set(eid, now + HOUR)
  return false
}

/** What the edge holds for this request; null when it is the kernel's, or the
 * status Site refused an apex page with (a 4xx), which the kernel answers. */
export let kept = (
  req: Request,
  env: FrontEnv,
  ctx: Lent,
  said: string[] = [],
  signal?: AbortSignal,
  countView: (count: () => void) => void = (count) => count(),
): Promise<Response | number | null> | null => {
  let url = new URL(req.url)
  let host = hostOf(req, env), path = url.pathname
  if (
    (req.method != 'GET' && req.method != 'HEAD') ||
    platform(host, path, env) || handedOff(host, path, env) ||
    guarded(req) &&
      !sameOrigin(
        host,
        req.headers.get('origin'),
        env,
        req.headers.get('sec-fetch-site'),
      ) ||
    !settled(req, Date.now(), env)
  ) return null
  if (host == apex(env)) {
    if (
      !isListing(path) ||
      path == LOGIN && (!stranger(req) || url.searchParams.has('app'))
    ) return null
    return listing(
      req,
      path == '/docs' || path.startsWith('/docs/')
        ? withSite(env, host)
        : env.SITE,
      apex(env),
      path,
    ).then(
      async (page) => {
        if (page.status >= 500) return null
        // Site keeps no page that isn't found (@yaks/gallery/public-site `rendered`), so a 4xx
        // is a page the kernel answers too: a missing one, or one this Worker
        // lists before Site's deploy does (wrangler.ts `door`).
        if (page.status >= 400) {
          await page.body?.cancel()
          return page.status
        }
        // A visit to the home page is the funnel's first step
        // (./funnel-step.ts).
        if (env.VIEWS && isHome(req, path, page)) {
          env.VIEWS.writeDataPoint(stepOf('home', req as Visited))
        }
        // And so is a page an app's badge or line led to (./funnel-step.ts
        // `badge`).
        let app = env.VIEWS && badgeFollowed(req, page)
        if (app) {
          env.VIEWS!.writeDataPoint(
            stepOf('badge', req as Visited, { button: app }),
          )
        }
        // The ad network whose click brought this visit is the kernel's to tell
        // (@yaks/visits/ads), behind this answer; the arrival is kept here (arrival.ts).
        let c = env.ADS && isPage(req, page) && conversionOf('view', req)
        if (c) {
          ctx.waitUntil(
            env.ADS!.told(c).catch((e) =>
              report(e, env, ctx, 'front ads', req)
            ),
          )
        }
        return keep(req, page)
      },
    )
  }
  // `x.y.yaks.app` is the kernel's to say what it is (@yaks/platform/routes `route`). A
  // custom domain is asked of Site by its own hostname, as a space's is, and
  // Site reads whose it is (@yaks/gallery/public-site `atDomain`).
  if (
    !foreign(host, env) && host.slice(0, -apex(env).length - 1).includes('.')
  ) return null
  if (spaceDoor(path)) return null
  let person = session(req)
  let read = publicRead(path)
  return asked(
    req,
    person || read || !splitPath(path) || foreign(host, env)
      ? env.SITE
      : withSite(env, host),
    host,
    null,
    timer(said),
    (answer, at) =>
      countView(() => {
        // Site's accepted answer names the Store for the page's first data call.
        if (person && req.method == 'GET' && at.store && opens(answer)) {
          let store = at.store
          ctx.waitUntil(
            wakeStore(
              env.STORE,
              store,
              (error) => report(error, env, ctx, 'front wake', req),
              env.CLOCK?.now(),
              env.CLOCK,
            ),
          )
        }
        if (env.VIEWS && isView(answer)) {
          env.VIEWS.writeDataPoint(pointOf(req as Visited, answer, at))
        }
        if (
          answer.status < 400 && (!read || read == 'query') &&
          recordsUse(req) && !remembered(at.app)
        ) {
          ctx.waitUntil(
            Promise.resolve(env.USES.used(at.app)).catch((e) =>
              report(e, env, ctx, 'front used', req)
            ),
          )
        }
      }),
    person,
    signal,
    (read == 'query' || read == 'vocab') && browser(req) ? {} : undefined,
  )
}

let choices = new WeakMap<FrontEnv['SITE'], FrontEnv['SITE']>()
let splitPath = (path: string) =>
  !uploaded(path) && (!fixed(path) || releaseAddress(path))

let publicSite = (env: FrontEnv, host: string) =>
  !env.PUBLIC_SITE_HOST || env.PUBLIC_SITE_HOST == host
    ? env.PUBLIC_SITE
    : undefined

let withSite = (env: FrontEnv, host: string): FrontEnv['SITE'] => {
  let site = publicSite(env, host)
  if (!site) return env.SITE
  let door = choices.get(site)
  if (!door) {
    door = { fetch: preferSite(site, env.SITE) }
    choices.set(site, door)
  }
  return door
}

// Other routes let Site fill the cache behind the kernel's answer.
let glance = async (
  req: Request,
  env: FrontEnv,
  ctx: Lent,
  said: string[],
  wait: number,
) => {
  let stop = new AbortController()
  let at = (env.CLOCK?.now ?? Date.now)()
  let work = Promise.resolve(kept(req, env, ctx, said, stop.signal))
    .then((answer) => ({ answer }))
  try {
    let ready = await within(work, wait, env.CLOCK)
    if (ready) return ready.answer
    stop.abort()
    ctx.waitUntil(
      work.then(({ answer }) => {
        if (answer instanceof Response) return answer.body?.cancel()
      }).catch((error) => {
        report(error, env, ctx, 'front Site fill', req)
      }),
    )
    return null
  } finally {
    said.push(`site;dur=${(env.CLOCK?.now ?? Date.now)() - at}`)
  }
}

let publicReadRace = async (
  req: Request,
  env: FrontEnv,
  ctx: Lent,
  said: string[],
  waiting: (name: string) => void,
  signal: AbortSignal,
  grace: number,
) => {
  let count = () => {}
  let now = env.CLOCK?.now ?? Date.now
  let began = now()
  let sent = began
  waiting('site_wait')
  let answer = await readWithFallback(
    async (signal) => {
      try {
        let page = await kept(
          req,
          env,
          ctx,
          said,
          signal,
          (view) => count = view,
        )
        return page instanceof Response ? page : null
      } catch (error) {
        if (!signal.aborted) report(error, env, ctx, 'front Site fill', req)
        return null
      }
    },
    (signal) => {
      sent = now()
      waiting('kernel_wait')
      let headers = new Headers(req.headers)
      headers.set(SITE_CHECKED, '1')
      headers.set(FRONT_VIEW, '1')
      return resending(
        env.KERNEL,
        new Request(req, { headers, signal }),
        env.CLOCK,
        APP_HOP_WAIT,
      )
    },
    grace,
    AbortSignal.any([req.signal, signal]),
    (work) => ctx.waitUntil(work),
    env.CLOCK,
  )
  said.push(`site;dur=${(answer.primary ? now() : sent) - began}`)
  if (answer.primary) count()
  return answer
}

let report = (
  error: unknown,
  env: FrontEnv,
  ctx: Lent,
  where: string,
  req: Request,
  tags?: Record<string, string>,
  fault = 'request timeout',
) => {
  let source = origin(
    env.WORKER_NAME ?? 'yak-front',
    env.CF_VERSION_METADATA?.id,
    where,
    req,
  )
  ctx.waitUntil(
    caught(error, {
      sink: env.ERRORS ? queue(env.ERRORS as never) : (() => {}) as Sink,
      ...source,
      ...tags && {
        tags: { ...source.tags, ...tags },
        fault,
      },
    }),
  )
}

// The static asset router can answer without starting the kernel, so its
// failure needs a separate door to the bytes archived before promotion.
let recoverModule = async (
  req: Request,
  res: Response,
  env: FrontEnv,
  ctx: Lent,
  signal: AbortSignal,
): Promise<Response> => {
  let path = new URL(req.url).pathname
  if (
    !env.RELEASE_ASSETS || !readable(req) || !releaseScript.test(path) ||
    hostOf(req, env) != apex(env)
  ) return res
  let tags = { asset: path, status: String(res.status) }
  report(
    new Error(`Release asset origin answered ${res.status}`),
    env,
    ctx,
    'front release asset',
    req,
    tags,
    'release asset origin error',
  )
  let archived = await env.RELEASE_ASSETS.fetch(
    new Request(req, {
      signal: AbortSignal.any([req.signal, signal]),
    }),
  ).catch((error) => {
    if (!req.signal.aborted && !signal.aborted) {
      report(
        error,
        env,
        ctx,
        'front release archive',
        req,
        tags,
        'release asset archive error',
      )
    }
    return null
  })
  if (!archived) return res
  if (archived.status != 200 && archived.status != 304) {
    await archived.body?.cancel()
    return res
  }
  await res.body?.cancel()
  return archived
}

// A platform page's redirect is a decision, so its answer should leave at
// once: the edge's own 303 for a signed-out Manage visit takes 2 ms. Its time
// is judged here, where it is known, because the browser's open timing cannot
// tell a hop's answer from its first connection
// (@yaks/tracker/interaction-report `requestOffset`). Past the budget it is
// slow, and past twice it a bug, which names the stages the answer said it
// spent. An app's redirect is not judged: it is an answer of the app's whole
// path (its site, route, release and worker), as long as any of its pages,
// and none of those is held to this budget. 70 of them filed one bug when a
// cold custom domain's moved image took 2.2 s (T-7711). A form press's 303 is
// not a decision either: it answers the write the press made, so it is held
// to a save's budget (@yaks/serving/interaction `ANSWERS`). A Connections
// save on staging took 2.6 s, nearly all of it the store's write, and filed a
// bug against the 1 s a decision gets. Nor is the 303 that answers a person's
// return from an outside service (`/connections/callback`, `/selling/callback`,
// `/login/<name>/callback`): it is a GET, but it exchanges what the service
// gave and saves it first, so it has a save's budget too.
export let REDIRECT_BUDGET: number = 1000
let budgetFor = (req: Request) =>
  (req.method == 'GET' || req.method == 'HEAD') &&
    !new URL(req.url).pathname.endsWith('/callback')
    ? REDIRECT_BUDGET
    : ANSWERS.saved
let REDIRECTS = new Set([301, 302, 303, 307, 308])

export let slowRedirect = (
  req: Request,
  res: Response,
  ms: number,
  env: FrontEnv,
  ctx: Lent,
): void => {
  let budget = budgetFor(req)
  if (
    !REDIRECTS.has(res.status) || ms <= budget ||
    hostOf(req, env) != apex(env)
  ) return
  let page = pageKind(new URL(req.url).pathname)
  let timing = res.headers.get('server-timing')
  let source = origin(
    env.WORKER_NAME ?? 'yak-front',
    env.CF_VERSION_METADATA?.id,
    'front redirect',
    req,
  )
  ctx.waitUntil(caught(
    Object.assign(
      Error(`${page} redirect took ${ms} ms (budget ${budget} ms)`),
      { name: 'Slow redirect' },
    ),
    {
      sink: env.ERRORS ? queue(env.ERRORS as never) : (() => {}) as Sink,
      ...source,
      level: ms > 2 * budget ? 'error' : 'warning',
      fault: `slow redirect|${page}`,
      tags: {
        ...source.tags,
        page,
        status: res.status,
        ms,
        budget,
        ...timing ? { timing } : {},
      },
    },
  ))
}

let browseBody = (
  req: Request,
  path: string,
  res: Response,
  env: FrontEnv,
  ctx: Lent,
) => {
  if (
    req.method != 'POST' || (path != BROWSE && path != ADMIN_BROWSE) ||
    res.headers.get('content-type') != WIRE || !res.body
  ) return res.body
  let browse_id = browserRequestId(req.headers.get(BROWSE_ID))
  let ray = rayOf(req.headers.get('cf-ray'))
  console.log({
    message: 'Browse front opened the reply body',
    browse_id,
    ray,
  })
  return relayBrowseBody(res.body, env.CLOCK?.now ?? Date.now, (delivery) => {
    let { bytes, last_byte_ms, elapsed_ms, outcome } = delivery
    console.log({
      message: 'Browse front ended the reply body',
      browse_id,
      ray,
      outcome,
      bytes,
      last_byte_ms,
      elapsed_ms,
      ...delivery.outcome == 'cancelled' ? { waiting: delivery.waiting } : {},
    })
    if (delivery.outcome == 'failed') {
      report(
        delivery.error,
        env,
        ctx,
        'front browse body',
        req,
        {
          ...browse_id ? { browse_id } : {},
          ...ray ? { ray } : {},
          browse_bytes: String(bytes),
          browse_elapsed_ms: String(elapsed_ms),
          ...last_byte_ms == null
            ? {}
            : { browse_last_byte_ms: String(last_byte_ms) },
        },
        'Browse front lost its upstream body',
      )
    }
  })
}

// Record only the route stage of the answer the front hands back. A retry
// or a query passed to the kernel counts once, and the point identifies
// neither its app nor its caller.
let routed = (
  req: Request,
  res: Response,
  env: FrontEnv,
  ctx: Lent,
  worker: 'kernel' | 'query',
) => {
  if (!env.ROUTE_MEMORY) return
  let timing = res.headers.get('server-timing') ?? ''
  let route =
    /(?:^|,\s*)route;dur=(\d+(?:\.\d+)?);desc="(memory|directory|fresh)"(?=,|$)/
      .exec(timing)
  if (!route) return
  try {
    env.ROUTE_MEMORY.writeDataPoint({
      indexes: [worker],
      blobs: [route[2], worker],
      doubles: [Number(route[1])],
    })
  } catch (error) {
    report(error, env, ctx, 'front route memory', req)
  }
}

/** Whether this is the apex's sandbox CLI (./launch.ts fetches it),
 * which this Worker's assets hold and the kernel's don't. A local dev run's
 * bare loopback host is its apex, as it is the kernel's. */
let cli = (req: Request, env: FrontEnv) => {
  let host = hostOf(req, env)
  return (host == apex(env) || loopback(host)) &&
    new URL(req.url).pathname.startsWith('/_cli/')
}

// Shared modules have the same bytes for every app and browser. On a hit,
// Site's cache answers before the kernel or the Files handler starts.
let shared = async (req: Request, site: FrontEnv['SITE'], path: string) => {
  if (
    req.method != 'GET' || req.cache == 'no-store' ||
    [...req.headers.keys()].some((h) => h == 'range' || h.startsWith('if-'))
  ) return null
  let answer = await site.fetch(
    new Request(packageAt(path), {
      signal: req.signal,
    }),
  )
  if (answer.ok && answer.status == 200) return answer
  await answer.body?.cancel()
  if (answer.status >= 500) {
    throw new Error(`Site package cache answered ${answer.status}`)
  }
  return null
}

let serving = async (
  req: Request,
  env: FrontEnv,
  ctx: Lent,
  waiting: (name: string) => void,
  signal: AbortSignal,
  preview: boolean,
) => {
  if (req.headers.has(FRONT_VIEW)) {
    let headers = new Headers(req.headers)
    headers.delete(FRONT_VIEW)
    req = new Request(req, { headers })
  }
  let url = new URL(req.url), path = url.pathname
  if (preview || appGuideRead(req.method, path)) {
    waiting('kernel_wait')
    return await env.KERNEL.fetch(
      new Request(req, {
        signal: AbortSignal.any([req.signal, signal]),
      }),
    )
  }
  let at = Date.now(), cold = served++ == 0, said: string[] = []
  let host = hostOf(req, env)
  let socket = req.headers.get('upgrade') == 'websocket' && socketAttempt(url)
  if (socket) {
    console.log({
      message: 'Browser socket reconnect reached the front',
      socket,
      ray: rayOf(req.headers.get('cf-ray')),
    })
  }
  let manageRequest = host == apex(env) && shareable(req, path)
    ? collapsed(req)
    : null
  let manage = manageRequest && managed(new URL(manageRequest.url).pathname)
  let read = publicRead(path)
  let appAddress = host != apex(env) && !read && shareable(req, path) &&
    !spaceDoor(path)
  // An addressed upload miss has the same origin work through either door.
  // Let Site finish its fill instead of racing it with a second read.
  let appLoad = appAddress && !uploaded(path) &&
    (documentPath(path) || fixed(path))
  let appFile = appAddress && !appLoad && settled(req, at, env)
  let publicData = host != apex(env) && (read == 'query' || read == 'vocab') &&
    browser(req) &&
    dataAtEdge(req, path) && shareable(req, path) && settled(req, at, env)
  // Every app file gets a bounded Site head start, a crawler's robots.txt as
  // much as a browser's image, signed in or not. `kept` still uses the legacy
  // Site for a session and rejects stranger-only hits.
  let fileRace = appFile && !uploaded(path)
  let pageRace = appLoad && !session(req) && publicSite(env, host) &&
    !foreign(host, env) && splitPath(path)
  let race = (fileRace || pageRace) && !cli(req, env) &&
    !req.headers.has('Cloudflare-Workers-Version-Overrides')
  let refused: number | null = null
  let fallback: Response | undefined
  if (race) {
    let raced = await publicReadRace(
      req,
      env,
      ctx,
      said,
      waiting,
      signal,
      fileRace ? FILE_SITE_WAIT : SITE_WAIT,
    )
    if (raced.primary) {
      return finished(raced.response, req, env, at, cold, said)
    }
    fallback = raced.response
  } else {try {
      if (cli(req, env)) {
        waiting('cli_wait')
        return await env.CLI.fetch(req)
      }
      if (host == apex(env) && packagePath(path)) {
        waiting('site_package_wait')
        let asset = await shared(req, env.SITE, path)
        if (asset) return finished(asset, req, env, at, cold, said)
      }
      let atSpace = manageRequest && spaced(path)
      let dashboard = atSpace && 'view' in atSpace &&
        atSpace.view == 'dashboard' &&
        !req.headers.has(DASHBOARD_WARM_VERSION) &&
        !req.headers.has('Cloudflare-Workers-Version-Overrides')
      let login = (
          manageRequest && manage && !('moved' in manage) &&
          !('door' in manage)
        )
        ? manageRequest
        : dashboard
        ? req
        : null
      if (login && !routedCookie(req)) {
        let redirect = signInReturn(login, env)
        return finished(
          dashboard ? keep(req, redirect) : redirect,
          req,
          env,
          at,
          cold,
          said,
        )
      }
      waiting('site_wait')
      let page = await glance(
        req,
        env,
        ctx,
        said,
        appLoad ? SITE_WAIT : SITE_STALL,
      )
      if (page instanceof Response) {
        return finished(page, req, env, at, cold, said)
      }
      refused = page
    } catch (error) {
      report(error, env, ctx, 'front fetch', req)
    }}
  // Give app pages time to finish or reach their deadline before resending a
  // lost kernel hop. Platform doors keep the shorter retry interval.
  let app = hostOf(req, env) != apex(env) || homed(path) ||
    path.startsWith('/home/')
  let retry = app ? APP_HOP_WAIT : undefined
  let connections = manage && (
    'view' in manage && manage.view == 'connections' ||
    'legacy' in manage && manage.legacy == 'connections'
  )
  let grace = connections
    ? CONNECTIONS_GRACE
    : releaseFile.test(path)
    ? RELEASE_GRACE
    : null
  let forwarded = req
  if (appLoad || appFile || publicData || req.headers.has(SITE_CHECKED)) {
    let headers = new Headers(req.headers)
    headers.delete(SITE_CHECKED)
    if (appLoad || appFile || publicData) headers.set(SITE_CHECKED, '1')
    forwarded = new Request(req, { headers })
  }
  let kernelAt = Date.now()
  let kernel = (request: Request) => {
    waiting('kernel_wait')
    kernelAt = Date.now()
    return grace != null
      ? hedged(
        env.KERNEL,
        new Request(request, {
          signal: AbortSignal.any([request.signal, signal]),
        }),
        grace,
        env.CLOCK,
      )
      : resending(env.KERNEL, request, env.CLOCK, retry)
  }
  let query = false, res = fallback
  if (!res && env.QUERY && queryRequest(forwarded, env)) {
    let door = env.QUERY
    let read = async (request: Request) => {
      try {
        let answer = await door.fetch(request, { signal: request.signal })
        return answer.status == 204 && answer.headers.get(QUERY_PASS) == '1'
          ? null
          : answer
      } catch (error) {
        if (req.signal.aborted) throw error
        if (!request.signal.aborted) {
          report(error, env, ctx, 'front query', req)
        }
        return null
      }
    }
    waiting('query_wait')
    if (readable(forwarded)) {
      let answer = await readWithFallback(
        (signal) => read(new Request(forwarded, { signal })),
        (signal) => kernel(new Request(forwarded, { signal })),
        QUERY_GRACE,
        AbortSignal.any([forwarded.signal, signal]),
        (work) => ctx.waitUntil(work),
        env.CLOCK,
      )
      query = answer.primary
      res = answer.response
    } else {
      res = (await read(forwarded)) ?? undefined
      query = !!res
    }
  }
  res ??= await kernel(forwarded)
  if (!fallback && !query && res.status >= 500) {
    res = await recoverModule(forwarded, res, env, ctx, signal)
  }
  if (!fallback && !query && res.headers.has('server-timing')) {
    let started = res.headers.get('server-timing')
        ?.includes('dashboard_version;')
      ? `;desc="${new Date(kernelAt).toISOString()}"`
      : ''
    said.push(`kernel_binding;dur=${Date.now() - kernelAt}${started}`)
  }
  routed(req, res, env, ctx, query ? 'query' : 'kernel')
  if (socket) {
    console.log({
      message: 'Browser socket reconnect answered',
      socket,
      status: res.status,
      ms: Date.now() - at,
    })
  }
  if (path == VERSION) {
    let out = new Response(res.body, res)
    out.headers.set(FRONT_VERSION, env.CF_VERSION_METADATA?.id ?? '')
    out.headers.set('cache-control', 'no-store')
    return out
  }
  // A page the kernel serves that Site refused is one Worker deployed ahead of
  // the other: the visitor has the page all the same, and the skew is a bug.
  if (refused && res.status < 400) {
    report(
      new Error(`Site answered ${refused} for an apex page the kernel serves`),
      env,
      ctx,
      'front listing',
      req,
    )
  }
  if (res.status == 101) return res
  let mount = res.headers.get(UNKEPT_AT)
  // An app whose pages are never kept pays the hop to Site once in a while,
  // not on every view.
  if (mount) {
    let key = scope(host, null, mount)
    remember(env.SITE, key)
    let site = withSite(env, host)
    if (site != env.SITE) remember(site, key)
  }
  // Every answer says the time it spent here, beside the gateway's: a page's
  // open timing counts the rest of its wait as the visitor's network.
  let out = new Response(browseBody(req, path, res, env, ctx), res)
  out.headers.delete(UNKEPT_AT)
  let view = out.headers.get(FRONT_VIEW)
  out.headers.delete(FRONT_VIEW)
  if (fallback && view && env.VIEWS && isView(out)) {
    try {
      env.VIEWS.writeDataPoint(
        pointOf(req as Visited, out, JSON.parse(view) as Seen),
      )
    } catch (error) {
      report(error, env, ctx, 'front view', req)
    }
  }
  let timing = [
    out.headers.get('server-timing'),
    ...said,
    `front;dur=${Date.now() - at}`,
    htmlRay(req, out),
  ]
  out.headers.set('server-timing', timing.filter(Boolean).join(', '))
  if (
    out.status == 200 &&
    out.headers.get('content-type')?.startsWith('text/html') &&
    out.headers.get('server-timing')?.includes('dashboard_version;') &&
    out.headers.get('cache-control')?.includes('no-transform')
  ) return gzipped(req, out)
  return out
}

export let serve = (
  req: Request,
  env: FrontEnv,
  ctx: Lent,
): Promise<Response> => {
  let waiting = 'front fetch'
  let onSpace = hostOf(req, env) != apex(env)
  let preview = onSpace && previewRead(req)
  let ms = preview ? previewWait.front : 55_000
  // Every hop to the kernel says how long this request still waits, so a
  // stall is filed there, where its waits are known, before this gives up.
  let now = env.CLOCK?.now ?? Date.now
  let began = now()
  let end = began + ms
  let timed = {
    ...env,
    KERNEL: budgeted(env.KERNEL, end, env.CLOCK),
    ...env.QUERY ? { QUERY: budgeted(env.QUERY, end, env.CLOCK) } : {},
  }
  return answerBy(
    (signal) =>
      serving(req, timed, ctx, (name) => waiting = name, signal, preview),
    ms,
    (ms) => {
      report(
        Error(
          preview
            ? 'The preview gateway missed its response deadline'
            : 'The request reached its response deadline',
        ),
        env,
        ctx,
        'front fetch',
        req,
        {
          waiting,
          elapsed_ms: String(ms),
        },
        preview ? 'preview gateway response deadline' : undefined,
      )
      return preview ? previewWaiting(req) : timedOut(req)
    },
    env.CLOCK,
  ).then((answer) => {
    slowRedirect(req, answer, now() - began, env, ctx)
    // Site can answer a mark without the kernel's gateway, which says the
    // same (@yaks/platform/routes `apexMark`).
    answer = apexMark(req, hostOf(req, env), answer, env)
    return onSpace ? visitorLocation(req, answer) : answer
  })
}
