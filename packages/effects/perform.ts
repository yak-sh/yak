// Separate the attempts an operation spent from a handler's crash allowance.
// The operation's count and due time travel with the target, even when its
// first attempt happened in another system.
import { anySignal } from '@yaks/fp'
import type { Clock } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'

/** How the provider answered. A deferral keeps its attempt and waits for
 * both the provider's minimum delay and the policy's backoff. */
export type Failure = {
  reason?: string
  stop?: boolean
  defer?: boolean
  after?: number
}

/** First and maximum wait in ms. Jitter spreads waits between
 * (1 - jitter) and 1 times the capped exponential delay. */
export type Backoff = { baseMs: number; capMs: number; jitter?: number }

/** A target patch can keep `attempt` whole. Nulls clear any previous error
 * and due date when the operation succeeds. */
export type Outcome<T> =
  & {
    at: string
    ms: number
    attempt: { count: number; error: string | null; next: string | null }
  }
  & (
    | { state: 'succeeded'; value: T }
    | { state: 'retry'; reason: string; delayMs: number }
    | { state: 'failed'; reason: string }
  )

/** A single cancellable call, its policy and its result on the target. */
export type Action<T> = {
  run: (signal: AbortSignal) => Promise<T>
  /** Read back the attempt saved by record. Undefined on the first call. */
  previous: { count: number; next?: string | null } | undefined
  /** Return undefined for unexpected failures. The pool reports these. */
  classify?: (error: unknown, count: number) => Failure | undefined
  tries?: number
  backoff?: Backoff
  /** Deadline in ms. The operation must honor the signal. */
  timeout?: number
  /** Cancellation hands work back without spending an attempt. */
  signal?: AbortSignal
  record: (result: Outcome<T>) => Omit<Bundle, 'entity'>
}

/** Run once, commit the outcome and schedule any retry. No outcome means
 * this call was cancelled or isn't due yet. */
export type Perform = <T>(action: Action<T>) => Promise<Outcome<T> | undefined>

type Context = {
  clock: Clock
  leaving?: AbortSignal
  wait: (count: number) => number
  tries: number
  report: (error: unknown) => void
  defer: (until: number) => void
  save: (patch: Omit<Bundle, 'entity'>) => Promise<void>
}

// Provider errors use the same retry hints as ordinary thrown errors.
export let retryOf = (err: unknown): Failure | undefined => {
  let hint = (err as { retry?: Failure } | null)?.retry
  return hint && typeof hint == 'object' ? hint : undefined
}

export let asked = (hint?: Failure): number =>
  typeof hint?.after == 'number' && hint.after > 0 ? hint.after : 0

let delay = (count: number, b: Backoff, sample: number) =>
  Math.min(b.capMs, b.baseMs * 2 ** Math.max(0, count - 1)) *
  (1 - (b.jitter ?? 0) * sample)

let stamp = (ms: number) => new Date(ms).toISOString()

// Policy is evaluated once per failed call. The target and the queue use
// the same due date even when publishing the outcome takes time.
let failure = (
  err: unknown,
  hint: Failure | undefined,
  number: number,
  tries: number,
  start: number,
  end: number,
  wait: (count: number) => number,
): Outcome<never> => {
  let count = hint?.defer ? number - 1 : number
  let error = err instanceof Error ? err.message : String(err)
  let reason = hint?.reason ?? (hint ? 'transient' : 'unexpected')
  let base = { at: stamp(end), ms: end - start, reason }
  if (hint?.stop || (!hint?.defer && count >= tries)) {
    return {
      ...base,
      state: 'failed',
      attempt: { count, error, next: null },
    }
  }
  let delayMs = Math.max(
    1,
    Math.ceil(wait(Math.max(1, count))),
    Math.ceil(asked(hint)),
  )
  return {
    ...base,
    state: 'retry',
    delayMs,
    attempt: { count, error, next: stamp(end + delayMs) },
  }
}

export let perform =
  (ctx: Context): Perform => async <T>(action: Action<T>) => {
    let { previous, timeout, backoff } = action
    let signal = action.signal && ctx.leaving
      ? anySignal([action.signal, ctx.leaving])
      : action.signal ?? ctx.leaving
    let now = () => ctx.clock.now()
    let start = now()
    let due = Date.parse(previous?.next ?? '')
    if (due > start || signal?.aborted) {
      ctx.defer(due > start ? due : start + 1)
      return
    }
    let count = (previous?.count ?? 0) + 1
    let timer = new AbortController()
    let cancel = timeout == null ? undefined : ctx.clock.after(
      Math.ceil(timeout),
      () =>
        timer.abort(new DOMException('Operation timed out', 'TimeoutError')),
    )
    let result: Outcome<T>
    try {
      let value = await action.run(
        signal ? anySignal([signal, timer.signal]) : timer.signal,
      )
      result = {
        at: stamp(now()),
        ms: now() - start,
        state: 'succeeded',
        value,
        attempt: { count, error: null, next: null },
      }
    } catch (cause) {
      if (signal?.aborted) {
        ctx.defer(now() + 1)
        return
      }
      let err = timer.signal.aborted ? timer.signal.reason : cause
      let hint = action.classify?.(err, count) ?? retryOf(err) ??
        (timer.signal.aborted ? { reason: 'timeout' } : undefined)
      if (!hint) ctx.report(err)
      result = failure(
        err,
        hint,
        count,
        action.tries ?? ctx.tries,
        start,
        now(),
        backoff ? (n) => delay(n, backoff, Math.random()) : ctx.wait,
      )
    } finally {
      cancel?.()
    }
    await ctx.save(action.record(result))
    if (result.attempt.next) ctx.defer(Date.parse(result.attempt.next))
    return result
  }
