/** Portable boundary for bounded outside-service calls and health evidence. @module */
import { type Clock, system } from '@yaks/fp'

/** Whether and how an operation may be replayed after an ambiguous failure. */
export type Replay = { kind: 'never' } | { kind: 'read' } | {
  kind: 'idempotency'
  key: string
  supported: true
}
/** Data describing a stable operation and its retry/reporting policy. */
export type Operation = {
  service: string
  name: string
  replay?: Replay
  transient?: (failure: Failure) => boolean
  attempts?: number
  attemptTimeout?: number
  totalTimeout?: number
  retryDelay?: (failure: Failure, retry: number) => number
  reportAfter?: number
  stream?: boolean
}
/** Raw response/error evidence; it is not wrapped or serialized. */
export type Failure = {
  error?: unknown
  response?: unknown
  retryAfter?: number
  cancel?: () => void | Promise<void>
}
/** Value-free outage and upstream recovery evidence. */
export type Observation =
  | {
    kind: 'attempt-failed'
    service: string
    operation: string
    at: number
    attempt: number
    transient: boolean
  }
  | {
    kind: 'upstream-recovered'
    service: string
    operation: string
    at: number
    failedAttempts: number
    outageMs: number
  }
/** Receives health evidence, never request values or response bodies. */
export type Observe = (event: Observation) => void | Promise<void>
/** Caller cancellation, time and observations for a call. */
export type Options = { signal?: AbortSignal; clock?: Clock; observe?: Observe }
/** Explicit provider evidence that an operation was not accepted. */
export class NotAccepted extends Error {
  raw: unknown
  constructor(raw: unknown) {
    super('outside call was not accepted')
    this.name = 'NotAccepted'
    this.raw = raw
  }
}
/** Terminal call failure retaining the last raw error or response. */
export class CallFailed extends Error {
  raw: unknown
  cancel?: () => void | Promise<void>
  constructor(raw: unknown, cancel?: () => void | Promise<void>) {
    super('outside call failed')
    this.name = 'CallFailed'
    this.raw = raw
    this.cancel = cancel
  }
}
/** A failed attempt with structured raw response and optional body cancellation. */
export class AttemptFailure extends Error {
  failure: Failure
  constructor(failure: Failure) {
    super('outside attempt failed')
    this.name = 'AttemptFailure'
    this.failure = failure
  }
}
let pause = (clock: Clock, ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    let cancel = clock.after(ms, () => {
      signal.removeEventListener('abort', abort)
      resolve()
    })
    let abort = () => {
      cancel()
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
let settledByAbort = <T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    let abort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    promise.then((value) => {
      signal.removeEventListener('abort', abort)
      resolve(value)
    }, (error) => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
  })

/** Call an operation with bounded retries only when its declaration permits replay. */
export let call = async <T>(
  operation: Operation,
  attempt: (signal: AbortSignal, number: number) => Promise<T>,
  options: Options = {},
): Promise<T> => {
  let clock = options.clock ?? system,
    started = clock.now(),
    controller = new AbortController()
  let callerAbort = () => controller.abort(options.signal?.reason)
  if (options.signal?.aborted) callerAbort()
  else options.signal?.addEventListener('abort', callerAbort, { once: true })
  let failures = 0, failedAt: number | undefined, last: unknown
  let replay = operation.replay ?? { kind: 'never' as const }
  let max = replay.kind == 'never' || operation.stream
    ? 1
    : Math.max(1, Math.floor(operation.attempts ?? 1))
  try {
    for (let number = 1; number <= max; number++) {
      if (controller.signal.aborted) throw controller.signal.reason
      let remaining = (operation.totalTimeout ?? Infinity) -
        (clock.now() - started)
      if (remaining <= 0) throw new CallFailed(last)
      let scoped = new AbortController(),
        abort = () => scoped.abort(controller.signal.reason)
      controller.signal.addEventListener('abort', abort, { once: true })
      let timer = clock.after(
        Math.min(operation.attemptTimeout ?? Infinity, remaining),
        () =>
          scoped.abort(
            new DOMException('outside attempt timed out', 'TimeoutError'),
          ),
      )
      try {
        let result = await settledByAbort(
          Promise.resolve().then(() => attempt(scoped.signal, number)),
          scoped.signal,
        )
        if (failures && options.observe) {
          await options.observe({
            kind: 'upstream-recovered',
            service: operation.service,
            operation: operation.name,
            at: clock.now(),
            failedAttempts: failures,
            outageMs: clock.now() - (failedAt ?? clock.now()),
          })
        }
        return result
      } catch (error) {
        if (controller.signal.aborted) throw controller.signal.reason
        if (error instanceof NotAccepted) throw error
        let failure: Failure = error instanceof AttemptFailure
          ? error.failure
          : { error: error instanceof CallFailed ? error.raw : error }
        last = failure.error ?? failure.response
        let transient = operation.transient?.(failure) ?? false
        if (transient) {
          failedAt ??= clock.now()
          failures++
        }
        if (options.observe) {
          await options.observe({
            kind: 'attempt-failed',
            service: operation.service,
            operation: operation.name,
            at: clock.now(),
            attempt: number,
            transient,
          })
        }
        let replayable = replay.kind == 'read' ||
          (replay.kind == 'idempotency' && replay.supported && !!replay.key)
        if (!transient || !replayable || number >= max) {
          throw new CallFailed(last)
        }
        try {
          await failure.cancel?.()
        } catch { /* body cancellation is best-effort */ }
        let delay = Math.max(0, operation.retryDelay?.(failure, number) ?? 0)
        if (
          clock.now() - started + delay >= (operation.totalTimeout ?? Infinity)
        ) throw new CallFailed(last)
        await pause(clock, delay, controller.signal)
      } finally {
        timer()
        controller.signal.removeEventListener('abort', abort)
      }
    }
    throw new CallFailed(last)
  } finally {
    options.signal?.removeEventListener('abort', callerAbort)
    controller.abort()
  }
}
