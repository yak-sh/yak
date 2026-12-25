// One request to a model provider, through @yaks/outside's `call`: the
// operation is declared as data, each failed attempt is a {@link ModelError}
// that says whether it may pass, and what ends the call is that error, marked
// `counted` where the host's observer heard its attempts.
import {
  call,
  type Operation,
  type Options as Calling,
  original,
} from '@yaks/outside'
import { ModelError } from './mod.ts'

export type { Observe, Operation } from '@yaks/outside'

/** Who hears how a provider fares, and the clock a call's waits keep. */
export type Heard = Pick<Calling, 'clock' | 'observe'>

// The codes of a connection's own failures, which carry no `retry` where the
// request may already have been paid for.
let PASSING = /^(transport|stalled|disconnected)$/

/** Whether a failed attempt is the provider's own trouble, which may pass,
 * rather than its refusal of the request or a mistake of ours.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { ModelError } from '@yaks/model'
 * equal(passes(new ModelError('busy', 'later', {})), true)
 * equal(passes(new ModelError('stalled')), true)
 * equal(passes(new ModelError('key', 'refused')), false)
 * equal(passes(new TypeError('x is undefined')), false)
 * ```
 */
export let passes = (error: unknown): boolean =>
  error instanceof ModelError
    ? !error.permanent && (!!error.retry || PASSING.test(error.code))
    : error instanceof DOMException && error.name == 'TimeoutError'

/** Whether a status is the provider's own trouble. */
export let passing = (status: number): boolean =>
  status == 408 || status == 429 || status >= 500

// The longest a read waits to be asked again.
let LONGEST = 10_000

/** How a read is declared: asked once more after a failure that may pass,
 * when the provider names no long wait. */
export let READ: Pick<Operation, 'replay' | 'attempts' | 'retryDelay'> = {
  replay: { kind: 'read' },
  attempts: 2,
  retryDelay: ({ error }) => {
    let after = error instanceof ModelError ? error.retry?.after ?? 0 : 0
    return after > LONGEST ? undefined : Math.max(500, after)
  },
}

/** Ask a provider. `attempt` sends the request, reads what decides whether it
 * was answered and throws a {@link ModelError} where it was not. An operation
 * that names no `replay` is sent once: a generation may be paid for twice.
 * One that ran out of its `attemptTimeout` fails as `transport`. */
export let asking = async <T>(
  operation: Operation,
  attempt: (signal: AbortSignal, number: number) => Promise<T>,
  options: Calling = {},
): Promise<T> => {
  try {
    return await call(
      { transient: ({ error }) => passes(error), ...operation },
      attempt,
      options,
    )
  } catch (error) {
    let raw = original(error)
    if (!(raw instanceof DOMException) || raw.name != 'TimeoutError') throw raw
    if (options.signal?.aborted) throw raw
    throw Object.assign(
      new ModelError(
        'transport',
        `${operation.service} did not answer ${operation.name} in time`,
        { after: 0 },
        undefined,
        { cause: raw },
      ),
      (raw as { counted?: boolean }).counted ? { counted: true as const } : {},
    )
  }
}

/** `fetch`, its failed connection thrown as a `transport` {@link ModelError}
 * that says `what` failed. */
export let reached = async (
  fetch: typeof globalThis.fetch,
  url: string | URL,
  init: RequestInit,
  what: string,
): Promise<Response> => {
  try {
    return await fetch(url, init)
  } catch (error) {
    init.signal?.throwIfAborted()
    throw new ModelError(
      'transport',
      `${what}: ${(error as Error)?.message ?? error}`,
      { after: 0 },
      undefined,
      { cause: error },
    )
  }
}

/** A refused request by its status, which says whether it may pass. */
export let refusedBy = (status: number, message: string): ModelError =>
  new ModelError(`http_${status}`, message, passing(status) ? {} : undefined)
