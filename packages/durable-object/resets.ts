// The words the runtime fails a Durable Object's work with when it resets the
// object, and which of them are ours to fix.
//
// The runtime moves an object to a new instance whenever it likes: a runtime
// update, another machine, a deploy, a failure inside its own storage or in
// starting that storage up, a lost connection to it. The instance that was
// moved fails what it had in flight, and whoever owns that work runs it again:
// a caller fetches again on a fresh stub, the runtime retries an alarm that
// failed. Cloudflare documents the move as part of an object's life, so what
// the moved instance meets is no defect. A live object that meets the words from an object it called has run
// out of retries, and that is a failure; so is a reset our own code caused: a
// storage operation over its timeout, or a kill for the CPU or memory limit.

import { after, type Clock, pause, resolvers, system } from '@yaks/fp'
import { lit, render, select } from '@yaks/sql/core'

let MOVED = [
  'Durable Object instance is no longer active',
  'Durable Object reset because',
  'Internal error in Durable Object storage',
  'Internal error while starting up Durable Object storage',
  // A connection to the object dropped. The runtime names it in words alone,
  // with no `retryable` flag: a caller meets it when the call it sent is cut
  // off, and an instance whose own storage lost its connection refuses every
  // statement in them until it is replaced.
  'Network connection lost',
]
let RESETS = [
  ...MOVED,
  'Durable Object storage operation exceeded timeout which caused object to be reset',
]
let LIMITS = /exceeded its (CPU time|memory) limit/
let STARVED = /\bSQLITE_NOMEM\b/
let OPAQUE = /^internal error; reference = [a-z0-9]+$/i
// A Worker or an object refuses in the first words, R2 in the second, after
// the name of the operation it refused.
let LOOPED =
  /^(Subrequest depth limit exceeded|\w+: The request exceeded the maximum Workers subrequest depth)/

let says = (e: unknown, words: string[]) =>
  e instanceof Error && words.some((said) => e.message.includes(said))

/**
 * The runtime moved this object to a new instance, and the work is run again
 * by whoever owns it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let gone = new Error('Connection closed: this Durable Object instance is ' +
 *   'no longer active. Reconnect or retry the request.')
 * assertEquals(moved(gone), true)
 * assertEquals(moved(new Error('Durable Object reset because its code was updated.')), true)
 * assertEquals(moved(new Error('Internal error in Durable Object storage ' +
 *   'caused object to be reset; reference = 48q6hau1fptrm6g69pk2lqqh')), true)
 * assertEquals(moved(new Error('Internal error while starting up Durable ' +
 *   'Object storage caused object to be reset; reference = k6485n9h')), true)
 * assertEquals(moved(new Error('Network connection lost.')), true)
 * assertEquals(moved(new Error('Durable Object storage operation exceeded ' +
 *   'timeout which caused object to be reset.')), false)
 * assertEquals(moved(null), false)
 * ```
 */
export let moved = (e: unknown): boolean => says(e, MOVED)

/** The slice of an object's storage that `replaced` asks. */
export type Own = {
  sql: { exec(query: string): unknown }
  transactionSync<T>(body: () => T): T
}

/**
 * Whether the runtime has moved the object off the instance this storage
 * belongs to. A moved instance refuses its own storage in the words `moved`
 * knows, a lost connection among them, but not all of it: one reset for a
 * deploy still answers a read and refuses every write (workerd's
 * `ActorSqlite::requireNotBroken`). A transaction counts as a write even when
 * its body only reads, so it asks both; the live instance answers. An
 * instance the runtime killed for its CPU or memory limit is replaced too:
 * its transactions say the kill (`killed`), which whoever met it first
 * reports, and its reads go on failing as a lost connection.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let reset = () => {
 *   throw new Error('Durable Object reset because its code was updated.')
 * }
 * let sql = { exec: () => [] }
 * let live = { sql, transactionSync: <T>(body: () => T) => body() }
 * assertEquals(replaced(live), false)
 * assertEquals(replaced({ sql, transactionSync: reset }), true)
 * assertEquals(replaced({ ...live, sql: { exec: reset } }), true)
 * let cut = () => {
 *   throw new Error('Network connection lost.')
 * }
 * assertEquals(replaced({ ...live, sql: { exec: cut } }), true)
 * let kill = () => {
 *   throw new Error("Durable Object's isolate exceeded its memory limit and was reset.")
 * }
 * assertEquals(replaced({ sql, transactionSync: kill }), true)
 * ```
 */
export let replaced = (storage: Own): boolean => vacated(storage) != null

// The cheapest statement there is: what it reads does not matter.
let PROBE = select({ cols: [lit(1)] })

// The runtime's words for the move, as this instance's storage refuses in
// them, or null while the instance is the live one.
let vacated = (storage: Own): Error | null => {
  try {
    storage.transactionSync(() => storage.sql.exec(render(PROBE).sql))
    return null
  } catch (e) {
    return moved(e) || killed(e) ? e as Error : null
  }
}

/** How often `vacating` asks whether the instance was replaced. A request
 * stranded on a reset instance waits up to this long before its caller sends
 * it to the live one, and a deploy resets every object: at 2 s, Operator tool
 * calls landing on a deploy waited 1985 and 1988 ms on the directory (bug
 * ff114abd). The look is one `SELECT 1` in this instance's own storage. */
export let LOOK = 200

/**
 * `run`'s answer, or the runtime's words once it moves the object off this
 * instance while `run` has not answered. An instance reset under a request
 * still runs it, and what the request waits on can stay unsettled after the
 * reset, so the request never answers (T-160126). Failed in the words
 * `evicted` knows, it is sent again by its caller to the instance that took
 * its place, and the work left behind here can write nothing. While `run`
 * waits, `replaced` is asked every `every` ms on `clock`.
 *
 * ```ts
 * import { assertEquals, assertRejects } from '@std/assert'
 * import { clock } from '@yaks/testing'
 * let reset = false
 * let storage = {
 *   sql: { exec: () => [] },
 *   transactionSync: <T>(body: () => T) => {
 *     if (reset) throw new Error('Durable Object reset because its code was updated.')
 *     return body()
 *   },
 * }
 * let time = clock()
 * assertEquals(await vacating(() => Promise.resolve('ok'), storage, time), 'ok')
 * let stuck = vacating(() => new Promise<never>(() => {}), storage, time)
 * await time.advance(LOOK)
 * reset = true
 * await time.advance(LOOK)
 * await assertRejects(() => stuck, Error, 'reset because its code was updated')
 * ```
 */
export let vacating = <T>(
  run: () => T,
  storage: Own,
  clock: Clock = system,
  every = LOOK,
  signal?: AbortSignal,
): T => {
  let answer = run()
  if (!(answer instanceof Promise)) return answer
  return new Promise((resolve, reject) => {
    let stop = () => {}
    let look = () => {
      stop = clock.after(every, () => {
        let gone = vacated(storage)
        if (gone) reject(gone)
        else look()
      })
    }
    look()
    let done = () => {
      stop()
      signal?.removeEventListener('abort', done)
    }
    signal?.addEventListener('abort', done, { once: true })
    void answer.then(resolve, reject).finally(done)
  }) as T
}

/**
 * The object was reset under a request, and the runtime's guidance is to fetch
 * again: its own `retryable` flag on the error, or, on an older runtime, its
 * words.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(evicted(Object.assign(new Error('reset'), { retryable: true })), true)
 * assertEquals(evicted(new Error('Durable Object storage operation exceeded ' +
 *   'timeout which caused object to be reset.')), true)
 * assertEquals(evicted(new Error('boot failed')), false)
 * assertEquals(evicted(null), false)
 * ```
 */
export let evicted = (e: unknown): boolean =>
  e instanceof Error &&
  (('retryable' in e && e.retryable === true) || says(e, RESETS))

/** A request dropped by an overloaded object before it could serve it. */
export let overloaded = (e: unknown): e is Error =>
  e instanceof Error &&
  (('overloaded' in e && e.overloaded === true) ||
    e.message.includes(
      'Durable Object is overloaded. Requests queued for too long.',
    ))

/**
 * The runtime reset the object under the call (`evicted`), or dropped the call
 * from its queue (`overloaded`), in its flags or its words. A read, or a call
 * carrying one idempotency key the object spends (door.ts `resending`), is
 * sent again on it; a write with no key only on `untouched`. `retried` paces
 * an overloaded object's resends apart (`backoff.crowded`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(unserved(new Error('Network connection lost.')), true)
 * assertEquals(unserved(Object.assign(new Error('x'), { overloaded: true })), true)
 * assertEquals(unserved(new Error('boot failed')), false)
 * ```
 */
export let unserved = (e: unknown): boolean => evicted(e) || overloaded(e)

let flag = (e: Error, name: string) =>
  name in e && (e as unknown as Record<string, unknown>)[name] === true

/**
 * The runtime itself says the object never ran the call: its own `overloaded`
 * or `retryable` flag, on an error the object's code did not throw. The words
 * show nothing, and neither does a flag on an error marked `remote`: an
 * object that met an overloaded or reset object it called, and rethrew what
 * it met, ran the call up to there, and may have written. The runtime gives
 * an object's own uncaught error to its caller with the message intact and
 * `remote` set. So this, never `unserved`, is what sends a write with no
 * idempotency key again.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let words = 'Durable Object is overloaded. Requests queued for too long.'
 * assertEquals(untouched(Object.assign(new Error(words), { overloaded: true })), true)
 * assertEquals(untouched(Object.assign(new Error('reset'), { retryable: true })), true)
 * assertEquals(untouched(new Error(words)), false)
 * assertEquals(untouched(Object.assign(new Error(words), { overloaded: true, remote: true })), false)
 * assertEquals(untouched(new Error('Network connection lost.')), false)
 * ```
 */
export let untouched = (e: unknown): boolean =>
  e instanceof Error && !flag(e, 'remote') &&
  (flag(e, 'overloaded') || flag(e, 'retryable'))

/**
 * The runtime killed the object for its limits. Its own code never sees the
 * kill, and the retry may well answer, so whoever sees these words reports
 * them before anything retries, or nothing ever would (M-37965).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(killed(new Error('Durable Object exceeded its CPU time limit and was reset.')), true)
 * assertEquals(killed(new Error('boot failed')), false)
 * ```
 */
export let killed = (e: unknown): boolean =>
  e instanceof Error && LIMITS.test(e.message)

// Who hears of a kill a statement met.
let strikes = new Set<(error: Error) => void>()

/** Has `hear` told of each kill for its limits an object's own statement
 * meets (./sql.ts), as it is met: the code that ran the statement may answer
 * the failure itself, and then no report says what the isolate held (bug
 * 00881102). Answers what stops it. */
export let striking = (hear: (error: Error) => void): () => void => {
  strikes.add(hear)
  return () => void strikes.delete(hear)
}

/** Tell those {@link striking} of `e`, where it is a kill. */
export let struck = (e: unknown): void => {
  if (killed(e)) { for (let hear of strikes) hear(e as Error) }
}

/** What an object restarts itself with when a call its start waits on never
 * answers. A caller sends its call again on these words (`evicted`), to an
 * instance that asks afresh. */
export let STALLED = 'Durable Object reset because its start stalled'

/**
 * The object gave up on its own start (`STALLED`). What the stalled instance
 * sends can be stuck too, its report included, so whoever called it reports
 * these words before trying again.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals([stalled(new Error(STALLED)), evicted(new Error(STALLED))], [true, true])
 * assertEquals(stalled(new Error('Network connection lost.')), false)
 * ```
 */
export let stalled = (e: unknown): boolean => says(e, [STALLED])

/** A wait that moves with a call's progress: it calls `wait` with the ms the
 * call has from now, and with none while the call waits on something else. */
export type Renewing = (wait: (ms?: number) => void) => void

/** How long each named call may take, in ms. `answer` may be worked out from
 * the call's arguments, so a large write is given longer than a small one, a
 * write of a stream has a wait for each chunk ({@link Renewing}), and a call it
 * gives nothing has no limit. `body` bounds the calls made on what
 * a call answers, such as reading a stored object's bytes, told the answer. A
 * name there that holds a stream bounds each read of it, not the whole.
 * A call with only a `body` answers as it did, at once where it did: a bucket
 * hands over an upload under way without asking anything, and each part sent
 * on it is a call of its own.
 * `hedged` says callers ask again beside a call still unanswered and take
 * whichever answers first, as `loadObject` does. */
export type Waits = Record<
  string,
  number | {
    answer?: number | ((...args: unknown[]) => number | Renewing | undefined)
    body?: (answer: { size?: number }) => Waits
    hedged?: boolean
  }
>

type Limit = Exclude<Waits[string], number>

/** Hears a call that ran out its wait: its name, its first argument, and the
 * error it fails with once this is done. */
export type Lapse = (
  call: string,
  key: unknown,
  error: Error,
) => void | Promise<void>

/** `source`, whose every read brings a chunk or the end within `ms`, or `lapse`
 * hears it and the stream then fails with the same error. The wait runs only
 * while a read is out, so neither a long stream that keeps arriving nor a
 * reader slow to ask again is cut. */
let paced = (
  source: ReadableStream<unknown>,
  ms: number,
  clock: Clock,
  lapse: (error: Error) => void | Promise<void>,
  failure: () => Error,
): ReadableStream<unknown> => {
  let reader: ReadableStreamDefaultReader<unknown> | undefined
  let due = resolvers<void>(), over = false, rest = () => {}
  let cancel = (reason: unknown) => {
    over = true
    rest()
    return reader ? reader.cancel(reason) : source.cancel(reason)
  }
  return new ReadableStream({
    // Followed from here, in the async context of whoever asked for the
    // stream: a later read can run in another's, which files no report.
    start: (controller) => {
      due.promise.then(async () => {
        let error = failure()
        await lapse(error)
        if (over) return
        controller.error(error)
        await cancel(error)
      }).catch(() => {})
    },
    pull: async (controller) => {
      reader ??= source.getReader()
      rest = clock.after(ms, due.resolve)
      try {
        let got = await reader.read()
        if (over) return
        if (got.done) controller.close()
        else controller.enqueue(got.value)
      } finally {
        rest()
      }
    },
    cancel,
  }, { highWaterMark: 0 })
}

/**
 * Every method of `target` named in `waits` answers within its wait or fails:
 * `lapse` hears the call, its first argument and the error the call fails with
 * once `lapse` is done, in the async context of the caller, so a report it
 * files carries the caller's tags. A Durable Object's `lapse` resets it, so the
 * error is `STALLED` unless a host with no object to reset says its own
 * (`failure`, told the call). A bucket can answer a
 * read and never send its bytes, so the calls on an answer are bounded too,
 * under the key that was read, and so is each read of a stream it holds
 * ({@link paced}). Where a call is `hedged`, a sibling for the
 * same key that answers after this call began means its caller already has the
 * answer, so the stray call is left pending and no reset follows. Any other
 * call has a caller of its own still waiting, whatever its siblings did. A
 * method with no wait, and a value that is neither a function nor a stream,
 * pass through unchanged.
 */
export let fenced = <T extends object>(
  target: T,
  waits: Waits,
  clock: Clock,
  lapse: Lapse,
  failure: (call: string) => Error = () => new Error(STALLED),
): T => {
  let answered = new Map<string, number>()
  let note = (key: string) => {
    let now = clock.now()
    if (answered.size >= 256) {
      for (let [k, at] of answered) if (now - at > 60_000) answered.delete(k)
    }
    answered.set(key, now)
  }
  // `read` is the call whose answer `target` is, and the key it was asked for.
  let fence = <T extends object>(
    target: T,
    waits: Waits,
    read?: { call: string; key: unknown; hedged: boolean },
  ): T => {
    let streams = new WeakMap<object, ReadableStream<unknown>>()
    return new Proxy(target, {
      get(binding, name) {
        let value: unknown = Reflect.get(binding, name, binding)
        let wait = typeof name == 'string' && Object.hasOwn(waits, name)
          ? waits[name]
          : undefined
        if (value instanceof ReadableStream && typeof wait == 'number') {
          let stream = streams.get(value)
          if (!stream) {
            let call = read ? `${read.call} ${String(name)}` : String(name)
            stream = paced(
              value,
              wait,
              clock,
              (error) => lapse(call, read?.key, error),
              () => failure(call),
            )
            streams.set(value, stream)
          }
          return stream
        }
        if (typeof value != 'function') return value
        let method = value as (...args: unknown[]) => unknown
        if (wait == null) return method.bind(binding)
        let { answer, body, hedged = read?.hedged ?? false } =
          typeof wait == 'number' ? { answer: wait } as Limit : wait
        let call = read ? `${read.call} ${String(name)}` : String(name)
        return (...args: unknown[]) => {
          let ms = typeof answer == 'function' ? answer(...args) : answer
          let of = read ? read.key : args[0]
          let answers = (value: unknown) =>
            body && value && typeof value == 'object'
              ? fence(value, body(value), { call, key: of, hedged })
              : value
          if (ms == null) return after(method.apply(binding, args), answers)
          let key = `${call} ${String(of)}`
          let started = clock.now()
          return new Promise((ok, fail) => {
            let cancel = () => {}, over = false
            let end = () => {
              over = true
              cancel()
            }
            // Followed as a promise: a `then` runs in its caller's async
            // context, which a clock's own callback need not.
            new Promise<void>((due) => {
              let wait = (ms?: number) => {
                if (over) return
                cancel()
                cancel = ms == null ? () => {} : clock.after(ms, () => {
                  over = true
                  due()
                })
              }
              if (typeof ms == 'number') wait(ms)
              else ms(wait)
            }).then(async () => {
              if (hedged && (answered.get(key) ?? -Infinity) > started) return
              let error = failure(call)
              await lapse(call, of, error)
              throw error
            }).catch(fail)
            new Promise((held) => held(method.apply(binding, args))).then(
              (value) => {
                end()
                if (hedged) note(key)
                ok(answers(value))
              },
              (error) => {
                end()
                fail(error)
              },
            )
          })
        }
      },
    })
  }
  return fence(target, waits)
}

/**
 * The object's SQLite refused a statement for memory. The engine also says
 * this when a statement's program passes its step limit, which no wait cures,
 * so it is reported and never sent again.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(starved(new Error('out of memory: SQLITE_NOMEM')), true)
 * assertEquals(starved(new Error('boot failed')), false)
 * ```
 */
export let starved = (e: unknown): boolean =>
  e instanceof Error && STARVED.test(e.message)

/**
 * The runtime failed inside itself and names no cause, only a reference for
 * Cloudflare to look up. The work is tried again; a failure that persists
 * through the retries is reported.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(opaque(new Error('internal error; reference = h1h5n5h0ltksfc1hb4h8qkit')), true)
 * assertEquals(opaque(new Error('get: internal error; reference = abc')), false)
 * assertEquals(opaque('internal error; reference = abc'), false)
 * ```
 */
export let opaque = (e: unknown): e is Error =>
  e instanceof Error && OPAQUE.test(e.message)

/**
 * The runtime refused a call as too deep. An object makes every call at the
 * depth of its newest event still running, not of the work that makes it, or
 * of its newest event where all have returned (workerd io-context.c++,
 * `getIncomingRequestForIoChannels`). So the object's own
 * work, an alarm's effect run, inherits the depth of whatever request is in
 * flight beside it. When that request is one the object's own earlier call
 * sent back into it, each step of a chain goes one round deeper. Tried again
 * from a later alarm, with that request gone, the call is made at the
 * object's own depth.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(looped(new Error('Subrequest depth limit exceeded. This request looped back into the Workers runtime too many times.')), true)
 * assertEquals(looped(new Error('put: The request exceeded the maximum Workers subrequest depth. (10034)')), true)
 * assertEquals(looped(new Error('boot failed')), false)
 * ```
 */
export let looped = (e: unknown): boolean =>
  e instanceof Error && LOOPED.test(e.message)

/** How long a call refused as too deep ({@link looped}) waits before it is
 * tried again: until the request whose depth it took has ended, which is the
 * object's next alarm or so. */
export let LOOPED_WAIT = 5_000

/** A caller's streaks of refused calls (`refusals`): `answered` ends a
 * key's, `refused` answers the failure to report now, or null. */
export type Refusals = {
  answered: (key: string) => void
  refused: (key: string, error: unknown, now: number) => unknown
}

/** What a refused call is, in the words its log line and report say:
 * `wake yak-meter`, `its firing`, `the next tick`. */
export type Refused = {
  what: (key: string) => string
  act: string
  next: string
}

/**
 * What a caller does with each call the runtime refused in its own opaque
 * words (`opaque`), keyed by what it called: the failure to report now, or
 * null for one that waits. The runtime refuses so for seconds to a minute
 * while it moves what is called, and the caller tries again on its own (the
 * next tick, the next draw): so it is a line in the log until the key has
 * been refused for `stuck` ms, and then reported once, with the failure as
 * its cause. Any other failure is reported at once. A streak is this
 * isolate's, held in memory; a call that answers ends its key's.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let warn = console.warn
 * console.warn = () => {}
 * let r = refusals(60_000, { what: (k) => `wake ${k}`, act: 'its firing', next: 'the next tick' })
 * let refused = new Error('internal error; reference = abc')
 * assertEquals(r.refused('meter', refused, 0), null)
 * assertEquals((r.refused('meter', refused, 60_000) as Error).message,
 *   'wake meter: the runtime has refused its firing since 1970-01-01T00:00:00.000Z')
 * assertEquals(r.refused('meter', refused, 120_000), null)
 * let other = new Error('boom')
 * assertEquals(r.refused('meter', other, 0), other)
 * console.warn = warn
 * ```
 */
export let refusals = (stuck: number, say: Refused): Refusals => {
  let streaks = new Map<string, { since: number; told: boolean }>()
  return {
    answered: (key: string) => void streaks.delete(key),
    refused: (key: string, error: unknown, now: number): unknown => {
      if (!opaque(error)) return error
      let streak = streaks.get(key) ?? { since: now, told: false }
      streaks.set(key, streak)
      let since = new Date(streak.since).toISOString()
      if (streak.told || now - streak.since < stuck) {
        console.warn(
          `${say.what(key)}: refused since ${since}: ${error.message}; ` +
            `${say.next} tries again`,
        )
        return null
      }
      streak.told = true
      return new Error(
        `${say.what(key)}: the runtime has refused ${say.act} since ${since}`,
        { cause: error },
      )
    },
  }
}

// The pauses before a replayable call is sent again, one per resend, backing
// off as Cloudflare's guidance for a Durable Object's retryable errors has
// it. An object restarts for each newer deploy that reaches it, and each
// restart fails what it had in flight: a call cut off by one deploy's restart
// can have its retry cut off by the next one's when two land seconds apart.
// While the runtime moves an object it can refuse calls into it with its own
// internal error for ten to twenty seconds, so the pauses together outlast
// that: a read waits for the object rather than failing a person's page or
// leaving a store out of an answer. Only a call that keeps failing spends
// them.
//
// An object that dropped a call from its queue (`overloaded`) is busy, or
// stalled for seconds with its queue filling (the directory froze for 14 s on
// 2026-11-26, bug dbe06394), so its resends start a second apart and spread
// out, `crowded`: each adds one call to the queue it refused, not five, and
// together they outlast such a stall.
export let backoff: { pauses: number[]; crowded: number[] } = {
  pauses: [100, 500, 2000, 5000, 15000],
  crowded: [1000, 3000, 8000],
}

/** How `retried` waits out a pause: half of it or more, so calls that failed
 * together do not return together, on `clock` (the runtime's by default;
 * @yaks/fp `pause`). */
export let jittered = (clock: Clock = system) => (ms: number): Promise<void> =>
  pause(ms / 2 + Math.random() * ms / 2, clock)

/**
 * Send one replayable call again while it fails in words `retry` knows,
 * pausing before each resend, once per `backoff` pause (`crowded` after an
 * `overloaded` refusal), as `wait` waits one
 * (`jittered` on the runtime's clock by default; a test hands its own). The
 * last failure propagates unchanged.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let sends = 0
 * let send = () => {
 *   if (++sends < 3) throw new Error('Network connection lost.')
 *   return 'answered'
 * }
 * let paused: number[] = []
 * let wait = (ms: number) => Promise.resolve(void paused.push(ms))
 * assertEquals(await retried(send, true, evicted, wait), 'answered')
 * assertEquals(paused, [100, 500])
 * assertEquals(sends, 3)
 * let crowded = Object.assign(new Error('queued too long'), { overloaded: true })
 * let refused = 0
 * let busy = () => {
 *   if (++refused < 3) throw crowded
 *   return 'answered'
 * }
 * paused = []
 * assertEquals(await retried(busy, true, unserved, wait), 'answered')
 * assertEquals(paused, [1000, 3000])
 * ```
 */
export let retried = async <T>(
  send: () => T | Promise<T>,
  replayable = true,
  retry: (error: unknown) => boolean = evicted,
  wait: (ms: number) => Promise<void> = jittered(),
): Promise<T> => {
  for (let sent = 0;; sent++) {
    try {
      return await send()
    } catch (e) {
      let pause = (overloaded(e) ? backoff.crowded : backoff.pauses)[sent]
      if (!retry(e) || !replayable || pause == null) throw e
      await wait(pause)
    }
  }
}

/**
 * `bindings` with each binding named in `waits` fenced as `fenced` fences it,
 * read live: a binding set on `bindings` after this call is fenced when it is
 * read, so nothing is copied and a swapped-in binding is not missed. `failure`
 * is told the call with its binding's name before it.
 */
export let fencedBindings = <B extends object>(
  bindings: B,
  waits: Record<string, Waits>,
  clock: Clock,
  lapse: (binding: string) => Lapse,
  failure?: (call: string) => Error,
): B => {
  let made = new WeakMap<object, object>()
  return new Proxy(bindings, {
    get(target, name) {
      let value: unknown = Reflect.get(target, name, target)
      if (
        typeof name != 'string' || !Object.hasOwn(waits, name) ||
        value == null || typeof value != 'object'
      ) return value
      let live = made.get(value)
      if (live == null) {
        live = fenced(
          value,
          waits[name],
          clock,
          lapse(name),
          failure && ((call) => failure(`${name}.${call}`)),
        )
        made.set(value, live)
      }
      return live
    },
  })
}
