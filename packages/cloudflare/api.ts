// The account API endpoint used to upload app workers and their resources,
// and the fetch every call to Cloudflare's API goes through, whatever it
// names: scripts, D1, R2 and Vectorize, analytics, custom hostnames, tunnels,
// build logs and Email Sending.
// A probe points it at its Cloudflare stand-in; production uses Cloudflare.
import { sleep } from '@yaks/fp'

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
}

/** What a call Cloudflare did not answer with success is thrown as:
 * {@link Unavailable} when the failure was its own, else an Error, since it
 * refused the call. Either carries the answer's `status`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(failure(500, 'down').name, 'Unavailable')
 * assertEquals(failure(403, 'no').name, 'Error')
 * assertEquals(failure(403, 'no').status, 403)
 * ```
 */
export let failure = (
  status: number,
  message: string,
): Error & { status: number } =>
  Object.assign(
    passing(status) ? new Unavailable(message) : new Error(message),
    { status },
  )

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
 * of {@link BLOCKED}. The last answer is the caller's; a connection
 * still dropping after the last pause is thrown as {@link Unavailable}, and
 * a call sent once throws what its fetch threw. */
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
  }: {
    idempotent?: boolean
    timeout?: number
    answers?: number[]
    patient?: boolean
    resends?: number
    fetch?: typeof fetch
  } = {},
  wait: (ms: number) => Promise<void> = sleep,
): Promise<Response> => {
  let again = idempotent && !(init.body instanceof ReadableStream)
  let signal = (own?: AbortSignal | null) => {
    if (timeout == null) return own
    let timer = AbortSignal.timeout(timeout)
    return own ? AbortSignal.any([own, timer]) : timer
  }
  let waited = 0
  for (let sent = 0;; sent++) {
    let pause = again && sent < resends ? PAUSES[sent] : undefined
    try {
      let r = await go(url, { ...init, signal: signal(init.signal) })
      if (r.status == 429 && pause != null) {
        let blocked = paced(r, BLOCK) ?? BLOCKED[sent]
        pause = patient
          ? waited + blocked <= PATIENCE ? blocked : undefined
          : sent < RATE_LIMIT_RESENDS
          ? paced(r, PAUSES.at(-1)!)
          : undefined
      }
      if (pause == null || !passing(r.status) || answers.includes(r.status)) {
        return r
      }
      await r.body?.cancel()
    } catch (e) {
      if (!again || init.signal?.aborted) throw e
      if (pause == null) {
        throw new Unavailable(e instanceof Error ? e.message : String(e), {
          cause: e,
        })
      }
    }
    waited += pause
    await wait(pause)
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
    r.status,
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
