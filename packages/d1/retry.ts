import { type Clock, sleep, system } from '@yaks/fp'

// The D1 errors whose recommended action is "Retry the operation", from the
// List of D1_ERRORs in Cloudflare's docs
// (https://developers.cloudflare.com/d1/observability/debug-d1/#error-list).
// The rest there — an overloaded database, a query past its time, memory or
// size limits, a missing column — are a query or a quota to fix, not a moment
// to wait out.
let TRANSIENT = [
  'D1 DB reset because its code was updated',
  'Internal error while starting up D1 DB storage caused object to be reset',
  'Network connection lost',
  'Replica disconnected from primary',
  'Internal error in D1 DB storage caused object to be reset',
  'Cannot resolve D1 DB due to transient issue on remote node',
  "Can't read from request stream because client disconnected",
]

// The runtime failing inside itself, naming only a reference for Cloudflare
// to look up (`D1_ERROR: internal error; reference = …`). D1's list does not
// name it, and nothing in the query can be fixed for it; the statements here
// are safe to run twice, so it is tried again like the ones the list names,
// and one that persists through every try is still reported.
let OPAQUE = /\binternal error; reference = [a-z0-9]+$/i

/** Whether this failure is one to try again: one D1 says to retry, or the
 * runtime's own internal error. */
export let transient = (e: unknown): boolean =>
  TRANSIENT.some((said) => String(e).includes(said)) ||
  (e instanceof Error && OPAQUE.test(e.message))

// Keep replay inside the original call's window. D1's binding has no
// cancellation API. If the retry is still in flight at the deadline, its
// answer is ignored, so this is only safe for replayable work.
export let retryFor = 2_000

export let retryOnce = async <T extends object>(
  send: () => Promise<T>,
  until: number,
  clock: Clock = system,
): Promise<T> => {
  try {
    return await send()
  } catch (e) {
    if (!transient(e)) throw e
    let pause = 25 + Math.random() * 25
    if (clock.now() + pause >= until) throw e
    await sleep(pause, undefined, clock)
    let left = until - clock.now()
    if (left <= 0) throw e
    let timeout = Promise.withResolvers<never>()
    let cancel = clock.after(left, () => timeout.reject(e))
    try {
      let answer = await Promise.race([send(), timeout.promise])
      if (clock.now() >= until) throw e
      return answer
    } finally {
      cancel()
    }
  }
}
