// Runtime retention for tracker delivery and its bounded repeat windows.
import { type Bindings, defect, entered, within } from './defects.ts'
import { instrument as tracked } from '@yaks/tracker/instrument'
import { disconnected, origin } from '@yaks/tracker/report'
import type { Clock } from '@yaks/fp'
import { census } from '@yaks/fp/census'
import type { WindowClock } from '@yaks/tracker/report'
import { learn, restarting } from './worker-version.ts'
import {
  type Own,
  replaced,
  striking,
  vacating,
} from '@yaks/durable-object/resets'
import { bounded, type Report } from '@yaks/durable-object/ceiling'
import { ended, running } from '@yaks/durable-object/object'
import { tagged, type Wait, watching } from './waits.ts'
import { timeLeft } from './fetch.ts'

/** What a request waiting on an app's store waits as (`doorOf`), with what it
 * asked: `<store> <path>`. */
export let STORE_WAIT = 'store_wait'

/** The fault a store that did not answer in time is filed under, whichever
 * caller waited on it: a stalled store is one bug, not one for each door
 * that met it. */
export let STORE_TIMEOUT = 'store graph timeout'

/** The fault a directory request held a second or more is filed under: the
 * directory is one object every request of the platform waits on, so a
 * second there is a second for whoever asked (graph.ts `#slow`). */
export let DIRECTORY_STALL = 'directory stall'

/// stalledOn([{ name: 'store_wait', ms: 9787, what: 'ashcombe/ancestry /storage' }], 10000) -> 'ashcombe/ancestry'
/// stalledOn([{ name: 'preview_target', ms: 9944 }, { name: 'store_wait', ms: 580 }], 10000) -> undefined
/// stalledOn([{ name: 'store_wait', ms: 584, what: 'yourname/recipes /query' }], 20000) -> undefined
/// stalledOn([], 10000) -> undefined
/// stalledOn([{ name: 'store_wait', ms: 0, what: 'checks/printbound /apply' }], 0) -> undefined
/** The store a request that ran out of time stalled on: every wait it has
 * pending is an app store's, and that store has held most of the request's
 * `elapsed` ms, and at least {@link HELD}. A store asked late, after the
 * request spent its time elsewhere (a directory moving with a deploy, or a
 * caller that sent it with no time left), is not what held it. */
export let stalledOn = (waits: Wait[], elapsed: number): string | undefined =>
  waits.length &&
    waits.every(({ name, ms }) =>
      name == STORE_WAIT && ms >= HELD && ms * 2 >= elapsed
    )
    ? waits[0].what?.split(' ')[0] ?? 'unknown'
    : undefined

/** The least a wait holds a request before the request's timeout is that
 * wait's stall. A request whose caller sent it with under its margin left
 * times out at once, standing on whatever it had just begun (bug 73244693,
 * 2026-12-17 15:28 UTC: an app's write arrived after a 17 s read had spent
 * its time, and its 0 ms directory turn was filed as the directory's stall). */
export const HELD = 1000

/** The fault a request is filed under when its event loop was held: a wait
 * for the next turn (`*_turn_wait`, a setImmediate) that took a second or
 * more and most of the request's time. A turn waits on nothing but the loop,
 * so what held it was synchronous work in the isolate, never the directory or
 * a store it went on to ask (bug a3aabb6b, 2026-12-20 04:30 UTC: a 16 s
 * `directory_batch_turn_wait` filed as a plain request timeout). */
export let LOOP_HELD = 'loop held'

/// loopHeld([], [{ name: 'directory_batch_turn_wait', ms: 16183 }, { name: 'copy_wait', ms: 2265 }], 20000) -> { name: 'directory_batch_turn_wait', ms: 16183 }
/// loopHeld([{ name: 'fence_turn_wait', ms: 12000 }], [], 20000) -> { name: 'fence_turn_wait', ms: 12000 }
/// loopHeld([], [{ name: 'directory_batch_turn_wait', ms: 0 }], 20000) -> undefined
/// loopHeld([], [{ name: 'directory_batch_turn_wait', ms: 4000 }], 20000) -> undefined
/// loopHeld([{ name: 'directory_wait', ms: 19000 }], [], 20000) -> undefined
/// loopHeld([], [], 0) -> undefined
/** The turn wait, pending or finished, that held a request which ran out of
 * time: at least {@link HELD} and most of its `elapsed` ms. */
export let loopHeld = (
  waits: Wait[],
  waited: Wait[],
  elapsed: number,
): Wait | undefined =>
  [...waits, ...waited]
    .filter(({ name, ms }) =>
      name.endsWith(TURN_WAIT) && ms >= HELD && ms * 2 >= elapsed
    )
    .map(({ name, ms }) => ({ name, ms }))
    .sort((a, b) => b.ms - a.ms)[0]

let TURN_WAIT = '_turn_wait'

/// directoryStalled([{ name: 'directory_batch_send_wait', ms: 19991 }, { name: 'directory_wait', ms: 19741, what: 'yak/platform /query' }], 20000) -> true
/// directoryStalled([{ name: 'directory_wait', ms: 900 }], 20000) -> false
/// directoryStalled([{ name: 'directory_wait', ms: 19000 }, { name: 'vault_wait', ms: 19000 }], 20000) -> false
/// directoryStalled([], 20000) -> false
/// directoryStalled([{ name: 'directory_batch_turn_wait', ms: 19000 }], 20000) -> false
/// directoryStalled([{ name: 'directory_batch_turn_wait', ms: 0 }, { name: 'directory_wait', ms: 19000 }], 20000) -> true
/// directoryStalled([{ name: 'directory_batch_turn_wait', ms: 0 }], 0) -> false
/** Whether a request that ran out of time stood only on the directory, which
 * held it most of its `elapsed` ms and at least {@link HELD}: the directory's
 * stall, filed under {@link DIRECTORY_STALL} with the directory's own reports
 * of it, never as the request's own timeout. */
export let directoryStalled = (waits: Wait[], elapsed: number): boolean => {
  // A turn wait waits on the loop, not the directory (`loopHeld`).
  let asked = waits.filter(({ name }) => !name.endsWith(TURN_WAIT))
  let most = Math.max(0, ...asked.map(({ ms }) => ms))
  return asked.length > 0 &&
    asked.every(({ name }) => name.startsWith('directory_')) &&
    most >= HELD && most * 2 >= elapsed
}

/** How long before its caller gives up a request answers that it timed out:
 * a second, or a quarter of what the caller still waits when that is less.
 * A write an app sent with a second to spare runs in the time it has, rather
 * than being answered 504 before it starts (bug a90e7ad7). */
let MARGIN = 1_000
let margin = (left: number) => Math.min(MARGIN, Math.round(left / 4))

let timer = (retain: Retain): WindowClock => ({
  now: Date.now,
  after: (ms: number, run: () => Promise<void>) => {
    let resolve: () => void
    let pending = new Promise<void>((done) => resolve = done)
    let firing = false
    let timer = setTimeout(() => {
      firing = true
      void run().finally(resolve)
    }, ms)
    retain(pending)
    return () => {
      clearTimeout(timer)
      if (!firing) resolve()
    }
  },
})

/** Retain background reports in the host's current invocation. */
export type Retain = (pending: Promise<void>) => void

type Observed = Bindings & { CLOCK?: Clock }
type Deploy = Parameters<typeof learn>[2]
type Env = Observed & { STORE_RELEASE_OWNER?: Deploy }

// A Durable Object's state, when the invocation is one of its own.
let own = (state: unknown): state is { storage: Own } =>
  typeof (state as { storage?: Own } | undefined)?.storage?.transactionSync ==
    'function'

/** What the isolate runs, as a kill's report tells it: each object's work by
 * how long it has run and what its statements loaded, the heaviest first. An
 * object is named once: the tracker keeps 500 characters of a tag, and a
 * space's id on each work left room for six. */
export let holding = (work: {
  object?: string
  name: string
  ms: number
  bytes: number
}[] = running()): string | undefined => {
  let objects = new Map<string, string[]>()
  for (
    let { object = '?', name, ms, bytes } of work
      .sort((a, b) => b.bytes - a.bytes || b.ms - a.ms).slice(0, 20)
  ) {
    let said = `${name} ${ms}ms ${(bytes / 1024 / 1024).toFixed(1)}MiB`
    objects.set(object, [...objects.get(object) ?? [], said])
  }
  return [...objects].map(([object, said]) => `${object}: ${said.join(', ')}`)
    .join('; ') || undefined
}

// What a kill's report says ran, logged beside it with the statements that
// loaded the most of it: their SQL is longer than the tracker keeps of a tag.
// Work that loaded little is logged too: a tool compiling an app fills memory
// with no statement of its own (bug 00881102). So is what ended just before,
// since it may be what filled memory. The census says what the isolate still
// held, which no work's loads tell: a store killed while nothing it ran had
// loaded much (bug a8f19cc8).
let killed = (): string | undefined => {
  let work = running()
  if (work.length) console.warn('yak isolate running', { work })
  let over = ended()
  if (over.length) console.warn('yak isolate ended', { work: over })
  console.warn('yak isolate held', { held: census() })
  return holding(work)
}

// A kill a statement met is logged there, once an isolate: an alarm that
// answered one itself ended well and filed nothing, so none of these lines
// said what filled memory (bug 00881102, 2026-12-31 00:32 UTC).
let logged = false
striking(() => {
  if (logged) return
  logged = true
  killed()
})

// An object's invocation can ask whether the runtime moved it off this
// instance (@yaks/durable-object `replaced`).
export let observed = (
  retain: Retain,
  /** the host's answer to a request past its deadline */
  timedOut: (request: Request) => Response,
): Observing =>
<T>(
  env: Observed,
  request: string,
  run: () => T,
  http?: Request,
  state?: unknown,
): T => {
  let invoke = <R>(work: () => R): R =>
    within(
      env,
      { request },
      work,
      timer(retain),
      {
        retain,
        origin: origin(
          env.WORKER_NAME ?? 'yak',
          env.CF_VERSION_METADATA?.id,
          request,
          http,
        ),
        replaced: own(state)
          ? () => restarting(state) || replaced(state.storage)
          : undefined,
        running: own(state) ? killed : undefined,
      },
    )
  if (!http) return invoke(run)
  // Give the front time to fall through from Site to the gateway. The
  // outer deadline also bounds time spent waiting for tracker delivery. A
  // caller that said how long it still waits (the front, after resending a
  // lost hop) is answered a moment before it gives up, so the stall is filed
  // here with its waits rather than by a caller that saw none of them.
  let most = request == 'Site fetch' ? 20_000 : 50_000
  let left = timeLeft(http)
  let isolate = entered(Date.now())
  let limit = left == null
    ? most
    : Math.max(0, Math.min(most, left - margin(left)))
  let expired = (
    ms: number,
    waits: Wait[],
    waited: Wait[],
    timing?: string,
    doing?: string,
  ) =>
    invoke(() => {
      let tags = {
        elapsed_ms: String(ms),
        // What the caller still waited when it sent this: a request that
        // arrived with no time left times out without running, its time
        // spent before it came.
        ...left == null ? {} : { left_ms: String(left) },
        waiting: tagged(waits, 'handler'),
        waited: tagged(waited, 'none'),
        server_timing: timing,
        doing,
        ...isolate,
      }
      // A request an app's store held for most of its time met that store
      // stalled: the store's bug, filed with every other door that waited
      // on it, so this one keeps only stalls in the request's own work.
      // A request whose event loop was held for most of its time was held by
      // synchronous work, not by the directory or store it then waited on.
      let held = loopHeld(waits, waited, ms)
      let store = stalledOn(waits, ms)
      if (held) {
        defect(
          Error('The event loop was held past the response deadline'),
          { ...tags, held: JSON.stringify(held) },
          { fault: LOOP_HELD },
        )
      } else if (store) {
        defect(Error('The Store did not answer the request in time'), {
          ...tags,
          store,
        }, { fault: STORE_TIMEOUT })
      } else if (directoryStalled(waits, ms)) {
        defect(
          Error('The directory did not answer the request in time'),
          tags,
          {
            fault: DIRECTORY_STALL,
          },
        )
      } else {
        defect(Error('The request reached its response deadline'), tags, {
          fault: 'request timeout',
        })
      }
      let response = timedOut(http)
      if (timing) response.headers.set('server-timing', timing)
      return response
    })
  // A request whose caller has stopped waiting is never run: whatever it did
  // after its answer, such as reading its body, would fail with no reader.
  if (limit == 0) return Promise.resolve(expired(0, [], [])) as T
  return watching(
    (signal) =>
      Promise.resolve(
        invoke(() =>
          own(state)
            ? vacating(run, state.storage, env.CLOCK, undefined, signal)
            : run()
        ),
      ) as Promise<Response>,
    limit,
    expired,
    env.CLOCK,
  ).catch((error) => {
    if (disconnected(error)) return new Response(null, { status: 499 })
    throw error
  }) as T
}

/** A request or object invocation whose reports stay alive at the host. */
export type Observing = <T>(
  env: Env,
  request: string,
  run: () => T,
  http?: Request,
  state?: unknown,
) => T

/** The kernel includes its own deploy in calls to its objects. */
export let entry = (observe: Observing): Observing =>
<T>(
  env: Env,
  request: string,
  run: () => T,
  http?: Request,
  state?: unknown,
): T => {
  learn(env.CF_VERSION_METADATA, env.WORKER_NAME, env.STORE_RELEASE_OWNER)
  return observe(env, request, run, http, state)
}

// A statement that scans, and an object past the rows it may read or write,
// told where the statement ran (@yaks/durable-object `bounded`): a scan is
// a warning keyed by statement, a runaway a bug keyed by statement
// and object.
let costly = (kind: string, id?: { name?: string }): Report =>
(
  error,
  { fault, level, tags },
) => {
  let object = id?.name ?? String(id ?? '')
  defect(error, { ...tags, class: kind, object }, {
    fault: fault.startsWith('scan|') ? fault : `${fault}|${kind}|${object}`,
    level,
  })
}

/** Construction, lifecycle callbacks and RPC methods enter {@link entry}
 * (@yaks/tracker/instrument), given the object's state and env. Every object
 * refuses past its windows (@yaks/durable-object `bounded`), so a runaway
 * costs at most its window's rows, but the platform's directory: every door
 * reads it, so stopping it stops the platform, which costs more than its rows.
 * It is told, never refused, from before its first statement, since a new
 * instance goes on in the window an earlier one kept, and the statements that
 * start it write. Its id names it (`spared`, said by the host that places it), as it
 * names the object a report is filed under. */
export let instrument =
  (enter: Observing, spared?: string): <C>(Original: C) => C =>
  <C>(Original: C): C =>
    tracked(
      Original,
      ([state, env], name, run, http) =>
        enter((env ?? {}) as Env, name, run, http, state),
      ([state], name) => {
        if (!own(state)) return
        let { id } = state as { id?: { name?: string } }
        bounded(state.storage, {
          report: costly(name, id),
          refuse: !spared || id?.name != spared,
        })
      },
    )
