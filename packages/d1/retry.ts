import { type Clock, pause, system } from '@yaks/fp'

// The D1 errors whose recommended action is "Retry the operation", from the
// List of D1_ERRORs in Cloudflare's docs
// (https://developers.cloudflare.com/d1/observability/debug-d1/#error-list).
// The rest there — a query past its time, memory or size limits, a missing
// column — are a query or a quota to fix, not a moment to wait out. A request
// dropped from a stalled queue (`CROWDED`) is waited out more slowly.
let TRANSIENT = [
  'd1 db reset because its code was updated',
  'internal error while starting up d1 db storage caused object to be reset',
  'network connection lost',
  'replica disconnected from primary',
  'internal error in d1 db storage caused object to be reset',
  'cannot resolve d1 db due to transient issue on remote node',
  "can't read from request stream because client disconnected",
]

// The runtime failing inside itself, naming only a reference for Cloudflare
// to look up (`D1_ERROR: internal error; reference = …`). D1's list does not
// name it, and nothing in the query can be fixed for it; the statements here
// are safe to run twice, so it is tried again like the ones the list names,
// and one that persists through every try is still reported.
let OPAQUE = /(?:^|: )internal error(?:; reference = [\w-]+)?\.?$/

// D1 dropped the request from its queue. The queue can stall for seconds under
// light traffic: on 2026-12-30 the logs show four reads refused over 3.8 s, and
// reads answered in 40 ms again 6 s after the last (bug ca061542).
let CROWDED = 'd1 db is overloaded. requests queued for too long'

let crowded = (e: unknown): boolean => String(e).toLowerCase().includes(CROWDED)

/** Whether this failure is one to try again: one D1 says to retry, the
 * runtime's own internal error, or a request dropped from a stalled queue. */
export let transient = (e: unknown): boolean => {
  let message = String(e).toLowerCase()
  return TRANSIENT.some((said) => message.includes(said)) ||
    OPAQUE.test(message) || crowded(e)
}

// D1 cannot cancel an in-flight call, so every send here must be replayable.
// A caller's deadline bounds all attempts. Otherwise D1 sets the first
// attempt's timeout and recovery gets its own short window once D1 fails.
export let retryFor = 2_000
let BACKOFF = [25, 100, 400]

// A stalled queue gets fewer resends, a second or more apart, so they outlast
// the stall without filling it, as @yaks/durable-object's `backoff.crowded`.
let crowdedFor = 15_000
let CROWDED_BACKOFF = [1_000, 2_000, 4_000]

let before = async <T>(
  send: () => Promise<T>,
  until: number,
  clock: Clock,
  expired: unknown,
): Promise<T> => {
  let left = until - clock.now()
  if (left <= 0) throw expired
  let timeout = Promise.withResolvers<never>()
  let cancel = clock.after(left, () => timeout.reject(expired))
  try {
    let answer = await Promise.race([send(), timeout.promise])
    if (clock.now() >= until) throw expired
    return answer
  } finally {
    cancel()
  }
}

/** A caller's deadline passing before D1 answered. D1 cannot cancel the call,
 * so it may still have run. */
export class Expired extends Error {
  constructor() {
    super('D1 operation exceeded its deadline')
  }
}

export let retry = async <T>(
  send: () => Promise<T>,
  until?: number,
  clock: Clock = system,
): Promise<T> => {
  let last: unknown = new Expired()
  let failed: number | undefined
  let end = until
  for (let attempt = 0;; attempt++) {
    try {
      return await (end == null ? send() : before(send, end, clock, last))
    } catch (e) {
      if (attempt == BACKOFF.length || !transient(e)) throw e
      last = e
    }
    let slow = crowded(last)
    failed ??= clock.now()
    end = until ?? failed + (slow ? crowdedFor : retryFor)
    let wait = (slow ? CROWDED_BACKOFF : BACKOFF)[attempt] * (1 + Math.random())
    if (clock.now() + wait >= end) throw last
    await pause(wait, clock)
  }
}
