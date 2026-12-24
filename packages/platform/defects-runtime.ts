// Runtime retention for tracker delivery and its bounded repeat windows.
import { type Bindings, defect, entered, within } from '@yaks/workerd/defects'
import { instrument as tracked } from '@yaks/tracker/instrument'
import { disconnected, origin } from '@yaks/tracker/report'
import type { Clock } from '@yaks/fp'
import type { WindowClock } from '@yaks/tracker/report'
import {
  DIRECTORY_STALL,
  directoryStalled,
  LOOP_HELD,
  loopHeld,
  stalledOn,
  STORE_TIMEOUT,
} from './door.ts'
import { learn, restarting } from './worker-version.ts'
import { type Own, replaced, vacating } from '@yaks/durable-object/resets'
import { bounded, type Report } from '@yaks/durable-object/ceiling'
import { running } from '@yaks/durable-object/object'
import { timedOut } from './routes.ts'
import { tagged, type Wait, watching } from '@yaks/workerd/waits'
import { timeLeft } from '@yaks/workerd/fetch'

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
export let holding = (work = running()): string | undefined => {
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

// An object's invocation can ask whether the runtime moved it off this
// instance (@yaks/durable-object `replaced`).
export let observed = (retain: Retain): Observing =>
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
        running: own(state) ? () => holding() : undefined,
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
