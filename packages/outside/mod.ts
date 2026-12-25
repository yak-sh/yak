/** Portable boundary for bounded outside-service calls and health evidence. @module */
import { type Clock, system } from '@yaks/fp'

/** Whether and how an operation may be replayed after an ambiguous failure: a
 * `read` changes nothing, an `idempotent` write leaves the same state however
 * often it is sent (a PUT of the whole value, a DELETE by name), and an
 * `idempotency` key has the provider take the write once. */
export type Replay = { kind: 'never' } | { kind: 'read' } | {
  kind: 'idempotent'
} | {
  kind: 'idempotency'
  key: string
  supported: true
}
/** How long an operation that names no `reportAfter` may keep failing. */
export let REPORT_AFTER: number = 15 * 60_000
/** Data describing a stable operation and its retry/reporting policy. */
export type Operation = {
  service: string
  name: string
  replay?: Replay
  transient?: (failure: Failure) => boolean
  attempts?: number
  attemptTimeout?: number
  totalTimeout?: number
  /** how long to wait before attempt `retry + 1`, none by default; undefined
   * ends the call there, as when the service names a wait too long to take */
  retryDelay?: (failure: Failure, retry: number) => number | undefined
  /** how long it may keep failing, with no answer between, before the failure
   * is a bug: {@link REPORT_AFTER} by default */
  reportAfter?: number
  /** which of several independent upstreams it asks, such as an account: an
   * opaque name, stable between calls, that holds no value of a request */
  scope?: string
  stream?: boolean
}
/** Raw response/error evidence; it is not wrapped or serialized. */
export type Failure = {
  error?: unknown
  response?: unknown
  /** the HTTP status it answered, where `response` is not a `Response` */
  status?: number
  retryAfter?: number
  cancel?: () => void | Promise<void>
}
/** Value-free evidence of an upstream's health: an attempt that failed, or a
 * call it answered. Every answered call says so, since the failure it ends may
 * have been met by another call, in another process. */
export type Observation =
  & {
    service: string
    operation: string
    scope?: string
    at: number
    reportAfter: number
  }
  & (
    | ({ kind: 'attempt-failed'; attempt: number; transient: boolean } & Answer)
    | { kind: 'answered' }
  )
/** What a service said of an attempt it failed: the HTTP status, and its own
 * id for the request, which is what to quote when asking the service why. */
export type Answer = { status?: number; request?: string }
/** Receives health evidence, never request values or response bodies. A call
 * neither waits for it nor fails by it. */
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
  /** its attempts were transient and an observer was told of each, so a
   * reporter that meets this error has nothing to add. It is then named
   * `Unanswered`, which a door answers 503 (@yaks/graph `status`). */
  counted: boolean
  constructor(
    raw: unknown,
    { cancel, counted = false, message = 'outside call failed' }: {
      cancel?: () => void | Promise<void>
      counted?: boolean
      message?: string
    } = {},
  ) {
    super(message, { cause: raw })
    this.name = counted ? 'Unanswered' : 'CallFailed'
    this.raw = raw
    this.cancel = cancel
    this.counted = counted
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
// The headers a service names its own id for a request in, and what an id looks
// like: anything else in one may be words, so it is left out.
let IDS = ['x-request-id', 'request-id', 'cf-ray']
let ID = /^(?=.*\d)[\w-]{8,64}$/
/** What a failure's answer says of itself, with nothing of the request.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let headers = { 'x-request-id': 'req_0123456789', 'set-cookie': 'a=b' }
 * let response = new Response('words', { status: 503, headers })
 * equal(answerOf({ response }), { status: 503, request: 'req_0123456789' })
 * equal(answerOf({ error: new Error('reset') }), {})
 * ```
 */
export let answerOf = ({ response, status }: Failure): Answer => {
  let said = response instanceof Response ? response : undefined
  let code = status ?? said?.status
  let request = IDS.map((name) => said?.headers.get(name))
    .find((id) => id && ID.test(id))
  return {
    ...code == null ? {} : { status: code },
    ...request ? { request } : {},
  }
}
/** Whether an observer has heard of `error` already, from a call beneath. */
export let heard = (error: unknown): boolean =>
  error instanceof Error && 'counted' in error && error.counted === true

/** The provider's own error or response out of a {@link CallFailed}, for a
 * client that throws it on unchanged; any other error as it is. An error whose
 * attempts were counted is marked `counted`, so neither a reporter nor a call
 * around this one counts it again.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let down = new Error('503')
 * let failed = await call(
 *   { service: 'catalog', name: 'lookup', transient: () => true },
 *   () => Promise.reject(down),
 *   { observe: () => {} },
 * ).catch(original)
 * equal([failed === down, 'counted' in down], [true, true])
 * ```
 */
export let original = (error: unknown): unknown => {
  if (!(error instanceof CallFailed)) return error
  let { raw, counted } = error
  return counted && raw instanceof Error ? Object.assign(raw, { counted }) : raw
}
let waited = (clock: Clock, ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    // A clock may call back before `after` returns.
    let cancel = () => {}
    let abort = () => {
      cancel()
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    cancel = clock.after(ms, () => {
      signal.removeEventListener('abort', abort)
      resolve()
    })
  })
// A clock with a pause of its own passes a retry's wait its own way.
let pause = (clock: Clock, ms: number, signal: AbortSignal): Promise<void> =>
  clock.pause
    ? settledByAbort(clock.pause(ms), signal)
    : waited(clock, ms, signal)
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

/** {@link call} for a client whose callers read the service's own failures: the
 * last error is thrown as {@link original} gives it, or the last response is
 * answered, so a `T` whose attempts fail with a response includes one. A
 * response an observer counted is thrown in its {@link CallFailed} instead,
 * since a response cannot be marked. What a {@link NotAccepted} holds is
 * thrown. */
export let asked = async <T>(
  operation: Operation,
  attempt: (signal: AbortSignal, number: number) => Promise<T>,
  options: Options = {},
): Promise<T> => {
  try {
    return await call(operation, attempt, options)
  } catch (e) {
    if (e instanceof NotAccepted) throw e.raw
    if (!(e instanceof CallFailed && e.raw instanceof Response)) {
      throw original(e)
    }
    if (!e.counted) return e.raw as T
    throw new CallFailed(e.raw, {
      cancel: e.cancel,
      counted: true,
      message:
        `${operation.service} answered ${e.raw.status} to ${operation.name}`,
    })
  }
}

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
  let last: Failure = {}, transient = false
  let ended = () =>
    new CallFailed(last.error ?? last.response, {
      cancel: last.cancel,
      counted: transient && (!!options.observe || heard(last.error)),
      message: `${operation.service} failed ${operation.name}`,
    })
  let named = {
    service: operation.service,
    operation: operation.name,
    ...operation.scope == null ? {} : { scope: operation.scope },
    reportAfter: operation.reportAfter ?? REPORT_AFTER,
  }
  // The observer answers for its own failures: a call reports none of them,
  // since the reporter may be what is failing.
  let tell = (event: Observation) => {
    try {
      void Promise.resolve(options.observe?.(event)).catch(() => {})
    } catch { /* as above */ }
  }
  let replay = operation.replay ?? { kind: 'never' as const }
  let max = replay.kind == 'never' || operation.stream
    ? 1
    : Math.max(1, Math.floor(operation.attempts ?? 1))
  try {
    for (let number = 1; number <= max; number++) {
      if (controller.signal.aborted) throw controller.signal.reason
      let remaining = (operation.totalTimeout ?? Infinity) -
        (clock.now() - started)
      if (remaining <= 0) throw ended()
      let scoped = new AbortController(),
        abort = () => scoped.abort(controller.signal.reason)
      controller.signal.addEventListener('abort', abort, { once: true })
      let limit = Math.min(operation.attemptTimeout ?? Infinity, remaining)
      let timer = limit == Infinity ? undefined : clock.after(
        limit,
        () =>
          scoped.abort(
            new DOMException('outside attempt timed out', 'TimeoutError'),
          ),
      )
      try {
        let result = await settledByAbort(
          new Promise<T>((done) => done(attempt(scoped.signal, number))),
          scoped.signal,
        )
        tell({ kind: 'answered', ...named, at: clock.now() })
        return result
      } catch (error) {
        if (controller.signal.aborted) throw controller.signal.reason
        if (error instanceof NotAccepted) throw error
        let failure: Failure = error instanceof AttemptFailure
          ? error.failure
          : { error: error instanceof CallFailed ? error.raw : error }
        last = failure
        transient = operation.transient?.(failure) ?? false
        if (!heard(failure.error)) {
          tell({
            kind: 'attempt-failed',
            ...named,
            at: clock.now(),
            attempt: number,
            transient,
            ...answerOf(failure),
          })
        }
        let replayable = replay.kind == 'read' || replay.kind == 'idempotent' ||
          (replay.kind == 'idempotency' && replay.supported && !!replay.key)
        if (!transient || !replayable || number >= max) {
          throw ended()
        }
        let asked = operation.retryDelay
          ? operation.retryDelay(failure, number)
          : 0
        if (asked == null) throw ended()
        let delay = Math.max(0, asked)
        if (
          clock.now() - started + delay >= (operation.totalTimeout ?? Infinity)
        ) throw ended()
        // Released only once it is replayed: a call that ends here hands its
        // last response to the caller, body and all.
        try {
          await failure.cancel?.()
        } catch { /* body cancellation is best-effort */ }
        if (delay) await pause(clock, delay, controller.signal)
      } finally {
        timer?.()
        controller.signal.removeEventListener('abort', abort)
      }
    }
    throw ended()
  } finally {
    options.signal?.removeEventListener('abort', callerAbort)
    controller.abort()
  }
}
