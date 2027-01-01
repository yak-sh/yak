// A service hop can lose a request without answering or throwing. A read
// unanswered after five seconds is sent once more, and a read the runtime
// refuses inside itself is sent again on the retry pauses (`retrying`). Its
// caller owns the overall response deadline.
import { type Clock, resolvers, system, within } from '@yaks/fp'
import { jittered, opaque, retried } from '@yaks/durable-object/resets'

/** A service binding's fetch door. */
export type Bound = {
  fetch(req: Request, init?: Pick<RequestInit, 'signal'>): Promise<Response>
}

/** A read, which may be sent again: replaying a write or an upgrade can
 * repeat its act. */
export let readable = (req: Request): boolean =>
  (req.method == 'GET' || req.method == 'HEAD') && !req.headers.has('upgrade')

/** How many ms the caller of a hop still waits for its answer. */
export const TIME_LEFT = 'x-yak-time-left'

/** A door whose every request says how long its caller still waits, until
 * `end` (ms since the epoch), so the Worker behind it can give up first and
 * say what it waited on. A resend says what is left when it goes. */
export let budgeted = (
  door: Bound,
  end: number,
  time: Clock = system,
): Bound => ({
  fetch: (req, init) => {
    let headers = new Headers(req.headers)
    headers.set(TIME_LEFT, String(Math.max(0, end - time.now())))
    return door.fetch(new Request(req, { headers }), init)
  },
})

/// timeLeft(new Request('https://k/', { headers: { 'x-yak-time-left': '41000' } })) -> 41000
/// timeLeft(new Request('https://k/')) -> undefined
/** The ms the caller of `req` still waits, when its hop said ({@link budgeted}). */
export let timeLeft = (req: Request): number | undefined => {
  let ms = Number(req.headers.get(TIME_LEFT) ?? NaN)
  return Number.isFinite(ms) ? ms : undefined
}

/** Answer by a wall-clock deadline, or stop when the caller leaves. An
 * answer that arrives after either has no reader. A response that arrives
 * in time keeps its own body lifetime. */
export let answerBy = async (
  run: (signal: AbortSignal) => Promise<Response>,
  ms: number,
  expired: (elapsed: number) => Response,
  time: Clock = system,
  signal?: AbortSignal,
): Promise<Response> => {
  signal?.throwIfAborted()
  let at = time.now()
  let late = false
  let stop = new AbortController()
  let end = resolvers<Response>()
  let leave = () => {
    late = true
    end.reject(signal?.reason)
    stop.abort(signal?.reason)
  }
  let cancel = time.after(ms, () => {
    late = true
    try {
      end.resolve(expired(time.now() - at))
    } catch (error) {
      end.reject(error)
    } finally {
      stop.abort()
    }
  })
  signal?.addEventListener('abort', leave, { once: true })
  try {
    let answer = run(stop.signal).then((response) => {
      if (late) void response.body?.cancel().catch(() => {})
      return response
    })
    return await Promise.race([answer, end.promise])
  } finally {
    cancel()
    signal?.removeEventListener('abort', leave)
  }
}

/** Ends a wait no sooner than `ms` from now. A run still answering a read
 * holds the wait open with it (`retrying`). */
export type Hold = (ms: number) => void

/** Stop waiting and abort the forwarded request when its caller leaves or the
 * deadline expires. The work decides whether headers or a body end the wait;
 * `hold` may push the deadline later. */
export let before = async <T>(
  req: Request,
  ms: number,
  timeout: Error,
  run: (req: Request, hold: Hold) => Promise<T>,
  time: Clock = system,
): Promise<T> => {
  req.signal.throwIfAborted()
  let stop = new AbortController()
  let ended = resolvers<never>()
  let leave = () => ended.reject(req.signal.reason)
  let end = time.now() + ms
  let cancel = () => {}
  let arm = (): void => {
    cancel = time.after(Math.max(0, end - time.now()), () => {
      if (time.now() < end) return arm()
      ended.reject(timeout)
      stop.abort(timeout)
    })
  }
  arm()
  let hold: Hold = (more) => {
    end = Math.max(end, time.now() + more)
  }
  req.signal.addEventListener('abort', leave, { once: true })
  try {
    let signal = AbortSignal.any([req.signal, stop.signal])
    return await Promise.race([
      ended.promise,
      run(new Request(req, { signal }), hold),
    ])
  } finally {
    cancel()
    req.signal.removeEventListener('abort', leave)
  }
}

/** Send an unanswered read once more, aborting the lost hop. Writes and
 * upgrades keep their one send, because replaying one can repeat its act. */
export let resending = async (
  door: Bound,
  req: Request,
  time: Clock = system,
  patience = 5000,
): Promise<Response> => {
  if (!readable(req)) return door.fetch(req)
  let late = false, stop = new AbortController()
  let expired = resolvers<null>()
  let cancel = time.after(patience, () => {
    late = true
    expired.resolve(null)
    stop.abort()
  })
  let first = Promise.resolve().then(() => {
    let signal = AbortSignal.any([req.signal, stop.signal])
    return door.fetch(new Request(req, { signal }), { signal })
  }).then(async (answer) => {
    if (!late) return answer
    await answer.body?.cancel()
    return null
  }, (error) => {
    if (!late) throw error
    return null
  })
  let answer = await Promise.race([first, expired.promise]).finally(cancel)
  if (answer) return answer
  req.signal.throwIfAborted()
  return door.fetch(req)
}

/** Send a read again, pausing between sends (`retried`), while the runtime
 * refuses it inside itself with only a reference (`opaque`), until one answers.
 * Each refusal a resend follows goes to `report`. When the next pause, and a
 * send as long as the last one, would reach `until` (ms since the epoch), the
 * last refusal is thrown instead, so the caller does not time out on a read
 * the runtime already failed. A write keeps its one send. A refusal thrown is
 * the caller's to report. A refusal also holds the caller's wait open to
 * `until` through `hold`, so the caller's own cap does not end the resend. */
export let retrying = (
  send: (req: Request) => Promise<Response>,
  req: Request,
  time: Clock,
  until: number,
  report: (error: Error) => void,
  hold: Hold = () => {},
): Promise<Response> => {
  let last: Error
  let took = 0
  let sendOnce = () => {
    let at = time.now()
    return send(req).catch((e) => {
      took = time.now() - at
      if (opaque(e)) {
        last = e
        hold(until - time.now())
      }
      throw e
    })
  }
  return retried(sendOnce, readable(req), opaque, async (next) => {
    if (time.now() + next + took >= until) throw last
    report(last)
    await jittered(time)(next)
  })
}

type Read = (signal: AbortSignal) => Promise<Response | null>
type Answer = { primary: boolean; response: Response }

/** Give the primary read a head start. A pass starts the fallback immediately.
 * After the grace period, either route can answer even if the other fails.
 * A primary that lost may finish filling its cache while its response body
 * is discarded. */
export let readWithFallback = async (
  read: Read,
  fallback: (signal: AbortSignal) => Promise<Response>,
  grace: number,
  signal: AbortSignal,
  retain: (work: Promise<void>) => void,
  time: Clock = system,
): Promise<Answer> => {
  let first = new AbortController(), second = new AbortController()
  let ask = (stop: AbortController) => AbortSignal.any([signal, stop.signal])
  let primary = read(ask(first))
  let early = await within(
    primary.then((response) => ({ response })),
    grace,
    time,
  )
  if (early) {
    return early.response
      ? { primary: true, response: early.response }
      : { primary: false, response: await fallback(ask(second)) }
  }
  let backup = fallback(ask(second))
  let primaryAnswer = primary.then(
    (response): Answer | null => response ? { primary: true, response } : null,
    () => null,
  )
  let backupAnswer = backup.then(
    (response): Answer => ({ primary: false, response }),
    async (error) => {
      let answer = await primaryAnswer
      if (answer) return answer
      throw error
    },
  )
  let winner: Answer | undefined
  try {
    winner = await Promise.race([
      primaryAnswer.then((answer) => answer ?? backupAnswer),
      backupAnswer,
    ])
    return winner
  } finally {
    let [stop, other] = winner?.primary ? [second, backup] : [first, primary]
    stop.abort()
    retain(
      other.then((response) => response?.body?.cancel()).then(
        () => {},
        () => {},
      ),
    )
  }
}

/** Give a read one more route to an answer after its grace period. The first
 * answer wins, even if it is the original read finishing during the retry. When
 * both fail, the first one's own error is thrown, so a caller can still tell a
 * reset it may send again on. `again` is asked as each grace period ends, and
 * the second send waits for it to say yes: a caller that can tell a busy door
 * from a lost read adds nothing to the busy one's queue.
 * Cancel the other hop and discard its response if the binding still sends it. */
export let hedged = async (
  door: Bound,
  req: Request,
  grace: number,
  time: Clock = system,
  again: () => boolean = () => true,
): Promise<Response> => {
  if (!readable(req)) return door.fetch(req)
  req.signal.throwIfAborted()
  let flights: { stop: AbortController; answer: Promise<Response> }[] = []
  let send = () => {
    let stop = new AbortController()
    let signal = AbortSignal.any([req.signal, stop.signal])
    let answer = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return door.fetch(new Request(req, { signal }), { signal })
    })
    flights.push({ stop, answer })
    return answer.then((response) => ({ stop, response }))
  }
  let first = send()
  let elapsed = resolvers<null>()
  let cancel = () => {}
  let waiting = () => {
    cancel = time.after(
      grace,
      () => again() ? elapsed.resolve(null) : waiting(),
    )
  }
  waiting()
  let left = resolvers<never>()
  let leave = () => left.reject(req.signal.reason)
  req.signal.addEventListener('abort', leave, { once: true })
  let won: AbortController | undefined
  try {
    let early = await Promise.race([first, elapsed.promise, left.promise])
    let kept = early ?? await Promise.race([
      Promise.any([first, send()]).catch((e: AggregateError) => {
        throw e.errors[0]
      }),
      left.promise,
    ])
    won = kept.stop
    return kept.response
  } finally {
    cancel()
    req.signal.removeEventListener('abort', leave)
    for (let { stop, answer } of flights) {
      if (stop == won) continue
      stop.abort()
      void answer.then((r) => r.body?.cancel()).catch(() => {})
    }
  }
}
