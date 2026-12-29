// Which of OpenAI's failures pass on their own and how long to wait before
// asking again, for every door that asks it (transport.ts, generations.ts).

/** What a failure is judged by: `kind` names what ended the request, `status`
 * and `code` what the provider answered, where it did. */
export type Failure = { kind: string; status?: number; code?: string }

/** The wait before asking again after `failures` earlier ones, in
 * milliseconds: 1s, 4s, 16s, then a minute. */
export let backoff = (failures: number): number =>
  Math.min(1000 * 4 ** failures, 60_000)

// Capacity is answered as a code at least as often as a status: a 200 stream
// can end in `response.failed` carrying error.code=server_is_overloaded, and a
// refusal body can name server_error with no 5xx of its own. Both are the
// backend asking us to come back, so they retry like a dropped connection.
let busy = new Set([
  'server_is_overloaded',
  'server_error',
  'overloaded',
  'overloaded_error',
  'rate_limit_exceeded',
])

// A refusal of the country a request seems to come from can pass: one
// conversation was refused with this 403, then answered from the same Durable
// Object 45 seconds later (2026-12-29). Probably OpenAI places the address the
// request left from, which a hosted process does not choose. The status comes
// in place of a generation, so asking again is safe.
let misplaced = 'unsupported_country_region_territory'

// A spent allowance also answers 429, but it is the provider's no: the Codex
// backend's plan window, the API's billing quota and a project's spend limit
// stay spent for hours, so asking again in seconds meets the same limit. A
// request the model cannot take (too long, malformed, refused) fails the same
// way however often it is sent.
let spent = new Set([
  'usage_limit_reached',
  'insufficient_quota',
  'project_spend_limit_exceeded',
  'billing_hard_limit_reached',
])
let final = new Set([
  ...spent,
  'usage_not_included',
  'context_length_exceeded',
  'invalid_prompt',
  'invalid_request_error',
])

/** A stream failure's code, `request_blocked` where the provider blocked the
 * request. The Codex backend sends that as an `invalid_request_error` saying
 * only "Request blocked.", though nothing in the request is malformed: the same
 * conversation, sent again minutes later, was answered (2026-12-25). Under its
 * own code it may pass, and a malformed request stays final. */
export let blocked = (code?: string, message?: string): string | undefined =>
  code == 'invalid_request_error' &&
    /^request blocked\.?$/i.test(message?.trim() ?? '')
    ? 'request_blocked'
    : code

// Final provider failures and malformed events are not network failures.
// A stall is a network failure: a connection that was established and then went
// silent told us nothing about this request, so the next attempt starts as
// cleanly as it would after a dropped connection
// (T-37332 — two stalls ended a session that had retries left). A stream that
// ends in `response.failed` or an `error` event is the provider failing this
// request — the Codex backend says `unknown` or `server_error` — and is asked
// again unless its code says the request itself cannot succeed, as the Codex
// CLI does (T-62140).
/** Whether a failure may pass if the same request is sent again. */
export let transient = (error: Failure): boolean =>
  !(error.code != null && final.has(error.code)) && (
    error.kind == 'transport' || error.kind == 'disconnected' ||
    error.kind == 'stalled' || error.kind == 'failed' ||
    error.kind == 'error' ||
    error.kind == 'no_stream' || error.status == 429 ||
    (error.status != null && error.status >= 500 && error.status < 600) ||
    error.code == misplaced ||
    (error.code != null && busy.has(error.code))
  )

// A rate limit: a request refused for coming too fast, which passes, unlike a
// spent allowance, which does not.
export let limited = (status?: number, code?: string): boolean =>
  !(code != null && spent.has(code)) &&
  (status == 429 || code == 'rate_limit_exceeded')

// The wait a rate limit asks for in its prose: "Please try again in 1.898s".
let waitIn = (text: string) => {
  let m = /try again in\s*(\d+(?:\.\d+)?)\s*(ms|s|seconds?)\b/i.exec(text)
  return m ? Number(m[1]) * (m[2].toLowerCase() == 'ms' ? 1 : 1000) : 0
}

/** How long the provider asked to wait before the next attempt, in
 * milliseconds, up to a minute, as of `now`: a Retry-After header, or a rate
 * limit's "try again in". */
export let waitOf = (
  value: string | null | undefined,
  text: string,
  now: number,
): number => {
  let ms = !value
    ? waitIn(text)
    : /^\d+(\.\d+)?$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - now
  return Number.isFinite(ms) ? Math.min(60_000, Math.max(0, ms)) : 0
}
