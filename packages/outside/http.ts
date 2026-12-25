/** One HTTP request sent through {@link call}: which answers are the service's
 * own passing failure, and when to ask again. @module */
import {
  AttemptFailure,
  call,
  CallFailed,
  type Failure,
  type Operation,
  type Options,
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
            : AbortSignal.any([scoped, AbortSignal.timeout(timeout)]),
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
