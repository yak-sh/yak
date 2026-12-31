// App-worker invocation shared by page routes and declared app commands.
import { mint } from '@yaks/graph'
import type { AppRunner } from '@yaks/host/app-runner'
import { type Clock, system } from '@yaks/fp'
import { looped, LOOPED_WAIT } from '@yaks/durable-object/resets'
import { refuse, rejected } from '@yaks/tools/arguments'
import { Busy } from '@yaks/tools/errors'
import { before, resending, retrying, TIME_LEFT } from '@yaks/workerd/fetch'
import { background, caught, defect, reported } from '@yaks/workerd/defects'
import { elapsed } from '@yaks/workerd/hops'
import { APP_ROLES, PASSES } from '@yaks/platform/names'
import { granting, owning } from './app-worker-grant.ts'
import { DISPATCH_TRACE, SELF, WARMING } from './app-worker-shim.ts'
import {
  AppWorkerTimeout,
  dispatchRetryWindow,
  type DispatchTiming,
  stalledBy,
  workerLimits,
  workerWaits,
} from '@yaks/store/app-worker'
import { ARRIVED_HEADER } from '@yaks/platform/names'
import { heard, packed } from '@yaks/visits/arrival'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Calling } from '@yaks/store/door'
import { appUrl, type Host, spaceHost } from '@yaks/platform/host'
import { storeName } from '@yaks/platform/names'
import { ADDRESS, aim, GRANT, MOUNT } from '@yaks/platform/routes'
import { running } from '@yaks/directory/running'
import { COOKIE } from '@yaks/platform/cookie'
import { ours } from '@yaks/identity/authorization'
import { atApp } from '@yaks/visits/visits'

/** Capabilities the serving host lends to the app-worker call. */
export type AppWorkers = {
  runner?: AppRunner<Calling>
  host: Host
  secret?: string
  clock?: Clock
  browsers?: (who: Who) => Promise<Who>
  name: (space: Space, app: App) => string
  absent: (error: unknown) => boolean
}

// The app the request is for, so the shim can spell its own doors, and who
// is looking, so the app's code can greet them, and how their browser first
// came to the app (@yaks/visits/arrival), so what they do can keep it. A
// client cannot send these either.
let VOUCH = [
  'x-yak-app',
  'x-yak-app-eid',
  'x-yak-person',
  'x-yak-browsers',
  'x-yak-role',
  APP_ROLES,
  PASSES,
  'x-yak-via',
  'x-via',
  'x-yak-mount',
  ARRIVED_HEADER,
]
let COMMAND_CALL = 'x-yak-command-call'
let COMMAND_AT = 'x-yak-command-at'
let COMMAND_SOURCE = 'x-yak-command-source'
VOUCH.push(COMMAND_CALL, COMMAND_AT, COMMAND_SOURCE)

// The visitor's credentials taken out: the session cookie, leaving every
// other cookie alone, and an `Authorization` that could be ours (asking.ts
// `ours`), which the kernel reads only at an `/api/` door and could be a grant
// to anything the person holds. The app is owed this visit, not the person's
// platform-wide credential; a sender's own `Basic` or bearer reaches it as sent.
let uncredited = (headers: Headers) => {
  if (ours(headers.get('authorization'))) headers.delete('authorization')
  let sent = headers.get('cookie')
  if (!sent) return
  let kept = sent.split(';').map((c) => c.trim())
    .filter((c) => c.split('=')[0] != COOKIE)
  if (kept.length) headers.set('cookie', kept.join('; '))
  else headers.delete('cookie')
}

/** Tell an app's worker, in its request's headers, which app it is, where that
 * is mounted and who is asking, and for a command the call it answers. */
export let introduce = (
  headers: Headers,
  app: Pick<App, 'slug' | 'eid'>,
  who: Who,
  mount?: string | null,
  { call, at, source }: { call?: string; at?: string; source?: string } = {},
): void => {
  headers.set('x-yak-app', app.slug)
  headers.set('x-yak-app-eid', app.eid)
  if (mount) headers.set(MOUNT, mount)
  if (who.person) {
    headers.set('x-yak-person', who.person)
    headers.set('x-yak-browsers', (who.browsers ?? []).join(','))
  }
  // A pass is not a grant: a worker that serves the app's readers must not
  // take its holder for one, so it hears the pass and no role.
  let passes = who.passes?.length ? who.passes : who.holds
  if (passes?.length) headers.set(PASSES, passes.join(','))
  if (who.role && !who.passes?.length) headers.set('x-yak-role', who.role)
  if (who.roles) headers.set(APP_ROLES, who.roles.join(','))
  if (who.via) headers.set('x-yak-via', who.via)
  if (call) headers.set(COMMAND_CALL, call)
  if (at) headers.set(COMMAND_AT, at)
  if (source) headers.set(COMMAND_SOURCE, source)
}

// The request an app's worker is handed: the visitor's own, minus what only
// the kernel may say and minus the visitor's credentials, plus who is looking
// (caller.ts `vouched`, said the same way everything else the kernel serves
// says it) and the two grants — the visitor the worker answers, and the app
// itself.
let handed = async (
  req: Request,
  app: App,
  store: string,
  who: Who,
  secret: string,
  call?: string,
  at?: string,
  source?: string,
) => {
  let headers = new Headers(req.headers)
  let mount = app.mount ?? headers.get(MOUNT)
  let url = new URL(req.url)
  let address = headers.get(ADDRESS)
  if (address) {
    let publicUrl = new URL(address)
    // Routing inserted the app's first segment on an app domain. Keep any
    // subsequent file or sandbox rewrite when putting its public mount back.
    publicUrl.pathname = headers.has(MOUNT)
      ? headers.get(MOUNT)! + url.pathname.split('/').slice(2).join('/')
      : url.pathname
    publicUrl.search = url.search
    url = publicUrl
  }
  // A space's home app is mounted at the root, including requests that
  // arrived through its prefixed alias.
  if (!mount && app.home) {
    mount = '/'
    let prefix = '/' + app.slug
    if (url.pathname.startsWith(prefix + '/')) {
      url.pathname = url.pathname.slice(prefix.length)
    }
  }
  for (let h of [...VOUCH, GRANT, SELF, ADDRESS, WARMING, DISPATCH_TRACE]) {
    headers.delete(h)
  }
  uncredited(headers)
  introduce(headers, app, who, mount, { call, at, source })
  let came = heard(headers.get('cookie'), app.eid)
  let arrived = came ? packed(came) : undefined
  if (arrived) headers.set(ARRIVED_HEADER, arrived)
  let grant = await granting(secret, store, who, app.policy)
  headers.set(GRANT, grant)
  headers.set(
    SELF,
    app.shows ? grant : await owning(secret, store, app, { ...who, arrived }),
  )
  // A worker's redirect is the visitor's to follow. Followed here, a request
  // the platform made itself (Site's fill) would keep the page it leads to, or
  // its 404, at the address that moved.
  let forwarded: RequestInit = new Request(req, { headers, redirect: 'manual' })
  return new Request(url, forwarded)
}

export let workerError = async (
  res: Response,
): Promise<string | { message?: unknown } | undefined> => {
  if (!/json/.test(res.headers.get('content-type') ?? '')) return undefined
  let said = await res.clone().json().catch(() => null) as
    | { error?: string | { message?: unknown } }
    | null
  return said?.error
}

let toldBy = async (res: Response) => {
  let error = await workerError(res)
  // A bare "Not found" still needs the missing-route instructions.
  if (typeof error == 'string') {
    return res.status == 404 && error == 'Not found' ? '' : error
  }
  return typeof error?.message == 'string' ? error.message : ''
}

// A cookie an app's code may set: one for its own hostname and no wider. A
// `Domain` attribute is always wider — `Domain=ada.yaks.app` reaches every
// name under it, and `Domain=yaks.app` the apex and every space — so a cookie
// that names one is dropped, and so is one named for the platform's session,
// which on the app's own host would stand in front of the visitor's (T-37876).
// Unchecked, an app could sign every visitor of the zone in as the attacker.
let wide = (set: string) => {
  let [pair, ...attrs] = set.split(';')
  return pair.split('=')[0].trim() == COOKIE ||
    attrs.some((a) => /^domain\s*(=|$)/i.test(a.trim()))
}

// The app's answer with those cookies taken off, and untouched otherwise. A
// socket's answer keeps its socket (workerd's `webSocket`, which the rebuilt
// response has to be handed again).
let hostOnly = (res: Response): Response => {
  let sets = res.headers.getSetCookie()
  if (!sets.some(wide)) return res
  let headers = new Headers(res.headers)
  headers.delete('set-cookie')
  for (let s of sets.filter((s) => !wide(s))) headers.append('set-cookie', s)
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
    webSocket: (res as { webSocket?: unknown }).webSocket,
  } as ResponseInit)
}

/** Who an app's worker calls out as (@yaks/egress `Caller`): the app from the
 * directory's row, and the visitor and their role on it from the kernel's own
 * vouch, which a stranger's visit holds none of (@yaks/visits/visits
 * `atApp`). An app serving a declared service command calls out as itself, at
 * `editor` as `owning` acts, so its own connections answer whoever called;
 * the customer still rides along as the person, so a connection of their own
 * stays theirs alone. A service authority on `who` is the kernel's, verified
 * before the worker runs (@yaks/selling/service-call `callService`, apps.ts). */
let outboundCaller = (
  app: Pick<App, 'eid'>,
  who: Pick<Who, 'person' | 'role' | 'visit' | 'service'>,
  reads = false,
): Calling => ({
  app: app.eid,
  level: who.service ? 'editor' : atApp(who).role,
  person: who.person,
  ...reads ? { reads } : {},
})

/** A script in the apps' namespace, run for `app` and its visitor `who`: the
 * namespace's outbound Worker (outbound.ts) is handed `outboundCaller` as the
 * caller of every fetch the script makes, and the call is held to `cpuMs`,
 * an ordinary request's by default. Throws for a script that is not there
 * (`nowhere`). `reads` holds its calls out to reading. */
export let script = (
  runner: AppRunner<Calling>,
  name: string,
  app: Pick<App, 'eid'>,
  who: Pick<Who, 'person' | 'role' | 'visit' | 'service'>,
  cpuMs = workerLimits.request,
  until?: number,
  reads = false,
): ReturnType<AppRunner<Calling>['script']> => {
  let ran = running()
  return runner.script(name, {
    caller: {
      ...outboundCaller(app, who, reads),
      ...until == null ? {} : { until },
      ...ran ? { ran } : {},
    },
    cpuMs,
    subRequests: workerLimits.subRequests,
  })
}

/** Start the script serving `app`'s release: the wrapper answers, so none of
 * the app's code is asked anything ({@link WARMING}). */
export let start = (
  env: AppWorkers,
  space: Space,
  app: App,
  signal?: AbortSignal,
): Promise<Response> | undefined =>
  env.runner && script(env.runner, env.name(space, app), app, {
    person: null,
    role: null,
  }).fetch(
    new Request(`https://${spaceHost(env.host, space.slug)}/${app.slug}/`, {
      method: 'HEAD',
      headers: { [WARMING]: '1' },
      signal,
    }),
  )

/** How long a release waits for the script it uploaded to answer. */
export let ANSWERS: number = 10_000

/** Wait for a script just uploaded to answer a start, before its release goes
 * live. Cloudflare confirms an upload seconds before its namespace runs the
 * script, and refuses each dispatch between in its own words (`opaque`): two
 * releases met visitors so, and a write gets only one send (bug e1871a99).
 * A script that has not answered within {@link ANSWERS} goes live anyway, with
 * a warning, since what keeps it may pass. */
export let answering = async (
  env: AppWorkers,
  space: Space,
  app: App,
): Promise<void> => {
  let { clock: time = system } = env
  if (!env.runner) return
  let until = time.now() + ANSWERS
  let warned = (e: unknown) =>
    defect(e, {
      request: 'release start',
      space: space.slug,
      app: app.slug,
    }, { level: 'warning' })
  try {
    let res = await before(
      new Request(`https://${spaceHost(env.host, space.slug)}/${app.slug}/`),
      ANSWERS,
      new Error('A release’s worker did not answer its start in time'),
      (req) =>
        retrying(
          () => start(env, space, app, req.signal)!,
          req,
          time,
          until,
          warned,
        ),
      time,
    )
    await res.body?.cancel()
  } catch (e) {
    if (!env.absent(e)) warned(e)
  }
}

// The seam (T-33234). `worker.fetch` below is the one line in the whole
// kernel where the code running is the app's and not ours, so it is the one
// place a throw may be filed as the app's break. Everything on either side of
// it — routing, the directory, a store object, the bucket, the dispatch
// binding itself — is the platform's own code, and what falls over there is
// the platform's however loudly the URL names an app.
//
// It used to be left to throw, and index.ts's catch-all filed it by route:
// whatever app the URL named wore every failure that escaped, so evicting a
// Store object on a platform deploy wrote "your app broke" into a customer's
// store, on their version, against their metered writes, to every member of
// their space. The catch-all cannot tell whose code it was; here we know.
//
// Null is "there is no script": no dispatch namespace (local dev), or an app
// that never deployed a worker. A throw is the app's code falling over, and
// what that means is the callers' — it ends the request for the app that owns
// the path (`ran`) and is skipped for the home app's router (`ahead`).
/** What a worker's grant names: its app's store, or for a draft's preview
 * (preview.ts), the exact link and branch (or released view). A preview
 * grant is not accepted at the live app's address. */
export let grantee = (space: Space, app: App): string =>
  app.shows && app.mount
    ? `${storeName(space, app)}@${app.branch ?? 'release'}:${app.mount}`
    : app.branch == null
    ? storeName(space, app)
    : `${storeName(space, app)}@${app.branch}`

export let called = <T>(
  env: AppWorkers,
  space: Space,
  app: App,
  req: Request,
  who: Who,
  wait: keyof typeof workerWaits,
  read: (res: Response) => Promise<T>,
  opts: {
    call?: string
    at?: string
    source?: string
    cpuMs?: number
    browsers?: string[]
    shared?: boolean
    preview?: boolean
    // When the caller must answer by (epoch ms). The worker's wait ends by
    // then, so a caller with its own deadline still hears the worker's
    // timeout, filed on the app, instead of missing its own.
    deadline?: number
    // Awaited last before the send, for a caller whose send must leave in an
    // event of its own (@yaks/durable-object `Durable.turn`).
    turn?: () => Promise<void>
  } = {},
): Promise<T | null> => {
  let { runner, secret } = env
  if (!runner || !secret) return Promise.resolve(null)
  // A release that built no worker has none to ask for. Asking anyway was a
  // lookup of a script nobody uploaded: about 110 ms the first time a name is
  // asked in a place, which is a release's first view (T-124006).
  if (app.worker === '') return Promise.resolve(null)
  let time = env.clock ?? system
  let started = time.now()
  let ms = Math.max(
    0,
    Math.min(workerWaits[wait], (opts.deadline ?? Infinity) - started),
  )
  let age = () => time.now() - started
  let timeout = new AppWorkerTimeout(ms)
  let id = mint()
  let caller: DispatchTiming['caller'] = wait != 'page'
    ? wait
    : opts.preview
    ? 'preview'
    : opts.shared
    ? 'site'
    : 'gateway'
  let stage: DispatchTiming['stage'] = 'identity'
  let attempts: DispatchTiming['attempts'] = []
  // A refused read may be sent again until 15 s past the page's own wait, and
  // `hold` keeps the wait open to match. A read the runtime never refuses keeps
  // its cap, and the caller's deadline still ends everything.
  let reach = Math.min(
    started + ms + dispatchRetryWindow,
    opts.deadline ?? Infinity,
  )
  return before(req, ms, timeout, async (req, hold) => {
    if (env.browsers && who.person && who.person !== app.eid) {
      who = opts.browsers
        ? { ...who, browsers: opts.browsers }
        : await env.browsers(who)
    }
    stage = 'grants'
    let { signal } = req
    let out = await handed(
      req,
      app,
      grantee(space, app),
      who,
      secret,
      opts.call,
      opts.at,
      opts.source,
    )
    signal.throwIfAborted()
    let res
    try {
      let name = env.name(space, app)
      stage = 'dispatch'
      let send = async (out: Request) => {
        await opts.turn?.()
        out.signal.throwIfAborted()
        let attempt: DispatchTiming['attempts'][number] = { sent: age() }
        attempts.push(attempt)
        out.headers.set(DISPATCH_TRACE, `${id}:${attempts.length}`)
        // The app's own calls back into the kernel end before this wait does
        // (the shim's `sent`), so a stall behind them is filed where it is.
        out.headers.set(TIME_LEFT, String(Math.max(0, ms - age())))
        // A plain `fetch` of the app's own address skips the shim's doors,
        // so the caller carries the same deadline (outbound.ts `fromApp`).
        let response = await script(
          runner,
          name,
          app,
          who,
          opts.cpuMs,
          started + ms,
          // A draft's rows can be written by whoever holds its link, so the
          // recorded calls they lead to place no order with a live key.
          !!app.shows && !!opts.call,
        ).fetch(out, { signal: out.signal })
        attempt.headers = age()
        return response
      }
      // The runtime can refuse a dispatch inside itself, naming only a
      // reference (`opaque`): an app icon failed so after five seconds, and
      // the same read answered in 100 ms when the browser asked again (bug
      // 4d11ab2c). A resend at once can meet the same refusal (bug e1871a99),
      // so a read is sent again until one answers (`retrying`). The caller's
      // deadline ends the resends, and the last refusal answers: a timeout
      // would blame the app. That one is filed as the platform's failure
      // (`workerBreak`). One a resend followed is filed the same, at error
      // level: the platform failed whether or not a resend answered (M-37965).
      // A write keeps its one send.
      let worker = {
        fetch: (out: Request) =>
          retrying(send, out, time, reach, (e) =>
            defect(e, {
              request: `worker ${req.method} ${new URL(req.url).pathname}`,
              space: space.slug,
              app: app.slug,
            }), hold),
      }
      // A shared cache fill can lose a dispatch while the gateway serves the
      // same page. Resend an unanswered read within the page's original
      // deadline.
      res = await elapsed(
        'dispatch_wait',
        () =>
          opts.shared ? resending(worker, out, env.clock) : worker.fetch(out),
      )
    } catch (e) {
      if (env.absent(e)) return null
      throw e
    }
    // The app's wrapper said a call it made into the platform is why it
    // had not answered: the platform's stall, never the app's break.
    let stall = stalledBy(res)
    if (stall) {
      void res.body?.cancel().catch(() => {})
      throw stall
    }
    if (signal.aborted) {
      void res.body?.cancel().catch(() => {})
      signal.throwIfAborted()
    }
    stage = 'response'
    return read(hostOnly(res))
  }, time).catch((error) => {
    if (error === timeout) {
      timeout.dispatch = {
        id,
        caller,
        stage,
        started,
        elapsed: age(),
        attempts: attempts.map((attempt) => ({ ...attempt })),
      }
    }
    throw error
  })
}

// The deadline has already stopped the app request. Tracker intake and
// notifications run after the response, with later catches deduped now.
export let timeoutReport = (
  error: AppWorkerTimeout,
  report: () => Promise<void>,
): void => {
  reported(error)
  background(
    report().catch((why) =>
      caught(why, { request: 'report an app worker timeout' })
    ),
  )
}

let buffered = async (res: Response) =>
  res.body ? new Response(await res.arrayBuffer(), res) : res

/** Run one declared command in the app's own worker, with the same scoped
 * grants an ordinary visit receives. The caller chooses the actor; a wake
 * runs as the app, while an MCP call runs as its person. A caller asked at
 * the app's own domain names that `root`, and the command runs at it as a
 * visit there would (@yaks/platform/routes `aim`), so what the worker links
 * (a checkout's return, a receipt) is on the address its person uses. */
export let commandWorker = async (
  env: AppWorkers,
  space: Space,
  app: App,
  who: Who,
  path: string,
  args: Record<string, unknown>,
  opts: {
    call?: string
    at?: string
    source?: string
    root?: string
    turn?: () => Promise<void>
    report?: (req: Request, error: Error) => Promise<void>
  } = {},
): Promise<Response> => {
  let root = new URL(opts.root ?? appUrl(space, app, env.host))
  if (!opts.root && app.shows && app.mount) root = new URL(app.mount, root)
  let asked = new URL(path.slice(1), root)
  // A root at the hostname's top is the app's own; below it, its path
  // already names the app.
  let req = aim(
    new Request(asked, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(args),
    }),
    asked.host,
    { space, app: root.pathname == '/' ? app : null },
    env.host,
  )
  let res
  try {
    res = await called(
      env,
      space,
      app,
      req,
      who,
      who.service ? 'service' : 'command',
      buffered,
      { ...opts, cpuMs: workerLimits.command },
    )
  } catch (e) {
    let error = e instanceof Error ? e : new Error(String(e))
    // The runtime refused the call as too deep: it took the depth of a
    // request in flight beside it (`looped`), and nothing reached the app.
    // A run of the store's own puts it down and is run again later, at the
    // store's own depth.
    if (looped(error)) throw new Busy(error.message, LOOPED_WAIT)
    if (error instanceof AppWorkerTimeout) {
      if (opts.report) timeoutReport(error, () => opts.report!(req, error))
    } else await opts.report?.(req, error)
    throw error
  }
  let at = `${space.slug}/${app.slug}`
  // A release that built no worker is the app's to fix, not ours: the
  // command is declared to run in code nobody wrote yet.
  if (!res && app.worker === '') {
    throw refuse(
      'missing',
      `${at} has no worker, so its command at POST ${path} has nothing to ` +
        `run in. Add worker.js beside index.html, answering POST ${path}, ` +
        `and deploy again.`,
    )
  }
  if (!res) {
    let error = new Error('app worker is unavailable')
    await opts.report?.(req, error)
    throw error
  }
  if (!res.ok) {
    // Pass a JSON refusal through as the worker's own words. An unadorned
    // 404 still points the command author to the missing route.
    let told = res.status >= 500 ? '' : await toldBy(res)
    let body = told ? '' : await res.text()
    let error = rejected(
      res.status,
      told ||
        (res.status == 404
          ? `${at}'s worker has no route at POST ${path}: it answered 404` +
            `${body ? ` ${body}` : ''}. Answer POST ${path} in the worker, ` +
            `or point the command's worker at a path it serves, and deploy again.`
          : `app worker answered ${res.status}: ${body}`),
    )
    if (res.status >= 500) await opts.report?.(req, error)
    throw error
  }
  return res
}
