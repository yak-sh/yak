// The account API endpoint used to upload app workers and their resources,
// and the fetch every call to Cloudflare's API goes through, whatever it
// names: scripts, D1, R2 and Vectorize, analytics, custom hostnames, tunnels,
// build logs and Email Sending.
// A probe points it at its Cloudflare stand-in; production uses Cloudflare.
import { system } from '@yaks/fp'
import {
  AttemptFailure,
  call,
  CallFailed,
  type Failure,
  type Observe,
} from '@yaks/outside'
import { observer } from '@yaks/workerd/defects'

/** Where a call reaches the account: Cloudflare's API, unless WORKERS_API
 * aims a probe somewhere else, and the account it names. */
export type Account = { CF_ACCOUNT?: string; WORKERS_API?: string }

/** A path under the account's API.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   accountUrl({ CF_ACCOUNT: 'a' }, '/workers/scripts'),
 *   'https://api.cloudflare.com/client/v4/accounts/a/workers/scripts',
 * )
 * ```
 */
export let accountUrl = (env: Account, path: string) =>
  `${env.WORKERS_API ?? 'https://api.cloudflare.com/client/v4'}` +
  `/accounts/${env.CF_ACCOUNT}${path}`

/** The pauses before a call Cloudflare failed on its own side is sent again,
 * one per resend, up to 14.5 seconds of waiting. */
let PAUSES = [500, 2_000, 6_000, 6_000]
let RATE_LIMIT_RESENDS = 3

/** How long Cloudflare's account API refuses a token that went over its
 * limit, and the pauses before a 429 is sent again for a caller that can
 * wait that out (`patient`): 6.5 minutes in all, past the block. A wait the
 * 429 names in Retry-After is taken instead, when it is no longer than the
 * block, and the waits never add up past {@link PATIENCE}, inside a Workers
 * Build's 20 minutes. */
let BLOCK = 300_000
let BLOCKED = [30_000, 60_000, 120_000, 180_000]
let PATIENCE = BLOCKED.reduce((a, b) => a + b)

// The calls that do the same thing however often they are sent (RFC 9110
// 9.2.2). A POST or PATCH that failed may still have done its work, so it is
// sent once, unless its caller says it only reads (`idempotent`).
let IDEMPOTENT = ['GET', 'HEAD', 'PUT', 'DELETE']

/** Whether an answer is Cloudflare's own failure rather than a refusal of the
 * call: its servers erred, or it asked for a slower pace (429, which
 * {@link resent} sends again only after the wait it names). A 401 or 403
 * refuses the token, which fails every time and is answered at once
 * (the caller names the scope it lacks).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals([500, 503, 429, 403, 404].map(passing), [true, true, true, false, false])
 * ```
 */
export let passing = (status: number) => status >= 500 || status == 429

/** A call Cloudflare failed on its own side through every resend: a passing
 * status, or a connection that kept dropping. It refused nothing, so a later
 * call may well be answered: a platform job that meets one is in an outage,
 * not broken, until it lasts. */
export class Unavailable extends Error {
  override name = 'Unavailable'
  /** an observer was told of each failed send (@yaks/outside `CallFailed`),
   * so a reporter that meets this has nothing to add */
  counted: boolean
  constructor(
    message: string,
    { cause, counted }: { cause?: unknown; counted?: boolean } = {},
  ) {
    super(message, cause === undefined ? undefined : { cause })
    this.counted = counted ??
      (cause as { counted?: boolean } | undefined)?.counted === true
  }
}

// The answers handed back as failures an observer has counted.
let counted = new WeakSet<object>()

/** What a call Cloudflare did not answer with success is thrown as:
 * {@link Unavailable} when the failure was its own, else an Error, since it
 * refused the call. Either carries the answer's `status`. The answer itself is
 * passed, so one {@link resent} has counted is not counted again.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(failure({ status: 500 }, 'down').name, 'Unavailable')
 * assertEquals(failure({ status: 403 }, 'no').name, 'Error')
 * assertEquals(failure({ status: 403 }, 'no').status, 403)
 * ```
 */
export let failure = (
  answer: { status: number },
  message: string,
): Error & { status: number } =>
  Object.assign(
    passing(answer.status)
      ? new Unavailable(message, { counted: counted.has(answer) })
      : new Error(message),
    { status: answer.status },
  )

/// operationOf('GET', 'https://api.cloudflare.com/client/v4/accounts/a1/workers/scripts/yak/versions') -> 'GET workers/scripts'
/// operationOf('POST', 'https://api.cloudflare.com/client/v4/accounts/a1/d1/database/d2/query') -> 'POST d1'
/// operationOf('PATCH', 'https://api.cloudflare.com/client/v4/zones/z1/custom_hostnames/h2') -> 'PATCH custom_hostnames'
/// operationOf('GET', 'https://api.cloudflare.com/client/v4/zones?name=ada.com') -> 'GET zones'
/// operationOf('POST', 'https://api.cloudflare.com/client/v4/graphql') -> 'POST graphql'
/** What a call is counted as: its method and the product its path is under,
 * never an account, a zone or anything else the path names. */
export let operationOf = (method: string, url: string): string => {
  let parts = new URL(url).pathname.replace(/^\/client\/v4(?=\/)/, '')
    .split('/').filter(Boolean)
  let under = ['accounts', 'zones'].includes(parts[0]) && parts.length > 2
    ? parts.slice(2)
    : parts
  return `${method} ${under.slice(0, under[0] == 'workers' ? 2 : 1).join('/')}`
}

/** The wait a 429 names in Retry-After (seconds), if it is one a resend
 * rides out: none past `longest`. */
let paced = (r: Response, longest: number) => {
  let after = Number(r.headers.get('retry-after') || NaN) * 1000
  return after >= 0 && after <= longest ? after : undefined
}

/** `fetch` (or the one a caller sends through), where an idempotent call
 * that Cloudflare fails on its own side (a passing status, or a connection
 * that dropped) is sent again after each pause. A POST its caller says only
 * reads (an analytics query) is `idempotent` too. A status the caller
 * `answers` itself is handed back at once: a 504 on a query that ran out of
 * Cloudflare's time fails the same way when sent again unchanged. With a
 * `timeout`, each send has that long to be answered, and one that is not
 * counts as a dropped connection; the caller's own `signal` still stops every
 * send. `resends` caps how often it is sent again, for a caller somebody is
 * waiting on. A 429 asks for a slower pace: it is sent again only after the
 * Retry-After it names, and only when that is no longer than the longest
 * pause; Cloudflare's API blocks a token that went over its limit for five
 * minutes and names no wait on GraphQL, and a resend inside the block only
 * spends more of the limit. A `patient` caller, a deploy door that has
 * minutes to spare, waits the block out instead: each 429 is sent again
 * after the Retry-After it names, up to five minutes, or else after the next
 * of {@link BLOCKED}. The last answer is the caller's, and a connection that
 * dropped on the last send is thrown as {@link Unavailable}. Each failed send
 * is told to `observe`, by default the invocation's observer, under the
 * operation {@link operationOf} names. */
export let resent = async (
  url: string,
  init: RequestInit = {},
  {
    idempotent = IDEMPOTENT.includes((init.method ?? 'GET').toUpperCase()),
    timeout,
    answers = [],
    patient = false,
    resends = Infinity,
    fetch: go = fetch,
    observe = observer(),
    operation = operationOf((init.method ?? 'GET').toUpperCase(), url),
  }: {
    idempotent?: boolean
    timeout?: number
    answers?: number[]
    patient?: boolean
    resends?: number
    fetch?: typeof fetch
    observe?: Observe
    operation?: string
  } = {},
  wait?: (ms: number) => Promise<void>,
): Promise<Response> => {
  let again = idempotent && !(init.body instanceof ReadableStream)
  let waited = 0
  let retryDelay = ({ response }: Failure, sent: number) => {
    let pause: number | undefined = PAUSES[sent - 1]
    if (response instanceof Response && response.status == 429) {
      let blocked = paced(response, BLOCK) ?? BLOCKED[sent - 1]
      pause = patient
        ? waited + blocked <= PATIENCE ? blocked : undefined
        : sent <= RATE_LIMIT_RESENDS
        ? paced(response, PAUSES.at(-1)!)
        : undefined
    }
    waited += pause ?? 0
    return pause
  }
  try {
    return await call(
      {
        service: 'cloudflare',
        name: operation,
        replay: { kind: again ? 'idempotent' : 'never' },
        attempts: Math.min(resends, PAUSES.length) + 1,
        // A send that threw reached no answer, and one that answered fails
        // here only on a passing status.
        transient: () => true,
        retryDelay,
      },
      async (scoped) => {
        // The signals go with the answer, so they still stop its body.
        let signals = [scoped]
        if (init.signal) signals.push(init.signal)
        if (timeout != null) signals.push(AbortSignal.timeout(timeout))
        let r = await go(url, { ...init, signal: AbortSignal.any(signals) })
        if (!passing(r.status) || answers.includes(r.status)) return r
        throw new AttemptFailure({
          response: r,
          cancel: () => r.body?.cancel(),
        })
      },
      {
        signal: init.signal ?? undefined,
        observe,
        clock: wait && { ...system, pause: wait },
      },
    )
  } catch (e) {
    if (!(e instanceof CallFailed)) throw e
    let { raw } = e
    if (raw instanceof Response) {
      if (e.counted) counted.add(raw)
      return raw
    }
    throw new Unavailable(raw instanceof Error ? raw.message : String(raw), {
      cause: e,
    })
  }
}

/** How a list Cloudflare pages says where a page stands in it. */
export type ResultInfo = {
  count?: number
  page?: number
  per_page?: number
  total_count?: number
  total_pages?: number
}

/** An answer from Cloudflare's API as {@link answered} reads it, with the
 * `result_info` a paged list carries beside its `result`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let reply = Response.json({
 *   success: true,
 *   result: [],
 *   result_info: { total_count: 7 },
 * })
 * assertEquals((await replied(reply)).result_info?.total_count, 7)
 * ```
 */
export let replied = async (
  r: Response,
): Promise<{ result: unknown; result_info?: ResultInfo }> => {
  let body = await r.text()
  let said = (() => {
    try {
      return JSON.parse(body) as {
        success?: boolean
        errors?: { message?: string }[]
        result?: unknown
        result_info?: ResultInfo
      }
    } catch {
      return null
    }
  })()
  if (r.ok && said?.success) {
    return {
      result: said.result,
      ...said.result_info ? { result_info: said.result_info } : {},
    }
  }
  let why = said?.errors?.map((e) => e.message).filter(Boolean).join('; ')
  throw failure(
    r,
    `cloudflare: ${why || body.slice(0, 400) || r.status}`,
  )
}

/** The `result` of an answer from Cloudflare's API, or the sentence it
 * refused with. Cloudflare wraps every reply in `{success, errors, result}`,
 * so a failure is read out of the body and not only off the status. One that
 * was Cloudflare's own is {@link Unavailable}; every failure carries the
 * answer's `status`.
 *
 * ```ts
 * import { assertEquals, assertRejects } from '@std/assert'
 * let reply = (status: number, body: unknown) =>
 *   new Response(JSON.stringify(body), { status })
 * assertEquals(await answered(reply(200, { success: true, result: 1 })), 1)
 * let e = await assertRejects(() =>
 *   answered(reply(404, { success: false, errors: [{ message: 'none' }] }))
 * )
 * assertEquals([(e as Error).message, (e as { status: number }).status], [
 *   'cloudflare: none',
 *   404,
 * ])
 * ```
 */
export let answered = async (r: Response): Promise<unknown> =>
  (await replied(r)).result
