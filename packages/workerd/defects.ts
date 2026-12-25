// Platform failures enter the tracker's queue where they are caught. Invocation
// context keeps tags and duplicate catches together without retaining request
// headers, queries, bodies or console arguments. Repeat windows retain counts.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Bundle } from '@yaks/graph'
import { status, unheard } from '@yaks/graph/errors'
import { minted } from '@yaks/graph/identity'
import { CallError, refused as toolRefusal } from '@yaks/tools/errors'
import { FILED } from '@yaks/api/refuse'
import {
  type Break,
  capture,
  coalesce,
  type Coalesced,
  counted,
  type Crumb,
  disconnected,
  faultOf,
  flood,
  normalize,
  type origin,
  queue,
  refused as refusal,
  type Sink,
  trail,
  type WindowClock,
} from '@yaks/tracker/report'
import { health } from '@yaks/tracker/outside'
import type { Observation, Observe, Options as Outside } from '@yaks/outside'
import { Pending } from '@yaks/api/log'
import { fenced, killed, moved, stalled } from '@yaks/durable-object/resets'
import { QUEUE_WAITS } from '@yaks/durable-object/binding-waits'
import { type Clock, system, within as heard } from '@yaks/fp'
import { stopped } from '@yaks/durable-object/ceiling'
import { Undeliverable } from '@yaks/host/senders'

export type Hit = { id: string; account: 'person' | 'test' }
type Tags = Record<string, string | null | undefined>
/** What a Worker binds for reporting: the tracker's queue, the tracker itself
 * with the secret its door is signed under, for a report the queue does not
 * take, and the environment and deployment it runs as. */
export type Bindings = {
  ERRORS?: { send(rows: Bundle[]): Promise<void> }
  TRACKER?: { fetch(request: Request): Promise<Response> }
  TRACKER_SECRET?: string
  ENVIRONMENT?: string
  CF_VERSION_METADATA?: { id: string; tag?: string; timestamp?: string }
  WORKER_NAME?: string
}
type Invocation = {
  env: Bindings
  tags: Tags
  seen: WeakSet<object>
  pending: Set<Promise<void>>
  clock?: WindowClock
  retain?: (pending: Promise<void>) => void
  origin?: ReturnType<typeof origin>
  // Whether the runtime has moved the object this invocation runs in off its
  // instance (@yaks/durable-object `replaced`); absent outside a Durable Object.
  replaced?: () => boolean
  // What the isolate runs now (@yaks/durable-object `running`), told with a
  // kill for its limits, whose own frame never says what it was.
  running?: () => string | undefined
  // Where a host with no tracker binding hears a failure: its own reporter.
  report?: (error: unknown, tags: Tags) => unknown
  // Where that host hears how the services it calls fare.
  observe?: (event: Observation) => unknown
}
let context = new AsyncLocalStorage<Invocation>()
let reporters = new WeakMap<object, Coalesced>()
let services = new WeakMap<object, ReturnType<typeof health>>()

// When this isolate took its first entry, and how many it has taken since.
let isolate = { at: undefined as number | undefined, entries: 0 }

/** Count a request entering this isolate at `now`, answering the isolate's
 * age then and how many requests it has taken, this one included, as tags: a
 * loop held in a young isolate was likely its start, in an old one its own
 * work or garbage collection (bug a3aabb6b). */
export let entered = (now: number): Record<string, string> => {
  isolate.at ??= now
  isolate.entries++
  return {
    isolate_age_ms: String(now - isolate.at),
    isolate_requests: String(isolate.entries),
  }
}

/** An opaque key for work that belongs to the current invocation. */
export let invocationKey = (): object | undefined => context.getStore()

/** Keep detached work alive without joining the request's awaited reports. */
export let background = (work: Promise<void>): void =>
  context.getStore()?.retain?.(work)

// A window's clock as a fence reads it.
let ticking = (time?: WindowClock): Clock =>
  time
    ? {
      now: time.now,
      after: (ms, run) => time.after(ms, () => Promise.resolve(run())),
    }
    : system

// How long the tracker's own door may take to accept a report its queue did
// not. A Worker's work behind an answer is cut off after 30 s.
let DOOR_WAIT = 20_000

// The tracker's queue, where a send that never answers fails at its wait.
let queued = (
  binding: NonNullable<Bindings['ERRORS']>,
  time: Clock,
  wait?: number,
): Sink =>
  queue(fenced(
    binding,
    wait == null ? QUEUE_WAITS : { send: wait },
    time,
    (call) =>
      console.warn(
        'yak report stalled',
        JSON.stringify({
          ...context.getStore()?.tags,
          call: `ERRORS.${call}`,
        }),
      ),
    (call) => new Error(`ERRORS.${call} did not answer`),
  ))

// The tracker's signed door (@yaks/tracker/remote `delivery`), which the box
// files through too. It does not pass through the queue, and is loaded only once
// the queue has failed. The tracker keeps an occurrence once by its eid, so a
// queue that takes the report after all files it no second time.
let posted = (
  { TRACKER, TRACKER_SECRET }: Bindings,
  time: Clock,
): Sink | undefined =>
  TRACKER && TRACKER_SECRET
    ? async (rows) => {
      let { bound, delivery } = await import('@yaks/tracker/remote')
      let { remote, fetch } = bound(TRACKER, TRACKER_SECRET)
      let sent = delivery(remote, fetch, time)(rows).then(() => true)
      if (!await heard(sent, DOOR_WAIT, time)) {
        throw new Error('TRACKER.fetch did not answer')
      }
    }
    : undefined

// A report's way to the tracker: its queue, then its door. A report neither
// takes is rejected, and its caller says it on the console. With `behind`, the
// door is asked behind the answer where the host can keep the work alive.
let tracker = (
  env: Bindings,
  clock?: WindowClock,
  { wait, behind }: { wait?: number; behind?: boolean } = {},
): Sink => {
  let time = ticking(clock)
  let first = queued(env.ERRORS!, time, wait), door = posted(env, time)
  return async (rows) => {
    try {
      await first(rows)
    } catch (error) {
      if (!door) throw error
      let sending = Promise.resolve(door(rows))
      let retain = behind ? context.getStore()?.retain : undefined
      if (!retain) return await sending
      retain(
        sending.catch((error) =>
          console.error('yak report lost', JSON.stringify(rows), error)
        ),
      )
    }
  }
}

// An invocation answers only once its reports are sent (`within`), so a stuck
// queue holds a person's answer for its wait and no longer. A Durable Object is
// not restarted for a report: a restart would cut the calls in flight and send
// it no sooner.
export let delivery = (env: Bindings, clock?: WindowClock): Coalesced =>
  coalesce(env.ERRORS ? tracker(env, clock, { behind: true }) : () => {}, {
    window: 10_000,
    clock,
  })

/** A runtime entry keeps delivery alive and reports a failure escaping its
 * own catch. Nested entries retain the caller's tags and duplicate catches,
 * and the object the outermost one runs in. An answer waits for its reports,
 * but an object the runtime killed for its limits fails at once: the runtime
 * soon resets it in words that name no kill, and its caller, which still runs,
 * files the kill only if it hears it (T-9210). */
export let within = <T>(
  env: Bindings,
  tags: Tags,
  run: () => T,
  clock?: WindowClock,
  options: {
    retain?: (pending: Promise<void>) => void
    origin?: ReturnType<typeof origin>
    replaced?: () => boolean
    running?: () => string | undefined
    /** a server's own reporter, told each failure in place of the queue */
    report?: (error: unknown, tags: Tags) => unknown
    /** that host's own observer, told what {@link observed} hears */
    observe?: (event: Observation) => unknown
  } = {},
): T => {
  let parent = context.getStore()
  let invocation: Invocation = {
    env: { ...parent?.env, ...env },
    tags: { ...parent?.tags, ...tags },
    seen: parent?.seen ?? new WeakSet(),
    pending: new Set(),
    clock: clock ?? parent?.clock,
    retain: options.retain ?? parent?.retain,
    origin: options.origin ?? parent?.origin,
    replaced: options.replaced ?? parent?.replaced,
    running: options.running ?? parent?.running,
    report: options.report ?? parent?.report,
    observe: options.observe ?? parent?.observe,
  }
  return context.run(invocation, () => {
    let failed = (error: unknown): never => {
      caught(error, tags)
      throw error
    }
    try {
      let result = run()
      if (result instanceof Promise) {
        let delivered = () => Promise.all(invocation.pending)
        return result.catch(failed).then(async (answer) => {
          await delivered()
          return answer
        }, async (error) => {
          if (!(killed(error) && invocation.replaced?.())) await delivered()
          throw error
        }) as T
      }
      return result
    } catch (error) {
      return failed(error)
    }
  })
}

/** `run` kept to be called later from outside this invocation, such as by a
 * socket's event: it runs in this invocation, its failures reported with
 * `tags` as an entry's are. */
export let bound = <A extends unknown[], R>(
  run: (...args: A) => R,
  tags: Tags = {},
): (...args: A) => R => {
  let invocation = context.getStore()
  return (...args) =>
    context.run(invocation!, () => within({}, tags, () => run(...args)))
}

/** An accepted write has already been reported where it failed. */
export let refused = (error: unknown): boolean =>
  error instanceof Pending || refusal(error)

/** A caught failure is still ours when the catch answers a fallback. */
export let caught = (error: unknown, tags: Tags): void => {
  caughtAs(error, tags)
}

/** {@link caught}, answering the eid of the occurrence it filed, for an
 * answer that says the failure to name it (@yaks/api `FILED`), so the page's
 * trail joins it ({@link trailed}). */
export let caughtAs = (error: unknown, tags: Tags): string | undefined =>
  refused(error) && !unheard(error) ? undefined : filed(error, tags)?.entity.eid

/** {@link caught} as a callback, for a package that hears a failure it
 * answers anyway: a rate limiter that threw (@yaks/workerd/rate `within`). */
export let failing = (request: string) => (error: unknown): void =>
  caught(error, { request })

// The status of another door's answer, carried by the error that relays it
// (meta.ts `answered`).
let carried = (error: unknown) => {
  let said = (error as { status?: unknown } | null)?.status
  return typeof said == 'number' && said >= 400 && said < 600 ? said : null
}

// A kept write's 202, a caller that hung up's 499 (heard by nobody), a tool's
// status by its code (@yaks/tools), a relayed answer's own, else the one its
// name says (@yaks/graph `status`).
let statusOf = (error: unknown): number =>
  error instanceof Pending
    ? 202
    : disconnected(error)
    ? 499
    : error instanceof CallError
    ? toolRefusal(error).status
    : carried(error) ?? status(error)

/** A door's catch-all. A refusal, or another door's answer it relays, keeps
 * its own status, for the door to say in its own shape; what is ours among
 * them is reported here with the door's tags. A failure raised here has no
 * answer of its own: it is reported and thrown on, so the entry it reached
 * answers 500 and reports nothing twice. Never a 4xx for a fault of ours. */
export let refusing = (error: unknown, tags: Tags): number => {
  caught(error, tags)
  if (!refused(error) && carried(error) == null) throw error
  return statusOf(error)
}

/** A tenant catch delivered through its own tracker scope. An outer catch
 * must retain that single occurrence rather than reporting a platform bug. */
export let reported = (error: unknown): void => {
  if (error && typeof error == 'object') context.getStore()?.seen.add(error)
}

// Observe a storage stream in the invocation that opened it. Buffered HTTP
// bodies stay native: wrapping one changes how a cache can clone and cancel it.
export let streaming = (
  source: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> => {
  let invocation = context.getStore()
  let reader = source.getReader()
  let cancelled = false
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      try {
        let chunk = await reader.read()
        if (cancelled) return
        if (chunk.done) controller.close()
        else controller.enqueue(chunk.value)
      } catch (error) {
        if (invocation) context.run(invocation, () => caught(error, {}))
        controller.error(error)
      }
    },
    cancel: (reason) => {
      cancelled = true
      return reader.cancel(reason)
    },
  })
}

export let responding = async (
  run: () => Promise<Response>,
  tags: Tags,
): Promise<Response> => {
  try {
    return await run()
  } catch (error) {
    caught(error, tags)
    let cause = error instanceof Error ? error : new Error(String(error))
    return Response.json({
      name: cause.name,
      message: cause.message,
      stack: cause.stack,
    }, {
      // A service that did not answer for now is a 503: asked again.
      status: unheard(error) ? 503 : 500,
      headers: { [FILED]: '1', 'cache-control': 'private, no-store' },
    })
  }
}

// Only internal service bindings carry this answer. A failure is reported at
// its source; the gateway receives its cause without filing the relay too.
export let relayed = async (answer: Response): Promise<Response> => {
  if (!answer.headers.has(FILED) || answer.status < 500) return answer
  let cause = await answer.json() as {
    name: string
    message: string
    stack: string
  }
  let error = Object.assign(new Error(cause.message), cause)
  reported(error)
  throw error
}

/** Whether a failure met by an instance is its replacement's to redo, and so
 * no defect: the runtime moved the instance (`replaced`, absent outside a
 * Durable Object) and the failure says so. */
export let redone = (error: unknown, replaced?: () => boolean): boolean =>
  moved(error) && !!replaced && (
    error instanceof Error && 'durableObjectReset' in error &&
      error.durableObjectReset === true &&
      (!('remote' in error) || error.remote !== true) || replaced()
  )

/** Whether a failure is a statement its object refused for the rows it
 * already spent (@yaks/durable-object `stopped`): the `Runaway` that stopped
 * it was told as it happened, and every catch it meets after is waiting, not
 * breaking. */
export { stopped }

/** Only exception data and explicit tags leave. One thrown object can pass
 * several catches; a later invocation reusing it is another occurrence. An
 * occurrence about other code than the running version (a failed build)
 * names the commit it concerns. What an instance the runtime moved meets in
 * its own invocations is no defect: its work is run again by whoever owns it
 * (@yaks/durable-object `moved`), and neither is a statement a stopped object
refused (`stopped`). The same words met by a live object, or by
 * the Worker, are a call that ran out of retries, and are reported, one bug
 * for each wording: the deploy it names and the caller it reached are the
 * occurrence's, not the failure's. */
export let defect = (...args: Parameters<typeof filed>): void => {
  filed(...args)
}

/** Whether `error` is on file in this invocation: reported here, or by the
 * door whose answer it relays (meta.ts `answeredBody`). The answer that
 * carries it out says so (@yaks/api `FILED`). */
export let onFile = (error: unknown): boolean =>
  !!error && typeof error == 'object' && !!context.getStore()?.seen.has(error)

/** Whether {@link defect} puts `error` on file, now or where it was first
 * caught: the answer that carries it out says so (@yaks/api `FILED`), and the
 * page that hears it files it no second time. */
export let filing = (error: unknown): boolean => {
  let invocation = context.getStore()
  return !!invocation?.env.ERRORS && !redone(error, invocation.replaced)
}

type Details = {
  hit?: Hit
  fault?: string
  /** A warning is counted in the tracker's digest and opens no bug. */
  level?: 'error' | 'warning'
  /** A report about a recorded occurrence keeps that occurrence's time. */
  at?: string
  commit?: string | null
  /** The session whose work the report is about, and how (`kind`). */
  during?: { session: string; kind: string }
  // How a page's reporter met it and what the page did before.
  page?: Pick<Break, 'mechanism' | 'breadcrumbs'> & { version?: number }
}

/// masked('/recover/8dc1d4c1-345c-411d-b0e7-75100d6a8236') -> '/recover/#'
/// masked('/apply') -> '/apply'
/** A path with its ids as `#`, so one fault covers every id. */
export let masked = (path: string): string =>
  path.split('/').map((part) =>
    /^(?:[0-9a-f-]{6,}|\d+)$/i.test(part) ? '#' : part
  ).join('/')

// Where a kill for the limits struck: the script and the request it killed,
// ids in the path as `#`. The kill's own frame is the reset check that met it
// (@yaks/durable-object `vacating`), the same for every path, so the fault
// keys on the path instead: one bug per path, which one fix can close.
let killing = (at: Invocation['origin']): string => {
  let request = at?.request?.request as
    | { method?: string; url?: string; route?: string }
    | undefined
  let url = URL.parse(request?.url ?? '')
  let path = url ? masked(url.pathname) : undefined
  let where = [at?.tags?.script, request?.method, path ?? request?.route]
    .filter(Boolean)
  return where.length ? ` in ${where.join(' ')}` : ''
}

let captured = (
  invocation: Invocation,
  error: unknown,
  tags: Tags,
  details: Details,
  sink: Parameters<typeof capture>[1]['sink'],
  eid?: string,
): Bundle[] =>
  capture(error, {
    ...invocation.origin,
    ...details.page,
    ...details.during
      ? { during: { ...invocation.origin?.during, ...details.during } }
      : {},
    ...details.at ? { at: details.at } : {},
    ...details.level ? { level: details.level } : {},
    eid,
    sink,
    commit: details.commit === undefined
      ? invocation.env.CF_VERSION_METADATA?.id
      : details.commit ?? undefined,
    fault: details.fault ??
      (moved(error)
        ? `reset:${normalize((error as Error).message)}`
        : killed(error)
        ? `reset:${normalize((error as Error).message)}${
          killing(invocation.origin)
        }`
        : undefined),
    environment: invocation.env.ENVIRONMENT == 'staging'
      ? 'staging'
      : 'production',
    tags: Object.fromEntries(
      Object.entries({
        ...invocation.origin?.tags,
        ...invocation.tags,
        ...tags,
        ...killed(error) && invocation.running
          ? { running: invocation.running() }
          : {},
        ...details.hit
          ? { user_id: details.hit.id, account: details.hit.account }
          : {},
      }).filter(([, value]) => value != null),
    ),
  })

/** Send a queue event's occurrence before the caller acknowledges the event.
 * A failed send rejects so the queue can redeliver it. The tracker accepts
 * the same occurrence id once. `wait` is how long the tracker's queue has to
 * take it before the tracker's door is asked. */
export let deliverDefect = async (
  error: unknown,
  tags: Tags,
  details: Details & { eid?: string; wait?: number },
): Promise<void> => {
  let invocation = context.getStore()
  if (!invocation?.env.ERRORS) throw Error('tracker queue unavailable')
  let sink = tracker(invocation.env, invocation.clock, { wait: details.wait })
  await sink(captured(invocation, error, tags, details, sink, details.eid))
}

// The invocation's delivery, one per queue binding, which holds a repeat in
// its window (@yaks/tracker/report `coalesce`) and passes all else on.
let sinkOf = ({ env, clock }: Invocation): Coalesced => {
  let sink = reporters.get(env.ERRORS!)
  if (!sink) {
    sink = delivery(env, clock)
    reporters.set(env.ERRORS!, sink)
  }
  return sink
}

// Rows on their way, which the invocation keeps alive and its entry awaits.
let sent = (
  invocation: Invocation,
  rows: Bundle[],
  sink = sinkOf(invocation),
) => {
  let pending = Promise.resolve(sink(rows))
  invocation.retain?.(pending)
  invocation.pending.add(pending)
  void pending.then(() => invocation.pending.delete(pending))
}

// A provider's refusal of a letter or text as written is its writer's to read
// on it (@yaks/host/senders `Undeliverable`). A sender's effect reports the
// provider's own words caused by it, for the log alone.
let undeliverable = (error: unknown): boolean =>
  error instanceof Undeliverable ||
  error instanceof Error && error.cause instanceof Undeliverable

// A failure filed here carries its occurrence as its own property `filed`,
// which the runtime takes to a calling Worker with the error it throws
// (`enhanced_error_serialization` in the thrower's wrangler.toml). There the
// error is another object, so one stamped in this isolate is known by itself:
// thrown again in a later invocation, it is another occurrence.
type Carried = { eid: string; fault: string }
let stamped = new WeakSet<object>()
let stamp = (error: unknown, row: Bundle): void => {
  if (!(error instanceof Error)) return
  stamped.add(error)
  Reflect.defineProperty(error, 'filed', {
    value: { eid: row.entity.eid, fault: faultOf(row) } satisfies Carried,
    configurable: true,
    writable: true,
  })
}
let crossed = (error: unknown): Carried | undefined => {
  if (!(error instanceof Error) || stamped.has(error)) return
  let said = (error as { filed?: Partial<Carried> | null }).filed
  return typeof said?.eid == 'string' && minted(said.eid) &&
      typeof said.fault == 'string'
    ? { eid: said.eid, fault: said.fault }
    : undefined
}

// A storm crossing Workers adds this one to an occurrence once a minute for
// each fault: the Worker that files it sends only samples of its repeats.
let joined = flood(1)

// Adds this Worker to the occurrence another one filed.
let join = (invocation: Invocation, { eid, fault }: Carried, tags: Tags) => {
  if (joined(fault)) return
  let at = { ...invocation.origin?.tags, ...invocation.tags, ...tags }
  let message = [at.script ?? invocation.env.WORKER_NAME, at.request]
    .filter(Boolean).join(' ')
  sent(
    invocation,
    trail(eid, [{ at: new Date().toISOString(), category: 'worker', message }]),
  )
}

/** {@link defect}, answering the occurrence it sent, whose fault
 * (@yaks/tracker `faultOf`) is the one its bug is filed under, or nothing
 * where it sent none. A failure another Worker filed before throwing it here
 * is that occurrence: this Worker joins its trail and files nothing. One whose
 * object died with it may have taken its report along, so it is filed here
 * too, under the same id and fault, and the tracker keeps whichever arrives. */
export let filed = (
  error: unknown,
  tags: Tags,
  details: Details = {},
): Bundle | undefined => {
  if (!details.level && counted(error)) return void reported(error)
  let invocation = context.getStore()
  if (invocation?.report) {
    if (error && typeof error == 'object') {
      if (invocation.seen.has(error)) return
      invocation.seen.add(error)
    }
    void invocation.report(error, { ...invocation.tags, ...tags })
    return
  }
  if (
    !invocation?.env.ERRORS || redone(error, invocation.replaced) ||
    stopped(error)
  ) return
  if (undeliverable(error)) {
    console.warn('yak undeliverable', (error as Error).message)
    return
  }
  if (error && typeof error == 'object') {
    if (invocation.seen.has(error)) return
    invocation.seen.add(error)
  }
  let from = crossed(error)
  if (from && !killed(error) && !stalled(error)) {
    return void join(invocation, from, tags)
  }
  let sink = sinkOf(invocation)
  let rows = captured(
    invocation,
    error,
    tags,
    from ? { ...details, fault: from.fault } : details,
    sink,
    from?.eid,
  )
  sent(invocation, rows, sink)
  let row = rows.find((row) => row.error)
  if (row && !from) stamp(error, row)
  return row
}

/** An outside call's observer (@yaks/outside `Options.observe`): each transient
 * failure is counted by the tracker, which opens a bug once the service has
 * failed past its operation's `reportAfter` with no answer. What it sends goes
 * behind the answer and never holds it: no entry awaits it as it does a
 * report. A send that fails is said on the console, not observed. */
export let observed = (event: Observation): void => {
  let invocation = context.getStore()
  if (invocation?.observe) return void invocation.observe(event)
  let env = invocation?.env
  if (!invocation || !env?.ERRORS) return
  let watch = services.get(env.ERRORS)
  if (!watch) services.set(env.ERRORS, watch = health())
  let rows = watch(event, {
    commit: env.CF_VERSION_METADATA?.id,
    environment: env.ENVIRONMENT == 'staging' ? 'staging' : 'production',
    tags: Object.fromEntries(
      Object.entries({ ...invocation.origin?.tags, ...invocation.tags })
        .filter(([, value]) => value != null),
    ),
  })
  if (rows.length) {
    let sending = Promise.resolve(sinkOf(invocation)(rows))
    invocation.retain?.(sending)
  }
}

/** {@link observed} where something hears it, for `call`'s `observe`. Where
 * nothing does (a deploy's own process, an entry with a reporter and no
 * observer) it is undefined, so the failure is not marked counted and its
 * report stands. */
export let observer = (): Observe | undefined => {
  let invocation = context.getStore()
  return invocation?.observe || invocation?.env.ERRORS ? observed : undefined
}

/** What an outside call is made with here (@yaks/outside `Options`): its
 * observer is read as the call is made, so a client built once, before any
 * invocation, tells the observer of the one that calls. */
export let outside = (clock?: Clock): Outside => ({
  clock,
  get observe() {
    return observer()
  },
})

/** Sends a page's trail (@yaks/tracker/report `trail`) to the occurrence
 * a server filed and its answer named, which joins it there (@yaks/tracker
 * intake `ingest`). */
export let trailed = (occurrence: string, breadcrumbs: Crumb[]): void => {
  let invocation = context.getStore()
  if (invocation?.env.ERRORS) {
    sent(invocation, trail(occurrence, breadcrumbs))
  }
}

/** A tool failure's tags: the tool, and the space and app its call names. */
/// toolTags('app_preview', { app: 'rpg/lanternfall', steps: [] }) -> { tool: 'app_preview', space: undefined, app: 'rpg/lanternfall' }
export let toolTags = (tool: string | undefined, args: unknown): Tags => {
  let said = (args ?? {}) as Record<string, unknown>
  let slug = (v: unknown) => typeof v == 'string' ? v : undefined
  return { tool, space: slug(said.space), app: slug(said.app) }
}
