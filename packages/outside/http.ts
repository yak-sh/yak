/** One HTTP request sent through {@link call}: which answers are the service's
 * own passing failure, and when to ask again. @module */
import { anySignal } from '@yaks/fp'
import {
  AttemptFailure,
  call,
  CallFailed,
  type Failure,
  NotAccepted,
  type Observe,
  type Operation,
  type Options,
  original,
} from './mod.ts'

/// [500, 503, 429, 403, 404].map(passing) -> [true, true, true, false, false]
/** Whether an answer is the service failing on its own side, or asking for a
 * slower pace (429), rather than refusing the request. */
export let passing = (status: number): boolean => status >= 500 || status == 429

/// unconnected(new TypeError('client error (Connect): tls handshake eof')) -> true
/// unconnected(new TypeError('connection closed before message completed')) -> false
/** Whether a failed fetch never reached the service, which proves it took
 * nothing. Deno names the phase, `client error (Connect)`, for a refused
 * connection, a DNS failure and a broken TLS handshake alike; no other
 * failure says so. */
export let unconnected = (error: unknown): boolean =>
  error instanceof Error && /\(Connect\)/.test(error.message)

/// retryAfter(new Headers({ 'retry-after': '7' })) -> 7000
/// retryAfter(new Headers({ 'retry-after': '0.2' })) -> 200
/// retryAfter(new Headers({ 'retry-after': 'soon' })) -> undefined
/// retryAfter(new Headers({ 'retry-after': 'Thu, 01 Jan 1970 00:00:09 GMT' }), 2000) -> 7000
/** The wait a service names in Retry-After, in milliseconds, whether it gave
 * seconds or a date. */
export let retryAfter = (
  headers: Headers,
  now: number = Date.now(),
): number | undefined => {
  let said = headers.get('retry-after')?.trim()
  if (!said) return undefined
  let after = /^\d+(\.\d+)?$/.test(said)
    ? Number(said) * 1000
    : Math.max(0, Date.parse(said) - now)
  return Number.isFinite(after) ? after : undefined
}

/** An operation's `attempts` and `retryDelay`: one more attempt after each of
 * `pauses`. A 429 is asked again only after the Retry-After it names, and only
 * when that is no longer than the longest pause. */
export let backoff = (
  pauses: number[],
): Required<Pick<Operation, 'attempts' | 'retryDelay'>> => ({
  attempts: pauses.length + 1,
  retryDelay: ({ response }: Failure, retry: number) => {
    let pause = pauses[retry - 1]
    if (!(response instanceof Response) || response.status != 429) return pause
    let asked = retryAfter(response.headers)
    return asked != null && asked <= Math.max(...pauses)
      ? Math.max(asked, pause)
      : undefined
  },
})

/** Send a request as `operation`, answering any response that is not
 * {@link passing}. A passing one, or a `send` that threw, is a transient
 * failure; the last is thrown as a {@link CallFailed} that says it. `timeout`
 * bounds each attempt, the reading of its body included. `send` runs once per
 * attempt, so it makes a request whose body is unread. */
export let http = async (
  operation: Omit<Operation, 'transient'>,
  send: (signal: AbortSignal) => Promise<Response>,
  { timeout, ...options }: Options & { timeout?: number } = {},
): Promise<Response> => {
  try {
    return await call(
      { ...operation, transient: () => true },
      async (scoped) => {
        // The signals go with the answer, so they still stop its body.
        let response = await send(
          timeout == null
            ? scoped
            : anySignal([scoped, AbortSignal.timeout(timeout)]),
        )
        if (!passing(response.status)) return response
        throw new AttemptFailure({
          error: new Error(`HTTP ${response.status}`),
          response,
          cancel: () => response.body?.cancel(),
        })
      },
      options,
    )
  } catch (e) {
    if (!(e instanceof CallFailed)) throw e
    try {
      await e.cancel?.()
    } catch { /* body cancellation is best-effort */ }
    let why = e.raw instanceof Error ? e.raw.message : String(e.raw)
    throw new CallFailed(e.raw, {
      counted: e.counted,
      message: `${e.message}: ${why}`,
    })
  }
}

/** `send` as a fetch whose every request goes once and is answered as the
 * service answered it, a 5xx included, for a caller that passes answers on or
 * reads them itself. `observe` hears how the request's host fares: a 5xx or no
 * answer is a failure, and a 429 is an answer, since it is that caller's own
 * pace. A caller that hung up is no failure, but its timeout is. An error
 * throws as `send` threw it, marked `counted` where it was observed. A `send`
 * that refuses a request before it leaves throws {@link NotAccepted}, whose
 * `raw` is thrown on and counts for nothing. The timeout and the signal are
 * the request's own, so they cover its body. A request that names no
 * `user-agent` goes as `yaks`, since some services (GitHub) refuse one without.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { sentOnce } from '@yaks/outside/http'
 *
 * let heard: string[] = []
 * let ask = sentOnce(
 *   'lookup',
 *   () => Promise.resolve(new Response('later', { status: 503 })),
 *   (event) => void heard.push(event.service + ' ' + event.kind),
 * )
 * let answer = await ask('https://catalog.test/item?key=k')
 * equal([answer.status, await answer.text()], [503, 'later'])
 * equal(heard, ['catalog.test attempt-failed'])
 * ```
 */
export let sentOnce = (
  name: string,
  send: typeof fetch = fetch,
  observe?: Observe,
): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    let request = input instanceof Request ? input : undefined
    let signal = init?.signal ?? request?.signal
    let headers = new Headers(init?.headers ?? request?.headers)
    if (!headers.has('user-agent')) headers.set('user-agent', 'yaks')
    let failed: Response | undefined
    try {
      return await call(
        {
          service: new URL(request?.url ?? String(input)).host,
          name,
          transient: () =>
            !!failed || !signal?.aborted ||
            signal.reason?.name == 'TimeoutError',
        },
        async () => {
          let response = await send(input, { ...init, headers })
          if (response.status < 500) return response
          failed = response
          throw new AttemptFailure({ response })
        },
        { observe },
      )
    } catch (e) {
      if (failed) return failed
      throw e instanceof NotAccepted ? e.raw : original(e)
    }
  }) as typeof fetch
