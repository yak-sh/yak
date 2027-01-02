// Reporting hands scrubbed bundles to a generic sink. Neither capture nor a
// failed sink can change the caller's result; fallback never calls the reporter.

import { parseUrl } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { status, unheard } from '@yaks/graph/errors'
import { minted } from '@yaks/graph/identity'
import { CallError } from '@yaks/tools/errors'
import type { Context, Sink } from '@yaks/host/report'
import { comp, type Crumb, str } from './model.ts'
import { faultOf, rerunOf } from './fault.ts'
import { iosFetchLost } from './transport.ts'
export { bugEid, faultOf, normalize } from './fault.ts'
export type { Crumb } from './model.ts'
export type { Context, Sink }

let PAGE_ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
let PAGE_REQUEST = new RegExp(`^${PAGE_ID}$`)
let PAGE_RETRY = new RegExp(`^${PAGE_ID}:[1-9]\\d{0,2}:\\d{1,5}$`)

/** Browser request correlation, with only the shapes the page emits. */
export let pageAttempt = (
  id?: string | null,
  retry?: string | null,
): { page_request: string; page_retry?: string } | undefined =>
  id && PAGE_REQUEST.test(id)
    ? {
      page_request: id,
      ...retry && PAGE_RETRY.test(retry) ? { page_retry: retry } : {},
    }
    : undefined

// The header an agent's call names its session in (@yaks/api `VIA`): the
// fleet's own sessions send it, so a failure one of them caused says so.
let VIA = 'x-via'

/** Runtime provenance uses the same request association on every reporting path.
 * Non-HTTP entries name their operation without inventing an HTTP request.
 * A request naming its session in `x-via` is tagged `via`: one of our own
 * agents made it. */
export let origin = (
  script: string,
  version: string | undefined,
  entrypoint: string,
  request?: Request,
  eid: string = crypto.randomUUID(),
): Pick<Context, 'tags' | 'commit' | 'during' | 'request'> => {
  let via = request?.headers.get(VIA)
  return {
    tags: {
      script,
      version: version ?? 'unknown',
      entrypoint,
      ...via ? { via } : {},
    },
    commit: version,
    during: { request: eid },
    request: {
      entity: { eid },
      request: {
        route: entrypoint,
        ...request ? { method: request.method, url: request.url } : {},
      },
    },
  }
}

/** A caller that hung up, in the words of the Workers runtime.
 *
 * ```ts
 * import { ok } from '@yaks/testing'
 * import { disconnected } from '@yaks/tracker/report'
 * ok(disconnected(new TypeError(
 *   "Can't read from request stream because client disconnected.",
 * )))
 * ok(disconnected(new DOMException('The client has disconnected', 'AbortError')))
 * ok(!disconnected(new DOMException('The operation was aborted', 'AbortError')))
 * ok(!disconnected(new TypeError('x is undefined')))
 * ```
 */
export let disconnected = (error: unknown): boolean =>
  error instanceof Error && (
    error.name == 'AbortError' &&
      error.message == 'The client has disconnected' ||
    error instanceof TypeError &&
      error.message ==
        "Can't read from request stream because client disconnected."
  )

/** Refusals are control flow, not tracked mistakes, and neither is a caller
 * that hung up. A service that did not answer for now (@yaks/graph
 * `unheard`, status 503) is answered 503, so its caller asks again. It is
 * refused here, yet {@link caught} reports it as a warning: a count the digest
 * keeps, and never a bug: an outage is told by the call (./outside.ts). A CallError is
 * known by its mark, not its name, so a subclass that names itself
 * (@yaks/connections' `AccountError`) is one too. Hosts can exclude their own
 * accepted/deferred operation before calling caught. */
export let refused = (error: unknown): boolean => {
  let e = error && typeof error == 'object' ? error : {}
  let code = 'status' in e ? e.status : undefined
  return error instanceof CallError || status(error) < 500 || unheard(error) ||
    (typeof code == 'number' && code >= 400 && code < 500) ||
    disconnected(error)
}

/** Whether a failure's attempts were counted as they failed (@yaks/outside
 * `CallFailed`), so reporting it would count them again: that error, or a
 * service's silence ({@link unheard}) it caused. */
export let counted = (error: unknown): boolean =>
  error instanceof Error && (
    'counted' in error && error.counted === true ||
    unheard(error) && counted(error.cause)
  )

// The credentials an address carries, each with what stands in its place: a
// page token or a link's code in a `~` segment, a sealed ticket after
// `_preview/` (@yaks/platform/routes `paged`), the user and password before
// a host, and a query parameter named for a secret.
let CARRIED: [RegExp, string][] = [
  [/\/(~|_preview\/)[^/\s?#'"`<>()]+/g, '/$1token'],
  [/(\w+:\/\/)[^/\s@:'"`<>()]+:[^/\s@'"`<>()]*@/g, '$1redacted@'],
  [
    /([?&;](?:[\w.-]*[_.-])?(?:token|key|apikey|secret|sig|signature|pass|password|auth|credential|ticket|code)=)[^&#\s'"`<>()]*/gi,
    '$1redacted',
  ],
]

/** `text` with every credential an address in it carries out of sight. A
 * failure quotes the addresses it asked, and the credential in one opens
 * what it guards to whoever reads the bug.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { redacted } from '@yaks/tracker/report'
 *
 * equal(
 *   redacted('/emberwild/~eyJhIjoxfQ.c2ln/trail: signal timed out'),
 *   '/emberwild/~token/trail: signal timed out',
 * )
 * equal(redacted('at https://ada.yaks.app/~abc.def/api/query'), 'at https://ada.yaks.app/~token/api/query')
 * equal(redacted('/cookbook/_preview/t.mac/about'), '/cookbook/_preview/token/about')
 * equal(redacted('GET https://bo:pw@host/x?page=2&access_token=s3'), 'GET https://redacted@host/x?page=2&access_token=redacted')
 * equal(redacted('/b.js?X-Amz-Signature=f0&transform.bytecode=1'), '/b.js?X-Amz-Signature=redacted&transform.bytecode=1')
 * equal(redacted('2 ~ 3, /home/ and /cookbook/_preview'), '2 ~ 3, /home/ and /cookbook/_preview')
 * ```
 */
export let redacted = (text: string): string =>
  CARRIED.reduce((out, [carried, shown]) => out.replace(carried, shown), text)

let unseen = (value: unknown): unknown =>
  typeof value == 'string'
    ? redacted(value)
    : Array.isArray(value)
    ? value.map(unseen)
    : value && typeof value == 'object'
    ? Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, unseen(v)]),
    )
    : value

/** `row` with every credential an address carries ({@link redacted}) out of
 * each of its components: what capture keeps, and what a row captured
 * before it kept them is scrubbed to. Its eid and stamps stand.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { withheld } from '@yaks/tracker/report'
 *
 * equal(
 *   withheld({ entity: { eid: 'e' }, request: { url: 'https://a.test/x/~s.t/y' } }),
 *   { entity: { eid: 'e' }, request: { url: 'https://a.test/x/~token/y' } },
 * )
 * ```
 */
export let withheld = (row: Bundle): Bundle =>
  Object.fromEntries(
    Object.entries(row).map(([name, c]) =>
      name == 'entity' || name.startsWith('$') ? [name, c] : [name, unseen(c)]
    ),
  ) as Bundle

/** No request query, headers, body, cookies, or console arguments leave, and
 * no credential an address carries ({@link redacted}), in any component. */
export let scrub = (rows: Bundle[]): Bundle[] =>
  rows.map((row) => {
    let out = { ...row }
    if (out.request && typeof out.request == 'object') {
      let { method, url, route, status, ms, agent } = comp(out, 'request')
      out.request = {
        method,
        url: typeof url == 'string' ? url.split(/[?#]/)[0] : url,
        route,
        status,
        ms,
        agent,
      }
    }
    if (out.error && typeof out.error == 'object') {
      let tags = comp(out, 'error').tags
      if (tags && typeof tags == 'object' && !Array.isArray(tags)) {
        let safe = Object.fromEntries(
          Object.entries(tags)
            .filter(([key]) => key != 'arguments'),
        )
        out.error = { ...comp(out, 'error'), tags: safe }
      }
    }
    return withheld(out)
  })

let json = (value: object): string => {
  try {
    return (JSON.stringify(value) ?? String(value)).slice(0, 1000)
  } catch {
    return String(value)
  }
}

// The stack below this module's outermost door, where a value was reported.
// The cut is by function, never by file: a Worker bundles every module into
// one file, where import.meta.url names none of them. A door not on the stack
// leaves no frames. V8 and JavaScriptCore cut; their types do not declare it,
// and a runtime without it leaves no stack.
let cut: unknown = Reflect.get(Error, 'captureStackTrace')
let below = (): string => {
  if (typeof cut != 'function') return ''
  for (let door of [caught, report, capture, described]) {
    let at: { stack?: string } = {}
    cut.call(Error, at, door)
    let frames = (at.stack ?? '').split('\n').slice(1).join('\n')
    if (frames) return frames
  }
  return ''
}

// What an Error was wrapped around, down its `cause` chain and into each of
// an AggregateError's `errors`: each link's stack (which opens with its name
// and message), else the value itself, once however many links repeat it. A
// wrapper says what it was doing; the chain says why it failed.
let causes = (error: Error): string => {
  let out: string[] = []
  let seen = new Set<unknown>([error])
  let inner = (e: unknown): unknown[] =>
    e instanceof Error
      ? [e.cause, ...e instanceof AggregateError ? e.errors : []]
      : []
  for (let queue = inner(error); queue.length && out.length < 5;) {
    let c = queue.shift()
    if (c == null || seen.has(c)) continue
    seen.add(c)
    let text = c instanceof Error
      ? c.stack || `${c.name}: ${c.message}`
      : json1(c)
    if (!out.includes(text)) out.push(text)
    queue.unshift(...inner(c))
  }
  return out.join('\nCaused by: ')
}

// What an Error says about itself beyond its message: its own enumerable
// properties, such as the statement SQLite would not compile (@yaks/sqlite
// `prepared`). Its fault names its bug already, and `filed` the occurrence it
// is on file as (@yaks/workerd/defects `filed`).
let detail = (error: Error): string => {
  let own = Object.entries(error).filter(([k]) => k != 'fault' && k != 'filed')
  return own.length ? `Details: ${json(Object.fromEntries(own))}` : ''
}

let json1 = (v: unknown): string =>
  typeof v == 'object' && v ? json(v) : String(v)

/** What a thrown value says it is. An Error says so itself. Any other object
 * (a refusal's `{error, message}`, a plain `{code, …}`) says its own name and
 * message, or its JSON, never `[object Object]`; it carries no stack, so the
 * stack is where it was reported from. A string or number is its message.
 *
 * ```ts
 * import { equal, ok } from '@yaks/testing'
 * import { described } from '@yaks/tracker/report'
 *
 * equal(described({ error: 'Refused', message: 'no' })?.type, 'Refused')
 * equal(described({ id: 7 })?.value, '{"id":7}')
 * equal(described('broken'), undefined)
 * let wrapped = new Error('could not take', { cause: new Error('refused') })
 * ok(described(wrapped)?.cause?.startsWith('Error: refused'))
 * let locked = Array.from({ length: 2 }, () => new Error('database is locked'))
 * let many = new AggregateError([...locked, new Error('no such table')], '3 failed')
 * equal(described(many)?.cause?.split('\nCaused by: ').map((c) => c.split('\n')[0]), [
 *   'Error: database is locked',
 *   'Error: no such table',
 * ])
 * let failed = Object.assign(new Error('no such table: t'), { statement: 'select 1 from t' })
 * equal(described(failed)?.cause, 'Details: {"statement":"select 1 from t"}')
 * ```
 */
export let described = (
  error: unknown,
):
  | { type: string; value: string; stack?: string; cause?: string }
  | undefined => {
  if (error instanceof Error) {
    let cause = [causes(error), detail(error)].filter(Boolean).join('\n')
    return {
      type: error.name,
      value: error.message,
      ...error.stack ? { stack: error.stack } : {},
      ...cause ? { cause } : {},
    }
  }
  if (!error || typeof error != 'object') return undefined
  let own = error as Record<string, unknown>
  let named = [own.name, own.error, own.code]
    .find((v): v is string => typeof v == 'string' && v != '')
  let stack = below()
  return {
    type: named ?? error.constructor?.name ?? 'Object',
    value: typeof own.message == 'string' ? own.message : json(error),
    ...stack ? { stack: `${named ?? 'Object'}\n${stack}` } : {},
  }
}

// The fault a failure names for itself, wherever it is caught: one cause met
// by many callers is one bug.
let named = (error: unknown) => {
  let fault = error && typeof error == 'object'
    ? (error as { fault?: unknown }).fault
    : undefined
  return typeof fault == 'string' ? fault : undefined
}

// Whom it reached, as its tags name them (people.ts), kept where a query
// finds them: support reads what one person met (`metBy`).
let reachedOf = (tags: Context['tags']) => {
  let person = tags?.user_id, space = tags?.space
  let reached = {
    ...typeof person == 'string' && person ? { person } : {},
    ...typeof space == 'string' && space ? { space } : {},
  }
  return reached.person ? { reached } : {}
}

export let capture = (error: unknown, context: Context): Bundle[] => {
  let shown = described(error)
  let fault = context.fault ?? named(error) ??
    (error instanceof Error ? named(error.cause) : undefined)
  let row: Bundle = {
    entity: { eid: context.eid ?? crypto.randomUUID() },
    ...context.actor ? { $actor: context.actor } : {},
    error: {
      at: context.at ?? new Date().toISOString(),
      ...context.windowStart ? { window_start: context.windowStart } : {},
      // A service that did not answer for now is a warning: the digest
      // counts it, and it opens no bug (./group.ts).
      level: context.level ?? (unheard(error) ? 'warning' : 'error'),
      ...error instanceof Error
        ? {}
        : { message: shown ? `${shown.type}: ${shown.value}` : String(error) },
      ...fault ? { fault } : {},
      ...context.commit ? { commit: context.commit } : {},
      ...context.version != null ? { version: context.version } : {},
      ...context.environment ? { environment: context.environment } : {},
      ...context.tags ? { tags: context.tags } : {},
    },
    ...shown
      ? { exception: { ...shown, mechanism: context.mechanism ?? 'catch' } }
      : {},
    ...context.during ? { during: context.during } : {},
    ...context.breadcrumbs
      ? {
        breadcrumbs: { items: context.breadcrumbs.slice(-CRUMBS) },
      }
      : {},
    ...reachedOf(context.tags),
  }
  return scrub([row, ...context.request ? [context.request] : []])
}

export let report = async (error: unknown, context: Context): Promise<void> => {
  let rows: Bundle[] = []
  try {
    rows = capture(error, context)
    await context.sink(rows)
  } catch {
    try {
      await (context.fallback ?? consoleRows)(rows)
    } catch { /* no recursion */ }
  }
}
let consoleRows: Sink = (rows) => console.error(JSON.stringify(rows))
export let caught = (error: unknown, context: Context): Promise<void> => {
  try {
    // A refusal is control flow only where someone catches it: one that
    // escaped as an uncaught error or a rejection nobody held answered no one.
    let stray = context.mechanism == 'onerror' ||
      context.mechanism == 'onunhandledrejection'
    // A service that did not answer for now is reported too, as a warning.
    return !stray && (refused(error) && !unheard(error) ||
        !context.level && counted(error))
      ? Promise.resolve()
      : report(error, context)
  } catch {
    return Promise.resolve()
  }
}

/** One break a page reported to its door: the page reporter's own body
 * (./page), an entry the browser's Reporting API sent, or a native shell's,
 * which names itself by `type` and says what it runs in its `tags`. */
export type Break = {
  /** the page's release, when its reporter said which it loaded */
  version: number | null
  /** the platform deployment that drew the page, when it named one */
  deployment?: string
  /** `page /path`, or the Reporting API's type and the page's path */
  request: string
  message: string
  stack: string
  /** what the error was wrapped around, down its `cause` chain */
  cause?: string
  mechanism?: Mechanism
  breadcrumbs?: Crumb[]
  /** the file the reporter named apart from its page: for a resource that
   * failed to load, the one that was refused */
  file?: string
  /** the browser that sent it, its user agent ({@link received}) */
  agent?: string
  /** who opened the page, as its address names them (`utm_source`) */
  source?: string
  /** the HTTP status of the answer it is about, when it is about one */
  status?: number
  /** what its sender says of itself, which its door decides whether to keep:
   * a native shell's variant and the update it runs */
  tags?: Record<string, string>
  /** the occurrence the server filed where it failed, as its answer named it
   * (@yaks/api `FILED`): this break is that failure as the page met it, and
   * its trail joins that occurrence ({@link trail}) instead of filing anew */
  filed?: string
}
type Mechanism = NonNullable<Context['mechanism']>
let MECHANISMS = new Set<unknown>([
  'catch',
  'wrapper',
  'onerror',
  'onunhandledrejection',
  'console',
  'loading',
])

// What one report says broke, in whatever words its sender has: the page
// reporter's `message`, or the fields the Reporting API fills in for a CSP
// violation, a crash, a deprecation, a network error.
let saying = (b: Record<string, unknown>) =>
  String(
    b.message ??
      [b.type, b.effectiveDirective, b.blockedURL, b.statusCode, b.phase]
        .filter(Boolean).join(' '),
  ).slice(0, 4000)

let pathOf = (url: unknown) => {
  try {
    return new URL(String(url)).pathname
  } catch {
    return String(url ?? '')
  }
}

let sourceOf = (url: unknown) =>
  parseUrl(String(url))?.searchParams.get('utm_source')?.slice(0, 200) ||
  undefined

// The trail a page keeps (page.js `crumb`): what it asked, what the person
// pressed and what it showed them, latest last.
export let CRUMBS = 30

let crumbs = (sent: unknown): Crumb[] | undefined => {
  if (!Array.isArray(sent)) return undefined
  let kept = sent.slice(-CRUMBS).flatMap((c) =>
    c && typeof c == 'object' && typeof c.at == 'string' &&
      typeof c.category == 'string' && typeof c.message == 'string'
      ? [{
        at: c.at,
        category: c.category.slice(0, 100),
        message: c.message.slice(0, 2000),
      }]
      : []
  )
  return kept.length ? kept : undefined
}

let tagged = (sent: unknown): Record<string, string> | undefined => {
  if (!sent || typeof sent != 'object' || Array.isArray(sent)) return undefined
  let kept = Object.entries(sent).filter(([k, v]) =>
    typeof v == 'string' && v && k.length <= 40
  ).slice(0, 12).map(([k, v]) => [k, (v as string).slice(0, 500)])
  return kept.length ? Object.fromEntries(kept) : undefined
}

// The header a server sets on an answer whose failure it has already reported,
// where it caught it (@yaks/api `FILED`): the page reporter carries it as
// `filed`, and {@link broken} files that answer no second time.
export { FILED } from '@yaks/api/refuse'

// A fetch of the page's own origin that never had an answer, as the reporter's
// fetch wrapper says it (`<path>: <message>`) in the words of the browser that
// asked: Chrome, Safari, Firefox. That is the connection dropping or the person
// leaving, never a break, and the wrapper has let it go since T-124729. But the
// reporter is woven into each page as it loads, and a tab opened before then,
// or a copy the browser reopened from its cache, still runs the one that filed
// it: untagged, or as the app logged or dropped the same rejection, where the
// message is the browser's bare words and the wrapper's last crumb says which
// request had no answer, or as the page caught it, after the place it names.
// The judgment is kept here too, where every reporter's report arrives. An
// answer of any status is not this, and neither is a fetch of another origin,
// which leaves no crumb.
let NO_ANSWER =
  /^\/\S*: (?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/
let unanswered = (b: Record<string, unknown>) => {
  let message = String(b.message ?? '')
  if (b.mechanism == null || b.mechanism == 'wrapper') {
    return NO_ANSWER.test(message)
  }
  let place = (b.tags as Record<string, unknown> | undefined)?.place
  let own = b.mechanism == 'catch' && typeof place == 'string' &&
      message.startsWith(`${place}: `)
    ? message.slice(place.length + 2)
    : message.replace(/^unhandled rejection: /, '')
  let last = crumbs(b.breadcrumbs)?.findLast((c) => c.category == 'fetch')
  return !!last && NO_ANSWER.test(last.message) &&
    last.message.endsWith(`: ${own}`)
}

// A sync socket's reachability probe (@yaks/sync/socket `reaches`): an HTTP
// ask of the socket's own `/ws` door, which nothing else on a page fetches.
// The socket judges what it heard and reports an outage itself (`Dropped`),
// and the reporter has left the probe to it since T-4523. A tab opened before
// then, or a copy reopened from the cache, still files the probe's timeout or
// refusal as the wrapper's: `<path>/ws: signal timed out`, or `503 <path>/ws:
// …`. Bug db01eb42: an Android tab left open a day filed two.
let PROBE = /^(?:\d{3} )?\/\S*\/ws: /
let probed = (b: Record<string, unknown>) =>
  b.mechanism == 'wrapper' && PROBE.test(String(b.message ?? ''))

// What a door answers when the page's code is wrong about the door: no such
// route, a method or a body it does not take, a word the graph lacks.
let WRONG = new Set([
  'not_found',
  'NotFound',
  'method_not_allowed',
  'NotAllowed',
  'expected_websocket',
  'bad_request',
  'Unknown',
  'Unsupported',
  'Ambiguous',
])

/** Whether an answer is a no somebody meant, read off what it says: a 4xx its
 * server marked (@yaks/api `REFUSED`), or one whose JSON names a code or says
 * why. An empty body, a page, or a code that says the page asked wrongly is a
 * fault. A reporter from before the mark says nothing of it (`refused`
 * absent), and its 4xx is let go as it always was.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { meant } from '@yaks/tracker/report'
 *
 * let says = (status: number, answer: unknown, refused = false) =>
 *   meant({ status, answer: JSON.stringify(answer), refused })
 * equal(says(401, { error: 'Unauthorized', message: 'Sign in again.' }), true)
 * equal(says(403, { error: { code: 'not_a_writer' } }), true)
 * equal(says(404, { error: { code: 'not_found', message: 'no door' } }), false)
 * equal(says(400, { error: 'Refused', message: 'm', misfit: true }), false)
 * equal(meant({ status: 404, answer: '<h1>Lost</h1>', refused: false }), false)
 * equal(meant({ status: 404, answer: '', refused: true }), true)
 * equal(meant({ status: 404, answer: '' }), true)
 * let cut = '{"error":"Stale","message":"doc.body has mov'
 * equal(meant({ status: 409, answer: cut, refused: false }), true)
 * equal(says(500, { error: 'Refused' }, true), false)
 * ```
 */
export let meant = (
  { status, answer, refused }: {
    status?: unknown
    answer?: unknown
    refused?: unknown
  },
): boolean => {
  let code = Number(status)
  if (!(code >= 400 && code < 500)) return false
  if (typeof refused != 'boolean' || refused) return true
  try {
    let said = JSON.parse(String(answer ?? ''))
    let inner = said?.error && typeof said.error == 'object' ? said.error : said
    if (said?.misfit === true || inner?.misfit === true) return false
    let words = [inner?.code, inner?.error, inner?.name].filter((w) =>
      typeof w == 'string' && w
    )
    if (words.some((w) => WRONG.has(w))) return false
    return !!(words.length || inner?.message || inner?.say)
  } catch {
    // The reporter cuts a long answer short (a conflict carries the value it
    // met): its code still stands at the front. An empty answer or a page
    // names no refusal.
    let code = /^\{\s*"error":\s*(?:\{\s*"code":\s*)?"([^"]+)"/
      .exec(String(answer ?? ''))?.[1]
    return !!code && !WRONG.has(code) &&
      !/"misfit":\s*true/.test(String(answer))
  }
}

/**
 * The breaks a page's report door was sent, out of either body: the page
 * reporter's `{message, stack?, cause?, url?, page?, line?, status?, answer?,
 * mechanism?, version?, breadcrumbs?}`, or the Reporting API's array of `{type, url,
 * body}`. A native shell sends the reporter's, naming itself as `type` and
 * adding `tags` of its own. Junk answers with nothing: a malformed body is the sender's bug, not
 * a break in the page. An answer the reporter saw that was a no somebody
 * meant ({@link meant}) is the page working, not a break,
 * and so is a fetch of the page's own origin that had no answer, which an older
 * reporter, in a tab left open or a copy reopened from the cache, still sends.
 * An installed iOS shell can likewise report a caught fetch disconnect; the
 * door does not file it as a break.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { broken } from '@yaks/tracker/report'
 *
 * let [one] = broken(JSON.stringify({
 *   message: 'x is undefined',
 *   url: 'https://box.test/T-9',
 *   mechanism: 'onerror',
 * }))
 * equal([one.request, one.message, one.mechanism], [
 *   'page /T-9',
 *   'x is undefined',
 *   'onerror',
 * ])
 * let [missed] = broken(JSON.stringify({
 *   message: 'failed to load img https://box.test/a.webp',
 *   url: 'https://box.test/a.webp',
 *   page: 'https://box.test/T-9',
 * }))
 * equal([missed.request, missed.file], ['page /T-9', 'https://box.test/a.webp'])
 * let [wrapped] = broken(JSON.stringify({
 *   message: 'live client — Dropped: wss://box.test/ws closed (1006)',
 *   cause: 'it has not reopened: 7 attempts',
 *   mechanism: 'console',
 * }))
 * equal(wrapped.cause, 'it has not reopened: 7 attempts')
 * let [shell] = broken(JSON.stringify({
 *   type: 'shell',
 *   message: 'no store',
 *   page: 'https://yaks.app/manage/ada/operator',
 *   tags: { variant: 'yaks-app', update: 'u1', bad: 7 },
 * }))
 * equal([shell.request, shell.tags], [
 *   'shell /manage/ada/operator',
 *   { variant: 'yaks-app', update: 'u1' },
 * ])
 * equal(broken(JSON.stringify({ message: '403 /apply', status: 403 })), [])
 * equal(broken(JSON.stringify({ message: '502 /x', status: 502, filed: true })), [])
 * let fetched = (message: string) =>
 *   broken(JSON.stringify({ message, url: 'https://box.test/app/' })).length
 * equal([
 *   fetched('/app/api/release: Failed to fetch'),
 *   fetched('/app/api/release: Load failed'),
 *   fetched('/app/api/query: signal timed out'),
 * ], [0, 0, 1])
 * let logged = (asked: string) =>
 *   broken(JSON.stringify({
 *     message: 'Failed to fetch',
 *     mechanism: 'console',
 *     breadcrumbs: [{ at: '2026-10-31', category: 'fetch', message: asked }],
 *   })).length
 * equal([
 *   logged('/app/api/query: Failed to fetch'),
 *   logged('200 /app/api/query'),
 * ], [0, 1])
 * let caught = (asked: string) =>
 *   broken(JSON.stringify({
 *     message: 'app page update: Failed to fetch',
 *     mechanism: 'catch',
 *     tags: { place: 'app page update' },
 *     breadcrumbs: [{ at: '2026-12-02', category: 'fetch', message: asked }],
 *   })).length
 * equal([caught('/: Failed to fetch'), caught('200 /api/release')], [0, 1])
 * equal(broken('not json'), [])
 * ```
 */
export let broken = (body: string): Break[] => {
  let sent: unknown
  try {
    sent = JSON.parse(body)
  } catch {
    return []
  }
  let reports = (Array.isArray(sent) ? sent : [sent]) as Record<
    string,
    unknown
  >[]
  return reports.flatMap((r): Break[] => {
    if (!r || typeof r != 'object') return []
    let b = (r.body ?? r) as Record<string, unknown>
    // An answer that named the occurrence its server filed, a no it said or
    // not, is on file: what the page sends is only its trail, for that one.
    let filed = typeof b.filed == 'string' && minted(b.filed)
      ? b.filed
      : undefined
    if (filed && !crumbs(b.breadcrumbs)) return []
    // The reporter sends the answer's status beside its bytes (./page); a
    // report with no status at all is a script error or an unhandled
    // rejection, and those are breaks.
    if (!filed && meant(b)) return []
    if ((b.filed && !filed) || unanswered(b) || probed(b)) return []
    // Installed shells may still report a caught iOS fetch disconnect. An
    // HTTP answer, or the trail for a known failure, is not a disconnect.
    if (
      r.type === 'shell' && !filed && b.status == null && b.answer == null &&
      iosFetchLost(b.message, b.mechanism)
    ) return []
    let message = saying(b)
    if (!message) return []
    // The page it broke on, which the reporter names apart from `url`, the
    // script or file at fault; an older reporter's `url` is the best left.
    let page = b.page ?? r.url ?? b.url ?? b.documentURL
    let at = pathOf(page), came = sourceOf(page)
    let source = b.sourceFile ?? b.url
    let breadcrumbs = crumbs(b.breadcrumbs)
    let tags = tagged(b.tags)
    return [{
      version:
        typeof b.version == 'number' && Number.isSafeInteger(b.version) &&
          b.version >= 0
          ? b.version
          : null,
      ...typeof b.deployment == 'string' &&
          /^[0-9a-f-]{36}$/i.test(b.deployment)
        ? { deployment: b.deployment }
        : {},
      request: `${typeof r.type == 'string' ? r.type : 'page'} ${at}`.trim(),
      message,
      stack: String(
        b.stack ?? (source ? `${source}:${b.lineNumber ?? b.line ?? ''}` : ''),
      ),
      ...typeof b.cause == 'string' && b.cause
        ? { cause: b.cause.slice(0, 4000) }
        : {},
      ...MECHANISMS.has(b.mechanism)
        ? { mechanism: b.mechanism as Mechanism }
        : {},
      ...breadcrumbs ? { breadcrumbs } : {},
      ...tags ? { tags } : {},
      ...came ? { source: came } : {},
      ...typeof b.status == 'number' ? { status: b.status } : {},
      ...b.page != null && typeof b.url == 'string' && b.url
        ? { file: b.url }
        : {},
      ...filed ? { filed } : {},
    }]
  })
}

/** A page's trail joining the occurrence its server filed ({@link Break}
 * `filed`): the breadcrumbs alone, kept only where that occurrence has none
 * (./intake `ingest`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { mint } from '@yaks/graph'
 * import { trail } from '@yaks/tracker/report'
 *
 * let at = '2026-12-14T00:00:00Z', eid = mint()
 * equal(trail(eid, [
 *   { at, category: 'press', message: 'Connect in #gmail-mailbox' },
 * ]), [{
 *   entity: { eid },
 *   breadcrumbs: {
 *     items: [{ at, category: 'press', message: 'Connect in #gmail-mailbox' }],
 *   },
 * }])
 * ```
 */
export let trail = (occurrence: string, breadcrumbs: Crumb[]): Bundle[] =>
  scrub([{
    entity: { eid: occurrence },
    breadcrumbs: { items: breadcrumbs.slice(-CRUMBS) },
  }])

/**
 * The breaks a report door was sent ({@link broken}), each carrying the
 * browser that sent them: its user agent, which tells one Safari from another.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { received } from '@yaks/tracker/report'
 *
 * let [one] = await received(
 *   new Request('https://box.test/api/report', {
 *     method: 'POST',
 *     body: JSON.stringify({ message: 'x is undefined' }),
 *     headers: { 'user-agent': 'Mozilla/5.0 Version/18.2 Safari/605.1.15' },
 *   }),
 * )
 * equal(one.agent, 'Mozilla/5.0 Version/18.2 Safari/605.1.15')
 * ```
 */
export let received = async (
  request: Request,
): Promise<Break[]> => {
  let agent = request.headers.get('user-agent')?.slice(0, 1000)
  let breaks = broken(await request.text())
  return agent ? breaks.map((b) => ({ ...b, agent })) : breaks
}

/** Whether `key` has passed more than `rate` times this minute. A flood
 * guard, not a quota: counted in this process and no further, so something
 * looping cannot write a thousand entities a second, and a key spread over
 * many isolates passing a few extra times is the harmless direction to err.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { flood } from '@yaks/tracker/report'
 *
 * let over = flood(2)
 * equal([over('a'), over('a'), over('a'), over('b')], [false, false, true, false])
 * ```
 */
export let flood = (rate: number): (key: string) => boolean => {
  let counted = new Map<string, { minute: number; n: number }>()
  return (key) => {
    let minute = Math.floor(Date.now() / 60_000)
    let hit = counted.get(key)
    if (!hit || hit.minute != minute) {
      counted.set(key, { minute, n: 1 })
      return false
    }
    return ++hit.n > rate
  }
}

// A page a verified bot renders, nobody is looking at: a search engine's or an
// AI company's crawler, a link previewer, a monitor. It loads on budgets and
// through proxies of its own, which drop loads the doors answered, so a miss
// it reports is the bot's, and filed it would read as the page's break.
// Cloudflare verifies the network it came from and says so on the request it
// hands a Worker, so the list is Cloudflare's to keep, never a list of user
// agents here to rot. A request that says nothing (any other runtime, or a
// bot Cloudflare could not verify) reads as a person: the safe direction.
let unwatched = (request: Request): boolean =>
  !!(request as { cf?: { verifiedBotCategory?: string } }).cf
    ?.verifiedBotCategory

/** What a report door ({@link door}) does with the breaks it was sent. */
export type Filing = {
  /** files one break, which carries the release its page ran */
  file: (broke: Break, index: number) => unknown
  /** joins a break's trail to the occurrence its server filed (`filed`); a
   * door without it lets such a break go, since it is on file */
  trail?: (broke: Break & { filed: string }) => unknown
  /** whether whoever this door files for has sent too many this minute
   * ({@link flood}) */
  flooding?: () => boolean
  /** the release being served, for a break whose page named none: an older
   * reporter's, or the browser's own Reporting API's */
  serving?: () =>
    | number
    | null
    | undefined
    | Promise<number | null | undefined>
  /** Classifies a break, or the sender alone if the submission had none. */
  automated?: (broke?: Break) => string | undefined
  /** Receives per-class counts for this submission, without report text. */
  countAutomated?: (counts: Record<string, number>) => void
}

let no = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status })

/**
 * A page's report door: anyone may post to it, since a break belongs to
 * whoever was looking at the page, and asking a stranger to sign in first
 * would lose exactly the breaks nobody sees. What a verified bot's render
 * sends is dropped before the flood ceiling, so a bot never spends the
 * reports a person's page may need. A host that classifies automation
 * (`automated`) instead decides which breaks count apart, without filing them;
 * past the person's ceiling the door says stop. A no somebody meant is no break ({@link broken}), and each
 * break is filed with the release its page ran, else the one serving.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { door } from '@yaks/tracker/report'
 *
 * let filed: (number | null)[] = []
 * let report = door({ file: (b) => filed.push(b.version), serving: () => 7 })
 * let post = (body: unknown) =>
 *   report(new Request('https://box.test/api/report', {
 *     method: 'POST',
 *     body: JSON.stringify(body),
 *   }))
 * equal((await post([{ message: 'a', version: 3 }, { message: 'b' }])).status, 204)
 * await post({ message: '403 /apply', status: 403 })
 * equal(filed, [3, 7])
 * ```
 */
export let door =
  (filing: Filing) => async (request: Request): Promise<Response> => {
    if (request.method != 'POST') {
      return no(405, 'method_not_allowed', 'a report is posted')
    }
    let breaks = await received(request)
    let indexes: number[] | undefined
    let automated = filing.automated
    if (automated) {
      // An empty post by a person still spends the allowance, but automated
      // clients cannot spend it with either valid breaks or empty posts.
      if (!breaks.length && automated()) {
        return new Response(null, { status: 204 })
      }
      let counts: Record<string, number> = Object.create(null)
      let kept: number[] = []
      breaks = breaks.filter((b, index) => {
        let kind = automated(b)
        if (!kind) {
          kept.push(index)
          return true
        }
        counts[kind] = (counts[kind] ?? 0) + 1
        return false
      })
      indexes = kept
      if (Object.keys(counts).length) {
        filing.countAutomated?.(counts)
        if (!breaks.length) return new Response(null, { status: 204 })
      }
    } else if (unwatched(request)) {
      return new Response(null, { status: 204 })
    }
    if (filing.flooding?.()) {
      return no(
        429,
        'too_many_reports',
        'too many breaks reported this minute',
      )
    }
    let version = breaks.some((b) => b.version == null)
      ? await filing.serving?.() ?? null
      : null
    for (let [index, b] of breaks.entries()) {
      if (b.filed) {
        await filing.trail?.(b as Break & { filed: string })
        continue
      }
      await filing.file(
        { ...b, version: b.version ?? version },
        indexes?.[index] ?? index,
      )
    }
    return new Response(null, { status: 204 })
  }

/** A break as the error and context a host's telemetry files it with
 * (@yaks/host `Host.report`): thrown in a browser, by the release its page
 * ran, with `tags` beside its own.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { thrown } from '@yaks/tracker/report'
 *
 * let [error, context] = thrown(
 *   { version: 3, request: 'page /', message: 'boom', stack: 'at x' },
 *   { user_id: 'ada' },
 * )
 * equal([error.message, error.stack, context.version], ['boom', 'at x', 3])
 * equal(context.tags, {
 *   entrypoint: 'browser report',
 *   request: 'page /',
 *   user_id: 'ada',
 * })
 * ```
 */
export let thrown = (
  b: Break,
  tags: Record<string, string> = {},
): [Error, Partial<Context>] => [
  Object.assign(
    new Error(b.message, b.cause ? { cause: b.cause } : undefined),
    { stack: b.stack },
  ),
  {
    mechanism: b.mechanism,
    breadcrumbs: b.breadcrumbs,
    ...b.version != null ? { version: b.version } : {},
    tags: {
      ...Object.fromEntries(
        Object.entries(b.tags ?? {}).map((
          [key, value],
        ) => [`page.${key}`, value]),
      ),
      entrypoint: 'browser report',
      request: b.request,
      ...tags,
      ...b.agent ? { agent: b.agent } : {},
    },
  },
]

/** The most a queue message holds, in bytes: Cloudflare Queues' 128 KB, less
 * room for the envelope it is sent in. */
export let QUEUED = 120_000

/** Rows small enough to send as `most` bytes of JSON: the longest string is
 * cut in half, its end said, until they fit. A report's long stack or test
 * output is what overflows, and its start says the most.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { fitted } from '@yaks/tracker/report'
 *
 * let rows = [{ entity: { eid: 'e' }, exception: { stack: 'x'.repeat(500) } }]
 * let [fit] = fitted(rows, 300)
 * equal(JSON.stringify(fit).length <= 300, true)
 * equal(fit.entity.eid, 'e')
 * ```
 */
export let fitted = (rows: Bundle[], most = QUEUED): Bundle[] => {
  let bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length
  if (bytes(rows) <= most) return rows
  let fit = structuredClone(rows)
  let longest = () => {
    let best: { at: Record<string, unknown>; key: string } | undefined
    let size = 0
    let walk = (o: unknown) => {
      if (!o || typeof o != 'object') return
      for (let [key, v] of Object.entries(o)) {
        if (typeof v == 'string' && v.length > size) {
          size = v.length
          best = { at: o as Record<string, unknown>, key }
        } else walk(v)
      }
    }
    walk(fit)
    return size > 64 ? best : undefined
  }
  for (let at; bytes(fit) > most && (at = longest());) {
    let v = at.at[at.key] as string
    let kept = Math.floor(v.length / 2)
    at.at[at.key] = `${v.slice(0, kept)}… (${v.length - kept} more characters)`
  }
  return fit
}

/** A queue binding as a sink, each send cut to fit a message ({@link fitted}). */
export let queue =
  (binding: { send: (body: Bundle[]) => Promise<void> }): Sink => (rows) =>
    binding.send(fitted(rows))
export let spool =
  (append: (line: string) => void | Promise<void>): Sink => (rows) =>
    append(`${JSON.stringify(rows)}\n`)
export let post =
  (url: string, send: typeof fetch = fetch): Sink => async (rows) => {
    let response = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(rows),
      keepalive: true,
    })
    if (!response.ok) throw new Error(`tracker intake: ${response.status}`)
  }

export type WindowClock = {
  now: () => number
  after: (ms: number, run: () => Promise<void>) => () => void
}
export type Coalesced = Sink & {
  flush: () => Promise<void>
  close: () => Promise<void>
}
let clock: WindowClock = {
  now: Date.now,
  after: (ms, run) => {
    let timer = setTimeout(() => void run(), ms)
    return () => clearTimeout(timer)
  },
}

/** First samples leave immediately. Each app/fault window keeps only its latest
 * repeat sample, whose hits count reaches every sink and downstream grouping.
 * Warnings and errors of one fault keep separate windows, since only an error
 * opens a bug. */
export let coalesce = (
  sink: Sink,
  options: { window?: number; clock?: WindowClock } = {},
): Coalesced => {
  let time = options.clock ?? clock
  let span = options.window ?? 60_000
  let windows = new Map<string, {
    until: number
    cancel: () => void
    rows?: Bundle[]
    hits: number
  }>()
  let pending = new Set<Promise<void>>()
  let closed = false
  let send = (rows: Bundle[]): Promise<void> => {
    let delivery = reportRows(rows, sink)
    pending.add(delivery)
    void delivery.then(() => pending.delete(delivery))
    return delivery
  }
  let finish = (key: string): Promise<void> => {
    let window = windows.get(key)
    if (!window) return Promise.resolve()
    windows.delete(key)
    window.cancel()
    if (!window.rows) return Promise.resolve()
    let [row, ...rest] = window.rows
    return send([{
      ...row,
      error: { ...comp(row, 'error'), hits: window.hits },
    }, ...rest])
  }
  let flush = async () => {
    await Promise.all([...windows.keys()].map(finish))
    await Promise.all(pending)
  }
  return Object.assign((rows: Bundle[]): Promise<void> => {
    let row = rows[0]
    if (closed || !row?.error) return send(rows)
    let key = JSON.stringify([
      str(comp(row, 'during').app),
      faultOf(row),
      rerunOf(row),
      str(comp(row, 'error').level) == 'warning',
    ])
    let window = windows.get(key)
    // A delayed timer must not hold the next window's first occurrence.
    if (window && time.now() >= window.until) {
      void finish(key)
      window = undefined
    }
    if (window) {
      window.rows = rows
      window.hits += Number(comp(row, 'error').hits ?? 1)
      return Promise.resolve()
    }
    windows.set(key, {
      until: time.now() + span,
      cancel: time.after(span, () => finish(key)),
      hits: 0,
    })
    return send(rows)
  }, {
    flush,
    close: () => {
      closed = true
      return flush()
    },
  })
}

let reportRows = async (rows: Bundle[], sink: Sink) => {
  try {
    await sink(rows)
  } catch {
    try {
      await consoleRows(rows)
    } catch { /* no recursion */ }
  }
}
