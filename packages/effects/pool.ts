// The pool: effects written down by whoever committed, and run by whoever is
// working. It is optional — a vocabulary that does not declare the `effect`
// component keeps no rows, and a handled effect runs in the process that
// committed (./registry.ts) — and it is what separates effects from writers:
//
//   effect{handler, target, comp, kind, touched, before, state, attempts, at,
//          generation, error, next, version, lease_owner, lease_token,
//          lease_expiry, resource}
//
// A commit writes one row for each run it owes, inside its own transaction,
// whichever process wrote it: a crash after the commit cannot lose a run,
// because the run was committed with the write. A run reads the target as it
// stands when it runs, except for what the commit removed, which is gone by
// then: a removal's row keeps that, as `before` (./trace.ts). Any number of
// processes work the pool, and a row is run by the one that claims it. A run
// not yet started leaves with its target, in the commit that deletes it.
//
// A claim is the row's own lease — owner, token, expiry — written through the
// graph's own `apply()` with its precondition (@yaks/graph `$was`): the claim
// lands only if the token and the attempt count are still the ones the
// claimant read, so two workers reaching for one row settle it there and the
// loser moves on. A worker renews the claims it is running, while it works the
// pool and while it waits for them to finish; one that dies leaves claims that expire,
// and the next pass takes them — at once, where the dead worker is known to
// have ended ({@link PoolOpts.gone}).
//
// A process working the pool claims the rows its own commits owe as it writes
// them, and starts them once the commit is done: nothing another process could
// do with them would be sooner. What another process wrote is heard as it
// lands, where the storage can hear it ({@link PoolOpts.watch}), and is
// otherwise found by the next pass, at most {@link CAP} away.
//
// A worker shares its thread with whatever hosts it, and a synchronous
// storage (SQLite, on the box or in a Durable Object) never hands the thread
// back on its own: a backlog worked in one go is one turn, and nothing else in
// the process happens until it ends — no request is answered (a Durable
// Object's runtime refuses them as overloaded), no timer fires, no child
// process is reaped and no signal is heard. So a worker gives way between
// passes, and a turn starts at most a page of runs. How many go at once is
// not a number: each time a worker gives way it times the turn, and it takes
// more runs only while its thread comes back to it promptly (no more than
// {@link LATE} ms behind). Runs waiting on the network cost the thread
// nothing, so thousands can go at once; a thread busy starting or finishing
// them, or starved by a loaded box, comes back late, and the worker takes no
// more until it catches up. A host that wants a fixed bound still says `max`.
//
// Every write to a run under its claim goes straight through storage
// (@yaks/graph `book`), past `apply()`'s phases: nothing stamps it or moves it
// to another archetype. Success erases its run under the same claim guard; it
// leaves no done row and no tombstone.
// There are two ways a run does not complete, and they are not the same:
//
//   It reported. The handler threw, so the row is marked with the error and
//   `next`, the instant its backoff is up, and a pass runs it again then.
//
//   It was interrupted. The worker died mid-run, or its claim expired: nothing
//   records how far it got. A claimed row with no `next` is one of these, and
//   it is run again — unless its declaration says `idempotent: false`, where a
//   second run could duplicate something that already reached an external
//   system, and it is left failed instead. A run records the code version its
//   attempt started on ({@link PoolOpts.version}). Resumed under another, a
//   deploy cut it off, and it runs again as the same attempt, since nothing
//   failed. Resumed under the same one, or where the host names none, its
//   process crashed under it, perhaps because of the run itself, and that
//   spends an attempt like a reported failure, so a crash loop stops at the
//   attempt limit. Under a version the host names, it also waits its backoff
//   as a reported failure does, so a burst of restarts while one run waits
//   minutes on a provider spends a few attempts, not all of them.
//
// How many attempts a run gets is the declaration's (`tries`), never a
// handler's, so no effect carries retry code of its own. A run that spent them
// is left `failed` with the error it last threw, for a person (the
// `effect_check` tool). An error that asks to be tried again (it carries
// `retry`, as @yaks/model's `ModelError` does for a provider's transient
// failure) is expected: it is kept on the row and reported only once nothing
// will try it again, and where it says when to come back (`retry.after`, a
// provider's Retry-After in milliseconds) it is due no sooner than that. One
// whose `retry` also says `defer` is no failure at all, as a handler's own
// `defer` is not: its object refused it for a while (@yaks/durable-object
// `Stopped`), and the run is due again after the wait as the same attempt.
// The pool's own write of how a run ended goes through the host's `free`,
// where its storage takes it even while it refuses everything else, so a run
// that finished is never run again for want of the word, whatever becomes of
// the process.
//
// A handler is told which attempt it is ({@link Attempt}): whether this is its
// last, so the failure it records there is the one that stands; and a way to
// say it got somewhere, so a long run that fails again after succeeding counts
// that failure as its first, not as one more in a row.
//
// A worker winds down by leaving: the moment its signal aborts it claims
// nothing more, and what it started runs to its end, however long that is,
// still under its claim. What its runs commit meanwhile is written down for
// whichever worker comes next. A run failing after its worker left is handed
// back with the tries it has left rather than retried in place: the leaving
// process may run older code than the store it reads, and the next worker
// does not.
//
// A worker that stays up holds a presence lease while it works, one per
// process, so a process that only passes through — a command line — can tell
// whether anyone is working the pool, and leaves the work to them when they
// are. Only a worker with code for every enabled declared effect holds one: a process
// lending one effect its code (a terminal running its own transcripts) works
// that one, and says nothing about the rest.
//
// A worker that stays up also says what it is doing, every fifteen seconds, on
// its own process entity: the runs it has going, how many it has finished and
// how busy it is (./worker.ts). Where it leaves the pool, the row goes too, and
// a worker starting clears the rows of those `gone` says were killed first.

import type {
  Access,
  Below,
  Bundle,
  Comp,
  Eid,
  HookContext,
  Tx,
} from '@yaks/graph'
import { after, type Clock, groupBy, system } from '@yaks/fp'
import {
  during,
  outcome,
  parent,
  peek,
  scope,
  type Span,
  unlink,
} from '@yaks/trace'
import { comps } from '@yaks/graph/bundle'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import {
  type And,
  and,
  eq,
  fields,
  gt,
  limit as window,
  line,
  list,
  ne,
  or,
  order,
  present,
  time as relative,
} from '@yaks/query'
import type { Report, Slot } from './registry.ts'
import type { Event, Kind } from './trace.ts'
import type { Write } from './write.ts'
import { HOLD, LEASE, leaseEid, sleep, take } from './lease.ts'
import { asked, type Perform, perform, retryOf } from './perform.ts'
import { eventOf, final, FREED, judged, missed, said, stamp } from './run.ts'
import { abandoned } from './abandon.ts'
import { callRun } from './invocation.ts'
import { capacity } from './capacity.ts'
import { ending, finishedRun } from './cleanup.ts'
import {
  available,
  except,
  firstPending,
  foremost as foremostOf,
  ready,
} from './ready.ts'

export { QUEUE } from './ready.ts'
import { late, times } from './times.ts'
import { lagging, SAY, seconds, SHOWN, WORKER } from './worker.ts'

export { effectDoc } from './docs.ts'

/** The pool's component, by the name ./vocab.json declares it. */
export let EFFECT = 'effect'

// Keep relative time in the cached query and supply the pass's clock when
// reading it. The first pass and every later pass ask the same indexed question.
let HEADS = new Map<string, And>()
let head = (
  handler: string,
  singleOwner: boolean,
  disabled: boolean,
  n: number,
  owner: string,
  waiting?: string,
) => {
  let key = waiting
    ? undefined
    : JSON.stringify([handler, singleOwner, disabled, n, owner])
  let q = key && HEADS.get(key)
  if (!q) {
    q = and(
      ...ready([handler], {
        singleOwner,
        disabled: disabled ? [handler] : [],
        owner,
        waiting: waiting ? new Map([[handler, waiting]]) : undefined,
      }).clauses,
      window(n),
    )
    if (key) HEADS.set(key, q)
  }
  return q
}

/** The most attempts a run gets where its declaration does not say: the
 * first, and two more. */
export let TRIES = 3

/** How long after the nth attempt the next one falls due: a second, doubling,
 * and never more than five minutes apart.
 *
 * ```ts
 * import { backoff } from '@yaks/effects'
 *
 * [1, 2, 3, 10].map(backoff) // [1000, 2000, 4000, 300000]
 * ```
 */
export { backoff } from '@yaks/fp'
import { backoff } from '@yaks/fp'

/** What names a claimed run to its store's door (./door.ts `land`). */
export type Claim = { run: Eid; token: string }

/** A run the pool started, as its handler sees it. */
export type Attempt = {
  /** The claim a worker (./work.ts) holds on its run, for a host that writes
   * under it through the store's door. */
  claim?: Claim
  /** Perform a cancellable operation with its own policy, recording its
   * outcome on the target under this claim. */
  perform?: Perform
  /** Write now, under this run's claim, and keep running: what must be on
   * record before the handler reaches outside. Refused (`Stale`) once the
   * claim is lost. In a worker (./work.ts), `write` waits for the answer. */
  land?: (bundles: Bundle[]) => Promise<Bundle[]>
  /** Whether this attempt is the run's last: if it fails now, it is left
   * failed, so what the handler records about the failure is what stands. */
  last: () => boolean
  /** Wait for a dependency without spending an attempt. The same run remains
   * pending for at least this delay, with the reason alongside it. */
  defer?: (delay: number, reason?: string) => Promise<void>
  /** Whether a wait may stay in the handler: this worker stands until
   * `leaving` aborts and bounds no slots, so a waiting run keeps no other from
   * starting. Each `defer` is several commits, so a handler that can wait here
   * defers only once `leaving` aborts. */
  stays?: boolean
  /** The run got somewhere: a failure after this counts as its first attempt,
   * not one more in a row. For a run that does many steps, where one success
   * should give the next failure its full tries back. */
  progressed: () => Promise<void>
  /** Retry a local completion without replaying the handler's external work.
   * Uses this run's remaining tries and backoff without releasing the run,
   * until the worker leaves: a failure after that is thrown, and the run goes
   * back to the pool with the tries it has left. */
  retry?: <T>(body: () => Promise<T>) => Promise<T>
  /** Aborts when the worker leaves the pool or loses its resource claim. The run
   * still goes to its end under its claim, so a handler that only waits on
   * something going on without it (a command, a process) may answer early. */
  leaving?: AbortSignal
}

/** The longest a worker waits between passes (ms): how soon a run another
 * process wrote is picked up when nothing hears it land. */
export let CAP = 1_000

// An alarm-driven store with deferred work rechecks its dependencies even
// when no other work is due. Shared workers already do so on every pass.
let RECHECK = 60_000

/** How late a worker's turn may come back (ms) and it still take more runs:
 * past this, its event loop is full. */
export let LATE = 50

/** What every worker's presence lease is named under: `@yaks/effects/<eid>`. */
export let POOL = '@yaks/effects'

/** How a pool is worked. */
export type PoolOpts = {
  /** One process exclusively owns this store (for example a Durable Object).
   * Drain recorded runs without claims, presence leases, or expiration
   * duties. Persist attempts and outcomes for crash recovery and retries,
   * but for a start-up run started at once, whose recovery is the host's
   * pass and which writes only a failure. Never enable this for a shared box
   * store. */
  singleOwner?: boolean
  /** When start-up runs are owed: on joining the pool (`join`, the default
   * for shared workers), or only when the host calls startup (`manual`, the
   * default for single-owner stores). */
  startup?: 'join' | 'manual'
  /** Effects explicitly disabled by this configuration, whose unclaimed runs owe no work. */
  disabled?: string[]
  /** who this process is: what its claims and its presence lease name. A
   * worker that names nobody claims under a fresh id and holds no presence
   * lease, since a lease's holder is an entity */
  owner: Eid
  /** Maximum handlers this worker runs together (default: no bound but its
   * event loop, {@link LATE}). */
  max?: number
  /** What this pool shares with the ones it replaces over the same store
   * ({@link crew}): their runs still going are never taken again and count
   * against `max`, and hold up nothing else. */
  crew?: Crew
  /** Ask the host to wake after a commit owes work or a full pool frees a slot. */
  nudge?: () => void
  /** Positive integer maximum candidates examined per pass, including fresh
   * start-up admission (default: 32). */
  page?: number
  /** The code version this process runs (a Worker version's id): what a run
   * records as its attempt starts, so one cut off by a deploy runs again as
   * the same attempt while one whose process crashed under the same code
   * spends one. Without it, every interruption spends an attempt. */
  version?: string
  /** Leave committed runs for work() instead of starting them on the writer.
   * A function chooses which handlers defer. */
  defer?: boolean | ((handler: string) => boolean)
  /** how long a claim holds, in milliseconds (default: 60_000) */
  lease?: number
  /** the most attempts a run gets where its declaration says none (default:
   * {@link TRIES}) */
  tries?: number
  /** how long after the nth attempt the next is due, in milliseconds
   * (default: {@link backoff}) */
  backoff?: (attempts: number) => number
  /** the time the pool keeps, in milliseconds, and the timers it waits on:
   * a retry's backoff, the turn and the nap between passes, a claim's renewal
   * (default: the runtime's, @yaks/fp `system`) */
  clock?: Clock
  /** ids for the rows it writes (default: `crypto.randomUUID()`) */
  mint?: () => Eid
  /** whether a process is known to be over (@yaks/process `gone`), so its
   * presence need not be waited out. Ending processes release their claims;
   * otherwise claims recover when their leases expire. */
  gone?: (holder: Eid) => boolean | Promise<boolean>
  /** The CPU time this process has spent so far, in ms (`process.cpuUsage`,
   * user and system together): a worker that stays says from it how busy its
   * process is. Without it, a worker says nothing of its CPU. */
  cpu?: () => number
  /** Told at each turn of a worker that stays, done or idle, and while one
   * that is leaving waits on what it started, so its host can tell a worker
   * at rest from one whose pass never settles (@yaks/cli's watchdog stops
   * pinging for it). */
  beat?: () => void
  /** The current step of a worker turn, for a host to report if it stalls. */
  step?: (name: string) => void
  /** Hear the runs another process commits soon after they land (@yaks/sqlite
   * `Store.watch` of the `effect` component): `heard` is called, and a
   * worker that stays passes at once instead of at the next pass, up to
   * {@link CAP} away. Answers a stop. */
  watch?: (heard: () => void) => () => void
  /** Make the pool's write of how a run ended, where the storage would
   * refuse it for a while (@yaks/durable-object `Ceiling.free`): a run that
   * finished and could not say so would run again. Without it the write is
   * made as any other. */
  free?: <T>(write: () => Promise<T>) => Promise<T>
  /** Run the pool's work apart from whatever started it: a request's ambient
   * context (a Worker's count of its round trips) does not reach the runs a
   * write nudged. Every start of the pool goes through it. Without it the
   * work runs where it was called. */
  apart?: <T>(work: () => T) => T
}

/** A run this process claimed as it wrote it, to start after the commit. */
export type Owed = { eid: Eid; row: Comp }

/** What the pool is given by the registry it serves. */
export type Ctx = {
  /** every registration, declared and observed */
  slots: () => Slot[]
  /** whether a worker beside the store runs this effect */
  theirs: (effect: string) => boolean
  /** the write callback a run writes through, a generation on */
  writer: (gen: number, context?: HookContext) => Write
  report: Report
}

/** Work requested by one host invocation. */
export type WorkOpts = {
  /** Maximum discovery passes; omitted, drain until nothing is left to start. */
  passes?: number
  /** A drain starts another bounded pass only while the host has capacity. */
  while?: () => boolean
  /** The instant (ms, the pool's clock) a drain stops starting runs: what it
   * started goes on, and what is owed waits for the host's next call. */
  until?: number
  /** Owe fresh start-up runs and start those fitting the worker's free slots. */
  startup?: boolean
  /** Given each run going here once, those a commit started too, by a drain
   * that then answers once nothing more can start rather than once they end:
   * for a host that calls again beside them, so a slow run holds up no
   * other. */
  hold?: (run: Promise<unknown>) => void
}

/** The pool over one registry: what a commit owes, and the worker. */
export type Pool = {
  /** Write down the runs a batch owes, inside its transaction — claimed by
   * this process where it works the pool and can run them. Returns those. */
  owe: (
    tx: Tx,
    found: [Slot, Event][],
    gen: number,
  ) => Owed[] | Promise<Owed[]>
  /** Erase, inside the transaction that deletes their targets, the
   * `created` and `changed` runs no attempt has started: they read a target
   * that is gone. A removal's run, and one whose commit captured its
   * arguments, still have what they need and stay. */
  forget: (tx: Tx, gone: Eid[]) => void | Promise<void>
  /** Start what this process claimed as it wrote it, once the commit is
   * done. */
  start: (owed: Owed[]) => void
  /** Persist handled start-up runs without joining or draining the pool.
   * Each call owes a fresh run, targeting owner; the host chooses when.
   * A failed write rejects so the host can retry its start-up pass. */
  startup: (g: Access) => Promise<void>
  /** Work the pool: with a live signal, until it aborts; with an aborted
   * one, pass after pass until nothing is left to start, giving way to the
   * host between them — and none at all where a process that stays up is
   * already working it. Repeated live calls share the current worker; its
   * first signal owns its lifetime. A finite drain answers whether it
   * admitted or settled any work. */
  work: (
    g: Access,
    signal?: AbortSignal,
    options?: number | WorkOpts,
  ) => Promise<boolean>
  /** Look again now, rather than at the next pass: what a thread beside this
   * one says after it wrote runs down (./registry.ts `nudge`). */
  wake: () => void
  /** Settles once every run started here has, and a worker whose signal
   * aborted has stopped, keeping their claims while it waits. */
  idle: () => Promise<void>
  /** Leave the pool: claim nothing more — what this process commits from
   * now on is left for the others — and settle what was started. */
  stop: () => Promise<void>
  /** Set the earliest takeover of unfinished claims before a forced process
   * exit. The caller must have stopped admission and exit before `at`. */
  handoff: (at: number) => Promise<void>
  /** The runs going in this process, oldest first. */
  running: () => Run[]
  /** When the soonest run this process can take falls due (ms, the pool's
   * clock): `now` when one is due already, null when none is owed. What a
   * host that sleeps between passes sets its wake by. */
  next: (g: Access, now?: number) => Promise<number | null>
}

/** A run going in this process: its row, what it is, and when it started
 * (ms, the pool's clock). */
export type Run = { eid: Eid; handler: string; target: Eid; since: number }

/** Whether a process that stays up is working the pool over `g`: a presence
 * lease other than `except`'s, still standing, held by a process not known
 * to be gone. */
export let working = async (
  g: Access,
  o: {
    /** the asking process, whose own presence does not count */
    except?: Eid
    /** the clock, in milliseconds (default: `Date.now()`) */
    now?: number
    gone?: PoolOpts['gone']
  } = {},
): Promise<boolean> => {
  if (!g.vocab.comp(LEASE)) return false
  let now = o.now ?? Date.now()
  let rows = (await g.read(line`.${LEASE}`)) as Bundle[]
  for (let b of rows) {
    let l = (b[LEASE] ?? {}) as Comp
    let holder = l.holder as Eid | undefined
    if (!holder || holder == o.except || l.name != `${POOL}/${holder}`) {
      continue
    }
    if (Date.parse(String(l.until)) <= now) continue
    if (!await o.gone?.(holder)) return true
  }
  return false
}

// Whether `p` is still going after `ms`: true when the wait ran out first.
let still = (
  p: Promise<unknown>,
  ms: number,
  time: Clock,
): Promise<boolean> =>
  new Promise((answer) => {
    let cancel = time.after(ms, () => answer(true))
    let over = () => {
      cancel()
      answer(false)
    }
    p.then(over, over)
  })

/** A run going in this process: what it is, the claim it holds, and the run
 * itself. */
export type Held = Run & {
  /** The pool that started it. */
  by: object
  token: string
  attempts: number
  expiry: number
  lost?: AbortController
  run: Promise<void>
}

/** What the pools one process works over one store have going between them. */
export type Crew = {
  /** Every run going, whichever pool started it. */
  running: Map<Eid, Held>
  /** Runs being admitted, not yet in `running`. */
  admitting: number
  /** The admission pass under way: one at a time, whichever pool's it is. */
  passing: Promise<unknown>
}

/** A crew with nothing going. A host that can replace its registry over one
 * store hands each the same crew (`PoolOpts.crew`). */
export let crew = (): Crew => ({
  running: new Map(),
  admitting: 0,
  passing: Promise.resolve(),
})

/** The pool over one registry: what a commit owes, and the worker. */
export let pool = (ctx: Ctx, opts: Partial<PoolOpts> = {}): Pool => {
  // A pass admits at most this many candidates, even when concurrency is
  // unlimited; any other window than a whole number of them cannot make
  // bounded progress, so it is refused before anything is built.
  let page = opts.page ?? 32
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new RangeError('effect page must be a positive integer')
  }
  let me = opts.owner ?? crypto.randomUUID()
  let time = opts.clock ?? system
  let clock = () => time.now()
  let apart = opts.apart ?? (<T>(work: () => T) => work())
  let hold = opts.lease ?? 60_000
  let mint = opts.mint ?? (() => crypto.randomUUID() as Eid)
  // How long runs waited and ran, saved as a drain ends and, by a worker that
  // stays, each SAY.
  let spans = times({
    now: clock,
    free: opts.free,
    report: (err) =>
      ctx.report(err, {
        handler: POOL,
        event: { kind: 'created', entity: { eid: me }, name: EFFECT },
      }),
  })
  let began = (row: Comp) =>
    spans.count('waited', String(row.handler), late(row, clock()))
  let wait = opts.backoff ?? backoff
  let max = opts.max ?? Infinity
  let disabled = new Set(opts.disabled)
  let limit = (s?: Slot) => s?.effect?.tries ?? opts.tries ?? TRIES
  let safe = (s?: Slot) => s?.effect?.idempotent != false
  // Whether this pool runs an effect: one left to a worker is the worker's
  // alone, though its code may be here too.
  let runs = (s: Slot) => !!s.run && !ctx.theirs(s.id)
  // The declared effects this process can run, by name.
  let handled = (id: string) =>
    ctx.slots().find((s) => s.id == id && s.effect && runs(s))
  let waitingFor = (slots: Slot[]) => {
    let waiting = new Map<string, string>()
    let seen = new Set<string>()
    for (let { id, run } of slots) {
      if (!run?.waiting || disabled.has(id) || seen.has(id)) continue
      seen.add(id)
      try {
        let reason = run.waiting()
        if (reason) waiting.set(id, reason)
      } catch { /* let the attempt handle a dependency check that threw */ }
    }
    return waiting
  }

  // A fifo queue's head: the run a worker holds, else the one its handler's
  // rank puts first, else the oldest. A rank is read at each choice, so a
  // run ranked above a deferred head goes before it.
  let foremost = async (g: Access, name: string) => {
    let rank = handled(name)?.rank
    return rank
      ? await foremostOf(g, g.outside, name, rank, clock(), running)
      : await firstPending(g, name)
  }

  // Whether this process works the pool, and the graph it works it on: until
  // then, what it commits is written down for somebody else.
  let member = false
  let graph: Access | undefined
  let all = opts.crew ?? crew()
  let { running } = all
  // The runs this pool started: what it waits for. Another pool's hold slots
  // here, but its own host waits for them.
  let own = () => [...running.values()].filter((h) => h.by === ctx)
  // The runs a host already holds (`WorkOpts.hold`).
  let handed = new WeakSet<Promise<void>>()
  // Runs that ended here, however they ended: in all, by the second, and how
  // many threw. What a worker says of itself (./worker.ts).
  let ran = 0, errors = 0
  let ends = seconds()
  let loop: { done: Promise<void>; signal: AbortSignal } | undefined
  // How late the last turn this worker gave way came back, by its clock: a
  // full event loop runs it late.
  let behind = 0
  let turn = async () => {
    let at = clock()
    await sleep(0, undefined, time)
    behind = clock() - at
  }
  // Whether this process takes another run: it works the pool, has a slot,
  // and its thread is keeping up.
  let room = (taken = 0) =>
    member && running.size + all.admitting + taken < max && behind <= LATE

  // What an attempt records as it starts: the code it runs, and, on a shared
  // store, the claim.
  let claim = () => ({
    ...opts.version ? { version: opts.version } : {},
    ...opts.singleOwner ? {} : {
      lease_owner: me,
      lease_token: mint(),
      lease_expiry: stamp(clock() + hold),
    },
  })
  // How the pool writes down how a run ended (`PoolOpts.free`).
  let freely = opts.free ?? (<T>(write: () => Promise<T>) => write())
  // Shared workers release their claims on every ending. A single-owner
  // store never writes claim fields, even when draining a legacy row.
  let free = opts.singleOwner ? {} : FREED

  // Compare and set: the patch lands only if the row's claim and attempt count
  // are still the ones read — the graph's own precondition, riding on the
  // write like any other (@yaks/graph `$was`).
  let guarded = (eid: Eid, was: Comp): Bundle => ({
    entity: { eid },
    $was: {
      [EFFECT]: {
        ...(opts.singleOwner ? {} : {
          lease_token: token(was.lease_token ?? null),
          ...was.resource
            ? { lease_expiry: token(was.lease_expiry ?? null) }
            : {},
        }),
        attempts: token(was.attempts ?? null),
      },
    },
  })
  let changing = (eid: Eid, was: Comp, patch: Comp): Bundle => ({
    ...guarded(eid, was),
    [EFFECT]: patch,
  })
  // Whether `write` landed, or found the row's claim moved on.
  let landed = async (write: () => Promise<boolean>): Promise<boolean> => {
    try {
      return await write()
    } catch (error) {
      if (error instanceof Stale) return false
      throw error
    }
  }
  // A run is the pool's own bookkeeping: nothing refers to it and nothing
  // derives from it, so it is written through storage alone (@yaks/graph
  // `book`). Through `apply()` a claim was stamped `created` and moved to
  // another archetype, eleven rows on the platform tracker where one does.
  let swap = (g: Access, eid: Eid, was: Comp, patch: Comp, below?: Below) =>
    landed(async () =>
      (await g.book([changing(eid, was, patch)], undefined, below)).includes(
        eid,
      )
    )
  // A finished run's row leaves under the same guard.
  let drop = (g: Access, eid: Eid, was: Comp, row: Comp) =>
    landed(async () =>
      (await g.book([{ ...guarded(eid, was), ...ending(eid, row) }]))
        .includes(eid)
    )

  // One claimed run: the event rebuilt from what the target holds now, the
  // handler, and the outcome written back under the same claim. A run with
  // no row (`kept` false, a single-owner start-up run, `starting`) writes
  // only a failure, as the row a retry reads.
  let start = (
    g: Access,
    eid: Eid,
    row: Comp,
    cause?: string,
    kept = true,
  ) => {
    let s = handled(String(row.handler))
    let c = peek(g)
    let span: Span | undefined
    if (c) {
      span = c.begin({
        kind: 'effect',
        name: s?.id ?? 'unhandled',
        package: '@yaks/effects',
        parent: cause,
      })
    }
    let held: Held = {
      by: ctx,
      eid,
      handler: String(row.handler),
      target: String(row.target),
      since: clock(),
      token: row.lease_token as string,
      attempts: Number(row.attempts),
      expiry: Date.parse(String(row.lease_expiry)),
      lost: row.resource && !opts.singleOwner
        ? new AbortController()
        : undefined,
      run: Promise.resolve(),
    }
    let tries = held.attempts
    let deferred: number | undefined
    let waiting: string | undefined
    let claimNow = () => ({ lease_token: held.token, attempts: held.attempts })
    let settle = (patch: Comp) =>
      kept
        ? swap(g, eid, claimNow(), {
          ...patch,
          attempts: tries,
        })
        : g.apply([{
          entity: { eid },
          [EFFECT]: { ...row, ...patch, attempts: tries },
        }], { trusted: true })
    // A success puts the count back at this attempt, the first: only a run
    // that has failed before has anything to write.
    let attempt: Attempt = {
      leaving: held.lost && loop
        ? AbortSignal.any([held.lost.signal, loop.signal])
        : held.lost?.signal ?? loop?.signal,
      last: () => tries >= limit(s),
      stays: !!loop && max == Infinity && !opts.singleOwner,
      defer: (delay, reason) => {
        if (!Number.isFinite(delay) || delay <= 0) {
          throw new RangeError('an effect deferral needs a positive delay')
        }
        deferred = Math.max(deferred ?? 0, clock() + delay)
        waiting = reason
        return Promise.resolve()
      },
      progressed: async () => {
        tries = 1
        if (held.attempts <= 1) return
        if (await swap(g, eid, claimNow(), { attempts: 1 })) held.attempts = 1
      },
    }
    attempt.retry = async <T>(body: () => Promise<T>): Promise<T> => {
      while (true) {
        try {
          return await body()
        } catch (err) {
          if (attempt.last() || !member) throw err
          ctx.report(err, {
            handler: String(row.handler),
            slot: s,
            event: {
              kind: String(row.kind) as Kind,
              entity: { eid: String(row.target) },
              name: String(row.comp ?? ''),
            },
          })
          let due = Math.max(wait(tries), asked(retryOf(err)))
          await sleep(due, undefined, time)
          tries++
        }
      }
    }
    let go = async () => {
      let tx = g.outside
      let kind = String(row.kind) as Kind
      let name = String(row.comp ?? '')
      let [found] = await tx.get(
        [String(row.target)],
        kind == 'started' ? [] : name ? [name] : undefined,
      )
      let event = eventOf(eid, row, found)
      let { entity } = event
      // An attempt that failed with `err`, written down: tried again after
      // its wait, or failed once nothing will.
      let failed = (err: unknown) => {
        errors++
        let hint = retryOf(err)
        let { last, attempts, patch } = missed({
          tries,
          limit: limit(s),
          error: said(err),
          hint,
          now: clock(),
          wait,
        })
        tries = attempts
        // An error that asks to be tried again is the handler waiting on
        // something outside, expected and kept on the row; it is reported
        // only once nothing will try it again.
        if (last || !hint) {
          ctx.report(last ? final(err) : err, {
            handler: String(row.handler),
            event,
            slot: s,
          })
        }
        return () => settle({ ...patch, ...free })
      }
      // How the run ended, for its row.
      let ended: (() => unknown) | undefined
      try {
        if (!s?.run) throw new Error(`no effect is handled as ${row.handler}`)
        let match = event.invocation?.match
        let chosen = match
          ? ctx.slots().find((slot) =>
            slot.id == row.handler && slot.declaration == match && slot.run
          )
          : s
        let eligible = chosen &&
          (!chosen.eligible || await chosen.eligible(entity.eid, tx))
        if (eligible && chosen) {
          let write = ctx.writer(
            Number(row.generation ?? 0),
            span && peek(g) ? { graph: g, parent: span.id } : undefined,
          )
          let land = async (bundles: Bundle[]) =>
            (await write([
              ...kept ? [guarded(eid, claimNow())] : [],
              ...bundles,
            ])).filter((b) => b.entity.eid != eid)
          attempt.land = land
          attempt.perform = perform({
            clock: time,
            leaving: attempt.leaving,
            wait,
            tries: limit(chosen),
            report: (err) =>
              ctx.report(err, { handler: chosen.id, event, slot: chosen }),
            defer: (at) => deferred = Math.max(deferred ?? 0, at),
            save: async (patch) => {
              await land([{ ...patch, entity }])
            },
          })
          await chosen.run!(event, tx, write, attempt)
        }
        if (peek(g) && span?.active) {
          span.end({ counts: { runs: Number(eligible) } })
        }
        if (deferred != null) {
          let next = stamp(deferred)
          tries = Math.max(0, tries - 1)
          ended = () =>
            settle({
              state: 'pending',
              next,
              waiting: waiting ?? null,
              ...free,
            })
        } else if (kept) {
          ended = () => drop(g, eid, claimNow(), row)
        }
      } catch (err) {
        if (peek(g) && span?.active) {
          span.end({ outcome: outcome(err), counts: { runs: 1 } })
        }
        ended = failed(err)
      }
      // Pool bookkeeping follows the completed handler, not its trace, and is
      // made though its object refuses for a while (`freely`). An ending the
      // store refused would leave the run claimed, which the next pass reads
      // as a run whose process ended under it, and starts again at once: it is
      // this attempt's failure instead, and waits as a thrown one does.
      let end = (write: () => unknown) =>
        freely(async () => await scope(undefined, write))
      if (ended) await end(ended).catch((err) => end(failed(err)))
    }
    // A host's task-local carrier retains this effect's ancestry across
    // asynchronous reads and handler work. Explicit write parents still work
    // for hosts without one, and the existing success/error boundaries end it.
    held.run = during(span, go)
      .catch((err) => {
        if (peek(g) && span?.active) span.end({ outcome: outcome(err) })
        return ctx.report(err, {
          handler: String(row.handler),
          event: { kind: 'created', entity: { eid }, name: EFFECT },
        })
      })
      .finally(() => {
        let saturated = running.size + all.admitting >= max
        running.delete(eid)
        spans.count('ran', held.handler, clock() - held.since)
        ran++
        ends.count(clock())
        let shared = s?.effect?.resource
        if (member && (shared || saturated && opts.defer)) opts.nudge?.()
        if (full || shared || s?.effect?.fifo) nap?.abort()
      })
    running.set(eid, held)
    return held.run
  }

  // One pass over what is owed: every row this process can run that nobody
  // holds and whose backoff is up, claimed and started. Returns the runs.
  // Separate handler windows keep one backlog from owning the pass.
  let next = new Map<number, number>()
  let priority = (s: Slot) => s.effect?.priority ?? 0
  // Only handlers in the first group can claim work immediately after a
  // commit. Other handlers must give pending work a chance at the slot.
  let leading = () => {
    let first = Infinity
    for (let s of ctx.slots()) {
      if (runs(s) && s.effect) first = Math.min(first, priority(s))
    }
    return first
  }
  // The last pass found every slot taken: the next run to end wakes the
  // worker, rather than leaving its slot empty for a nap.
  let full = false
  let pending: And, signature = ''
  // The worker's wait between passes, which a wake cuts short.
  let nap: AbortController | undefined
  type Pass = {
    started: Promise<void>[]
    more: boolean
    progressed: boolean
    /** It looked for nothing: the thread's last turn came back late. */
    late?: boolean
  }
  // In a single-owner store most passes find no run but the ones this
  // process has going: every alarm and deployment pass, and the last pass of
  // each drain a commit nudges. The state index can answer that before
  // planning eligibility for every handler or reading any of their fields.
  // Nothing but a write to the pool's table owes another run, and a run
  // ending here writes there, so while that table's token holds (@yaks/graph
  // `revision`) and the same runs go on, the answer stands unread. Each
  // graph's token is its own connection's.
  let quiet = new WeakMap<Access, string>()
  let emptyQueue = async (g: Access): Promise<boolean> => {
    let live = [...running.keys()]
    let token = await g.revision?.(EFFECT)
    let key = token === undefined ? undefined : JSON.stringify([token, live])
    if (key && quiet.get(g) === key) return true
    let [other] = await g.rows(
      and(
        eq(`${EFFECT}.state`, 'pending'),
        ...live.length ? [ne('entity.eid', list(...live))] : [],
        window(1),
        fields('entity.eid'),
      ),
      { unordered: true, keyed: true },
    )
    if (other || !key) quiet.delete(g)
    else quiet.set(g, key)
    return !other
  }

  let due = async (
    g: Access,
    budget = page,
    step?: PoolOpts['step'],
  ): Promise<Pass> => {
    let now = clock()
    let started: Promise<void>[] = []
    type Claim = { eid: Eid; row: Comp; mine: Comp }
    let claims: Claim[] = []
    let limited: (Claim & { below: Below })[] = []
    let reserved = 0, progressed = false
    full = false
    let slots = ctx.slots().filter((s) => s.effect && runs(s))
    let priorities = new Map(slots.map((s) => [s.id, priority(s)]))
    let names = [...new Set([...priorities.keys(), ...disabled])]
    if (!room() || !names.length) {
      full = member && running.size + all.admitting >= max
      // A thread behind takes its next turn before it looks again.
      return {
        started,
        more: member && !!names.length && behind > LATE,
        late: behind > LATE,
        progressed,
      }
    }
    if (!budget) return { started, more: true, progressed }
    step?.('reading the effect queue')
    if (opts.singleOwner && await emptyQueue(g)) {
      return { started, more: false, progressed }
    }
    // Every handler's ready runs but our own live ones, a page of them: what
    // a pass can examine. A page that comes back short holds all there are.
    let live = [...running.keys()]
    let ordered = new Set(
      slots.filter((s) => s.effect?.fifo && !disabled.has(s.id))
        .map((s) => s.id),
    )
    let other = names.filter((name) => !ordered.has(name))
    let waiting = waitingFor(slots)
    let key = JSON.stringify([other, live, [...waiting]])
    if (other.length && key != signature) {
      pending = and(
        ...ready(other, {
          singleOwner: opts.singleOwner,
          disabled: [...disabled],
          owner: me,
          waiting,
        }).clauses,
        window(page),
        ...live.length ? [ne('entity.eid', list(...live))] : [],
      )
      signature = key
    }
    let found = other.length
      ? await g.read(pending, { unordered: true, keyed: true, now })
      : []
    let first = new Map(
      await Promise.all(
        [...ordered].map(async (name) =>
          [name, await foremost(g, name)] as const
        ),
      ),
    )
    if (!found.length && ![...first.values()].some(Boolean)) {
      return { started, more: false, progressed }
    }
    let resources = slots.some((s) => s.effect?.resource)
      ? await capacity(
        g,
        slots,
        now,
        opts.singleOwner ? running.values() : undefined,
      )
      : undefined
    let eligible = (row: Comp) =>
      (!row.waiting || row.waiting != waiting.get(String(row.handler))) &&
      !(Date.parse(String(row.next)) > now) &&
      (opts.singleOwner || !row.lease_owner ||
        !(Date.parse(String(row.lease_expiry)) > now))
    let examine = async (b: Bundle) => {
      let eid = b.entity.eid
      let row = (b[EFFECT] ?? {}) as Comp
      // An older writer can still owe an opt-in this config disables. Settle
      // that obsolete errand without inventing a handler or spending an attempt.
      if (disabled.has(String(row.handler)) && !row.lease_owner) {
        try {
          let [whole] = await g.get([eid])
          let current = whole?.[EFFECT] as Comp | undefined
          if (current?.state == 'pending' && !current.lease_owner) {
            await g.apply(finishedRun(whole), { trusted: true })
            progressed = true
          }
        } catch (e) {
          if (!(e instanceof Stale)) throw e
        }
        return
      }
      let s = handled(String(row.handler))
      if (!s || running.has(eid)) return
      if (!eligible(row)) return
      // A due time on a held claim is a deliberate handoff. Check that the
      // retiring process has actually exited, even if its timer ran late.
      if (
        row.next && row.lease_owner && opts.gone &&
        !await opts.gone(String(row.lease_owner))
      ) return
      let verdict = judged(row, {
        limit: limit(s),
        safe: safe(s),
        version: opts.version,
        now,
        wait,
      })
      // A run left failed here is a failure no handler threw, so the pool
      // reports it itself.
      let abandon = async (error: string) => {
        let patch = { state: 'failed', error, next: null, ...free }
        if (!await swap(g, eid, row, patch)) return
        progressed = true
        ctx.report(new Error(`${row.handler}: ${error}`), {
          handler: String(row.handler),
          event: { kind: 'created', entity: { eid }, name: EFFECT },
          slot: s,
          // Settling clears the claim, and the effect's writes aren't
          // journaled. Keep the facts that led this pass to give up.
          tags: {
            effect_target: String(row.target),
            effect_attempts: String(row.attempts ?? 0),
            effect_owner: String(row.lease_owner ?? 'none'),
            effect_expiry: String(row.lease_expiry ?? 'none'),
            effect_next: String(row.next ?? 'none'),
            effect_version: String(row.version ?? 'none'),
            worker_version: opts.version ?? 'none',
          },
        })
        let write = ctx.writer(Number(row.generation ?? 0))
        await abandoned(s, eid, row, g.outside, write, ctx.report)
      }
      if ('failed' in verdict) return abandon(verdict.failed)
      if ('next' in verdict) {
        let patch = { state: 'pending', ...verdict, ...free }
        if (await swap(g, eid, row, patch)) progressed = true
        return
      }
      // Reads and owner checks can yield to a writer that fills a slot.
      // Reserve against the current admission count, not the scan's earlier one.
      if (!room()) return
      // `next` keys three of the run's indexes, so a claim clears it only
      // where a backoff set it.
      let mine = {
        ...verdict,
        ...row.next ? { next: null } : {},
        ...row.resource ? { resource: null } : {},
        ...claim(),
      }
      let available = resources?.get(s.id)
      if (available) available.left--
      if (available?.below) {
        limited.push({
          eid,
          row,
          mine: { ...mine, resource: available.key },
          below: available.below,
        })
      } else claims.push({ eid, row, mine })
      all.admitting++
      reserved++
    }
    // What the page holds of a handler's runs heads its backlog. A short page
    // held them all, so a handler it holds none of is drained without a read;
    // after a full one, a handler whose rows run out reads its own window.
    let visited = new Set(live)
    let heads = new Map(
      names.map((name) => [name, {
        rows: [] as Bundle[],
        full: found.length == page,
      }]),
    )
    for (let b of found) {
      heads.get(String((b[EFFECT] as Comp).handler))?.rows.push(b)
    }
    let select = async (level: number, peers: string[]) => {
      let drained = new Set<string>()
      let cursor = next.get(level) ?? 0
      while (room() && budget > 0 && drained.size < peers.length) {
        let name = peers[cursor % peers.length]
        cursor = (cursor + 1) % peers.length
        if (drained.has(name)) continue
        if (!disabled.has(name) && (resources?.get(name)?.left ?? 1) <= 0) {
          drained.add(name)
          continue
        }
        // One candidate, then the next handler's, not the rest of this backlog.
        if (first.has(name)) {
          drained.add(name)
          let b = first.get(name)
          // A held, deferred or local run heads this queue until a run
          // ranked above it is owed.
          if (b && !running.has(b.entity.eid) && eligible(b[EFFECT] as Comp)) {
            budget--
            await examine(b)
          }
          continue
        }
        let cached = heads.get(name)
        if (!cached || !cached.rows.length && cached.full) {
          let n = Math.min(budget, max - running.size - all.admitting)
          let rows = await g.read(
            except(
              head(
                name,
                !!opts.singleOwner,
                disabled.has(name),
                n,
                me,
                waiting.get(name),
              ),
              [...visited],
            ),
            { unordered: true, keyed: true, now },
          )
          heads.set(name, cached = { rows, full: rows.length == n })
        }
        let b = cached.rows.shift()
        // Revisit a drained handler's head next pass: a writer can owe it a
        // new run while another handler still has thousands left to examine.
        // Finding it empty spends no budget, so idle handlers cannot crowd a
        // backlog out of the pass.
        if (!b) {
          drained.add(name)
          continue
        }
        budget--
        visited.add(b.entity.eid)
        await examine(b)
      }
      next.set(level, cursor)
      return drained.size == peers.length
    }
    let admit = async () => {
      let begin = ({ eid, row, mine }: Claim) => {
        all.admitting--
        reserved--
        began(row)
        started.push(start(g, eid, { ...row, ...mine }))
      }
      for (let c of limited) {
        if (await swap(g, c.eid, c.row, c.mine, c.below)) begin(c)
      }
      if (claims.length == 1) {
        let c = claims[0]
        if (await swap(g, c.eid, c.row, c.mine)) begin(c)
      } else if (claims.length) {
        let committed: Set<Eid> | undefined
        try {
          committed = new Set(
            await g.book(
              claims.map(({ eid, row, mine }) => changing(eid, row, mine)),
            ),
          )
        } catch (error) {
          if (!(error instanceof Stale)) throw error
        }
        if (committed) {
          for (let c of claims) if (committed.has(c.eid)) begin(c)
        } else {
          // Another worker may have taken just one row. Its stale guard
          // rolls back the batch; the remaining claims can still proceed.
          for (let c of claims) {
            if (await swap(g, c.eid, c.row, c.mine)) begin(c)
          }
        }
      }
    }
    // Order the handlers, never the backlog. Reserve and claim one priority
    // at a time so a resource claim cannot jump ahead of a batch.
    let groups = groupBy(names, (name) => priorities.get(name) ?? 0)
    try {
      for (let [level, peers] of [...groups].sort(([a], [b]) => a - b)) {
        if (!room() || budget <= 0) break
        step?.('selecting effect candidates')
        let drained = await select(level, peers)
        if (!member) return { started, more: false, progressed }
        step?.('writing effect claims')
        await admit()
        if (!drained) break
        claims.length = limited.length = 0
      }
    } finally {
      all.admitting -= reserved
    }
    full = member && running.size >= max
    let more = started.length > 0 || budget <= 0

    return { started, more, progressed: progressed || !!started.length }
  }

  // Drains may overlap on the same registry. Serialize selection
  // through attempt persistence and local admission: another pass must see the
  // running set before reading an attempt just written by this pass.
  let pass = (
    g: Access,
    budget = page,
    step?: PoolOpts['step'],
  ): Promise<Pass> => {
    step?.('waiting for the previous effect pass')
    let next = all.passing.then(() => due(g, budget, step))
    all.passing = next.catch(() => {})
    return next
  }

  // The claims this process is running, pushed out before they lapse.
  let renew = async (g: Access) => {
    if (opts.singleOwner) return
    let now = clock()
    for (let [eid, held] of running) {
      if (held.expiry - now > hold / 2) continue
      // Once a resource claim expires another run can take its slot, even
      // when nobody takes this particular run. Do not revive that claim.
      if (held.lost && (held.expiry <= now || held.lost.signal.aborted)) {
        held.lost.abort()
        continue
      }
      let expiry = now + hold
      let was = { lease_token: held.token, attempts: held.attempts }
      if (await swap(g, eid, was, { lease_expiry: stamp(expiry) })) {
        held.expiry = expiry
      } else held.lost?.abort()
    }
  }

  // Its presence lease goes with it, so nobody waits out its expiry.
  let stay = async (g: Access, signal: AbortSignal, budget = page) => {
    let seat = `${POOL}/${me}`
    let present = !opts.singleOwner && !!opts.owner && !!g.vocab.comp(LEASE) &&
      ctx.slots().every((s) => !s.effect || disabled.has(s.id) || runs(s))
    let until = 0
    let told = (err: unknown) =>
      ctx.report(err, {
        handler: POOL,
        event: { kind: 'created', entity: { eid: me }, name: EFFECT },
      })
    // What it says of itself, every SAY (./worker.ts): busy as the
    // CPU its process used and how late its thread ran a timer, both over
    // the time since it last said, by the wall's clock rather than the pool's.
    let speaks = !opts.singleOwner && !!opts.owner && !!g.vocab.comp(WORKER)
    let lag = speaks ? lagging() : undefined
    let spoke = -Infinity, saved = clock()
    let spent = {
      cpu: speaks ? opts.cpu?.() : undefined,
      at: performance.now(),
    }
    let say = async () => {
      let now = clock()
      let was = spent
      spent = { cpu: opts.cpu?.(), at: performance.now() }
      let cpu = spent.cpu != null && was.cpu != null
        ? (spent.cpu - was.cpu) / Math.max(1, spent.at - was.at)
        : undefined
      let runs = [...running.values()].sort((a, b) => a.since - b.since)
      await g.apply([{
        entity: { eid: me },
        [WORKER]: {
          at: stamp(now),
          running: running.size,
          runs: runs.slice(0, SHOWN).map((r) => ({
            run: r.eid,
            handler: r.handler,
            target: r.target,
            since: stamp(r.since),
          })),
          ran,
          errors,
          history: ends.last(now),
          ...cpu != null ? { cpu: Math.round(cpu * 100) / 100 } : {},
          lag: lag!.read(),
        },
      }], { trusted: true })
    }
    // The rows of workers killed before they could take them.
    let clear = async () => {
      let rows = (await g.read(line`.${WORKER}`)) as Bundle[]
      let over = []
      for (let b of rows) {
        if (b.entity.eid != me && await opts.gone?.(b.entity.eid)) over.push(b)
      }
      if (over.length) {
        let gone = over.map((b) => ({
          entity: { eid: b.entity.eid },
          [WORKER]: null,
        }))
        await g.apply(gone, { trusted: true })
      }
    }
    if (speaks && opts.gone) await clear().catch(told)
    // A wake before the first pass is answered by it.
    if (!nap || nap.signal.aborted) nap = new AbortController()
    // A worker that cannot hear other processes still finds their runs, a
    // pass later.
    let unwatch = () => {}
    try {
      unwatch = opts.watch?.(() => nap?.abort()) ?? unwatch
    } catch (err) {
      told(err)
    }
    try {
      while (!signal.aborted) {
        // A traversal the last pass left unfinished goes on at once; the
        // worker waits for the next pass only once one finds nothing more.
        let more = false
        try {
          if (present && until - clock() < HOLD / 2) {
            opts.step?.('renewing the worker presence lease')
            if (await take(g, seat, { holder: me, now: clock })) {
              until = clock() + HOLD
            }
          }
          more = (await pass(g, budget, opts.step)).more
          budget = page
          opts.step?.('renewing effect claims')
          await renew(g)
          if (speaks && clock() - spoke >= SAY) {
            spoke = clock()
            opts.step?.('writing worker status')
            await say()
          }
          if (clock() - saved >= SAY) {
            saved = clock()
            opts.step?.('saving effect spans')
            await spans.save(g)
          }
        } catch (err) {
          if (signal.aborted) break
          told(err)
        }
        opts.step?.('waiting for the next turn')
        opts.beat?.()
        // A turn for what the pass started, and a signal to stop, before
        // the next; a wake ends the nap at once, never the turn.
        await turn()
        if (!more) {
          await sleep(CAP, AbortSignal.any([signal, nap!.signal]), time)
        }
        if (nap!.signal.aborted) {
          nap = new AbortController()
          await turn()
        }
      }
    } finally {
      unwatch()
      nap = undefined
      lag?.stop()
      if (present) {
        try {
          await g.apply([{ entity: { eid: leaseEid(seat) }, $delete: true }])
        } catch { /* already gone, or the graph is closing */ }
      }
      if (speaks) {
        try {
          await g.apply([{ entity: { eid: me }, [WORKER]: null }], {
            trusted: true,
          })
        } catch { /* the graph is closing */ }
      }
    }
  }

  // Start-up work: a run of each `start` effect this process has the code
  // for, or a worker beside it has, its target this process. The host may owe
  // these explicitly rather than on joining, so a store waking need not be a
  // store starting.
  //
  // A single-owner host owes its start-up pass until the runs it started
  // there have ended, so a run it starts at once keeps no row: the pass is
  // its crash recovery, and only a failure is written down, for the retry.
  // What waits for a slot is a row, like any run owed for later.
  let starting = async (
    g: Access,
    immediate = false,
  ): Promise<Promise<void>[]> => {
    let at = stamp(clock())
    let mine: Owed[] = []
    let rows: Bundle[] = []
    let first = leading()
    for (let s of ctx.slots()) {
      if (s.kind != 'started' || disabled.has(s.id)) continue
      if (!s.run && !ctx.theirs(s.id)) continue
      let ours = immediate && runs(s) && priority(s) == first &&
        !s.effect?.resource &&
        !disabled.has(s.id) &&
        limit(s) > 0 &&
        mine.length < page && room(mine.length)
      let eid = mint()
      let row: Comp = {
        handler: s.id,
        target: me,
        kind: 'started',
        state: 'pending',
        attempts: ours ? 1 : 0,
        at,
        generation: 0,
        ...(ours ? claim() : {}),
      }
      if (ours) mine.push({ eid, row })
      if (!ours || !opts.singleOwner) {
        rows.push({ entity: { eid }, [EFFECT]: row })
      }
    }
    let reserved = mine.length
    all.admitting += reserved
    try {
      let applied = rows.length ? await g.apply(rows, { trusted: true }) : []
      let committed = new Set(applied.map((b) => b.entity.eid))
      return mine.flatMap(({ eid, row }) => {
        let kept = !opts.singleOwner
        if (kept && !committed.has(eid)) return []
        all.admitting--
        reserved--
        began(row)
        return [start(g, eid, row, undefined, kept)]
      })
    } finally {
      all.admitting -= reserved
    }
  }
  let startup = async (g: Access): Promise<void> => {
    await starting(g)
  }

  // Joining the pool, once: this process claims what it writes from now on,
  // it owes start-up work where the host chose joining. Source commits have
  // already recorded every other run; discovery is the same on every pass.
  let joined = false
  let join = async (
    g: Access,
    requested = false,
    immediate = true,
  ): Promise<Promise<void>[]> => {
    member = true
    if (joined) return requested ? starting(g, immediate) : []
    joined = true
    if (
      !requested &&
      (opts.startup ?? (opts.singleOwner ? 'manual' : 'join')) == 'join'
    ) {
      try {
        // A single owner joins again whenever it starts again, so a run it
        // starts here needs no row to recover it (`starting`).
        if (opts.singleOwner) return await starting(g, immediate)
        await startup(g)
      } catch (err) {
        ctx.report(err, {
          handler: POOL,
          event: { kind: 'started', entity: { eid: me }, name: EFFECT },
        })
      }
    }
    return requested ? starting(g, immediate) : []
  }

  // Waiting on what it started, a worker keeps its claims: renewed as they
  // near expiry whether or not its loop still runs, so a run that outlasts
  // its lease is never taken by another worker while it is going.
  let beat = Math.max(1, Math.min(CAP, Math.floor(hold / 4)))
  let idle = async () => {
    for (;;) {
      // Discovery and claim persistence precede running.set. Wait for the
      // current admission pass before deciding whether anything is running.
      let pending = all.passing
      if (!member) opts.step?.('waiting for an in-flight effect pass')
      await pending
      if (pending !== all.passing) continue
      let mine = own()
      if (!mine.length && !(loop?.signal.aborted && loop.done)) {
        if (graph) await spans.save(graph)
        return
      }
      let stopping = loop?.signal.aborted ? loop.done : undefined
      let settled = Promise.allSettled([
        stopping,
        ...mine.map((h) => h.run),
      ])
      if (opts.singleOwner) {
        await settled
        continue
      }
      while (await still(settled, beat, time)) {
        // A leaving worker's loop has ended, so its wait beats instead. One
        // that stays is judged by its loop alone.
        if (!member) {
          opts.step?.(
            'renewing claims while waiting for active effects to finish',
          )
          opts.beat?.()
        }
        if (!graph) continue
        await renew(graph).catch((err) =>
          ctx.report(err, {
            handler: POOL,
            event: { kind: 'created', entity: { eid: me }, name: EFFECT },
          })
        )
      }
    }
  }

  // A freshly owed run has no `next`, so a backlog is one long tie, and a
  // read of the soonest in `next` order reads every run tied with it: 53,697
  // rows each time the platform tracker asked behind its backlog (2026-11-12).
  // So the question is asked first as a pass asks it, `ready`, which stops at
  // the first run it finds. If later runs exist, walk each handler's `next`
  // index to find the earliest one without sorting all deferred runs.
  let soonest = async (g: Access, now = clock()): Promise<number | null> => {
    if (running.size + all.admitting >= max) return null
    if (opts.singleOwner && await emptyQueue(g)) return null
    let slots = ctx.slots().filter((s) =>
      s.effect && runs(s) && !disabled.has(s.id)
    )
    let names = [...new Set(slots.map((s) => s.id))]
    let waiting = waitingFor(slots)
    let at = Infinity
    let other: string[] = []
    let live = [...running.keys()]
    let resources = slots.some((s) => s.effect?.resource)
      ? await capacity(
        g,
        slots,
        now,
        opts.singleOwner ? running.values() : undefined,
      )
      : undefined
    for (let name of names) {
      let room = resources?.get(name)
      if (room && room.left <= 0) {
        at = Math.min(at, room.expiry)
        continue
      }
      if (!handled(name)?.effect?.fifo) {
        other.push(name)
        continue
      }
      let head = await foremost(g, name)
      if (!head || running.has(head.entity.eid)) continue
      let run = head[EFFECT] as Comp
      if (run.waiting && run.waiting == waiting.get(name)) {
        at = Math.min(at, now + RECHECK)
        continue
      }
      let due = Date.parse(String(run.next)) || now
      let expiry = !opts.singleOwner && run.lease_owner
        ? Date.parse(String(run.lease_expiry)) || now
        : now
      at = Math.min(at, Math.max(due, expiry))
    }
    if (at <= now) return now
    let scheduledAt = opts.singleOwner
      ? gt(`${EFFECT}.next`, relative('now'))
      : present(`${EFFECT}.next`)
    if (other.length) {
      let [due] = await g.rows(
        except(
          and(
            ...ready(other, {
              singleOwner: opts.singleOwner,
              owner: me,
              waiting,
            })
              .clauses,
            window(1),
            fields('entity.eid'),
          ),
          live,
        ),
        { unordered: true, keyed: true, now },
      )
      if (due) return now
      let parked = other.flatMap((name) => {
        let reason = waiting.get(name)
        return reason
          ? [and(
            eq(`${EFFECT}.handler`, name),
            eq(`${EFFECT}.waiting`, reason),
          )]
          : []
      })
      if (parked.length && at > now + RECHECK) {
        let [blocked] = await g.rows(
          and(
            eq(`${EFFECT}.state`, 'pending'),
            or(...parked),
            window(1),
            fields('entity.eid'),
          ),
          { unordered: true, keyed: true, now },
        )
        if (blocked) at = now + RECHECK
      }
    }
    // Only a handler that owes a later run is asked for its earliest: one
    // deferred run otherwise cost a read for every handler registered.
    let left = other
    while (left.length) {
      let name = left[0]
      if (left.length > 1) {
        let [scheduled] = await g.rows(
          and(
            eq(`${EFFECT}.state`, 'pending'),
            available(left, waiting),
            scheduledAt,
            window(1),
            fields(`${EFFECT}.handler`),
          ),
          { unordered: true, keyed: true, now },
        )
        if (!scheduled) break
        name = String(scheduled[`${EFFECT}.handler`])
      }
      let [run] = await g.rows(
        and(
          eq(`${EFFECT}.state`, 'pending'),
          available([name], waiting),
          scheduledAt,
          order(`${EFFECT}.next`),
          window(1),
          fields(`${EFFECT}.next`),
        ),
        { unordered: true, keyed: true, now },
      )
      let next = Date.parse(String(run?.[`${EFFECT}.next`]))
      if (next < at) at = next
      left = left.filter((other) => other != name)
    }
    return Number.isFinite(at) ? Math.max(now, at) : null
  }

  return {
    next: soonest,
    owe: (tx, found, gen) => {
      let at = stamp(clock())
      let seen = new Set<string>()
      let rows: Bundle[] = []
      let mine: Owed[] = []
      let first = leading()
      for (let [s, e] of found) {
        let key = e.invocation?.call ??
          (e.invocation
            ? undefined
            : [s.id, e.entity.eid, e.name, e.kind].join('|'))
        if (key && seen.has(key)) continue
        if (key) seen.add(key)
        let deferred = typeof opts.defer == 'function'
          ? opts.defer(s.id)
          : opts.defer
        let ours = !deferred && priority(s) == first && !s.effect?.fifo &&
          !s.effect?.resource &&
          runs(s) &&
          mine.length < page &&
          room(mine.length)
        let row: Comp = {
          handler: s.id,
          target: e.entity.eid,
          comp: e.name,
          kind: e.kind,
          touched: e.touched,
          ...e.invocation ? { invocation: e.invocation } : {},
          ...e.before ? { before: Object.fromEntries(comps(e.before)) } : {},
          state: 'pending',
          attempts: ours ? 1 : 0,
          at,
          generation: gen,
          ...e.actor ? { actor: e.actor } : {},
          ...(ours ? claim() : {}),
        }
        let eid = e.invocation?.call ? callRun(e.invocation.call) : mint()
        rows.push({ entity: { eid }, [EFFECT]: row })
        if (ours) mine.push({ eid, row })
      }
      let calls = found.flatMap(([, e]) =>
        e.invocation?.call ? [callRun(e.invocation.call)] : []
      )
      let persist = (held: Bundle[]) => {
        let existing = new Set(held.map((b) => b.entity.eid))
        return after(
          tx.patch(rows.filter((b) => !existing.has(b.entity.eid))),
          () => mine.filter((run) => !existing.has(run.eid)),
        )
      }
      return calls.length
        ? after(tx.get(calls, [EFFECT]), persist)
        : persist([])
    },
    // By attempts rather than lease: a single-owner store writes no lease,
    // and a run under way there may be the one deleting its own target.
    forget: (tx, gone) =>
      after(
        tx.read(
          and(eq(`${EFFECT}.target`, list(...gone))),
          { unordered: true, keyed: true },
          [EFFECT],
        ),
        (runs) => {
          let idle = runs.filter((b) => {
            let run = b[EFFECT] as Comp
            return run.state == 'pending' && !run.attempts &&
              (run.kind == 'created' || run.kind == 'changed') &&
              run.invocation == null
          })
          return idle.length
            ? (tx.discard ?? tx.remove)(idle.map((b) => b.entity))
            : undefined
        },
      ),
    start: (owed) =>
      apart(() => {
        for (let run of owed) {
          let cause = peek(graph!) ? parent(graph!, run) : undefined
          began(run.row)
          start(graph!, run.eid, run.row, cause)
          unlink(graph!, run)
        }
      }),
    startup,
    // Without a signal, drain and return. Only a continuing worker needs a
    // signal; constructing an aborted one also constructs its unused error.
    work: (g, signal, options = Infinity) =>
      apart(async () => {
        let requested = typeof options == 'number'
          ? { passes: options }
          : options
        let passes = requested.passes ?? Infinity
        let until = requested.until ?? Infinity
        graph = g
        if (!signal || signal.aborted) {
          if (
            !opts.singleOwner &&
            await working(g, { except: me, now: clock(), gone: opts.gone })
          ) {
            if (requested.startup) await startup(g)
            return false
          }
          if (requested.while?.() === false) return false
          let opening = await join(g, requested.startup, passes > 0)
          let progressed = !!opening.length
          for (
            let n = 0;
            n < passes && clock() < until && requested.while?.() !== false;
            n++
          ) {
            let before = ran
            let { started, more, late, progressed: advanced } = await pass(
              g,
              n ? page : page - opening.length,
            )
            // A run that ended while the pass read may have owed another after
            // the read: nothing is running, but the queue is not known empty.
            let ended = ran != before
            progressed ||= advanced || ended
            if (!n && opening.length) started = [...opening, ...started]
            if (requested.hold) {
              for (let { run } of own()) {
                if (handed.has(run)) continue
                handed.add(run)
                requested.hold(run)
              }
              if (!started.length && !more && !ended) break
              if (n + 1 < passes && clock() < until) await turn()
              continue
            }
            if (!started.length && !more && !ended && !own().length) break
            // A drain refills a slot as soon as its run ends, even while a
            // slower run still holds another. A finite pass settles its batch
            // and leaves newly owed work for the next wake.
            let pending = passes == Infinity
              ? [...started, ...own().map((h) => h.run)]
              : started
            // A pass a late thread refused left slots free: it looks again after
            // a turn, not once a run ends, which may be waiting on another.
            if (late && passes == Infinity) await renew(g)
            else if (pending.length) {
              let settled = passes == Infinity
                ? Promise.race(pending)
                : Promise.all(pending)
              if (opts.singleOwner) await settled
              else while (await still(settled, beat, time)) await renew(g)
            }
            // A turn for timers and I/O between passes, never after the last.
            if (n + 1 < passes && clock() < until) await turn()
          }
          await spans.save(g)
          return progressed
        }
        // Leaving is the moment the signal aborts, not the end of the pass in
        // flight: what this process commits from then on is the others'.
        if (loop) {
          await loop.done
          return false
        }
        let done = (async () => {
          let joining = join(g, requested.startup)
          signal.addEventListener('abort', () => member = false, { once: true })
          let opening = await joining
          await stay(g, signal, page - opening.length)
        })()
        let worker = { done, signal }
        loop = worker
        try {
          await done
        } finally {
          if (loop === worker) loop = undefined
        }
        return false
      }),
    wake: () => nap?.abort(),
    idle,
    stop: () => {
      member = false
      return idle()
    },
    handoff: async (at) => {
      if (!graph || opts.singleOwner) return
      let g = graph
      let due = stamp(at)
      await Promise.all([...running.values()].map((held) =>
        swap(g, held.eid, {
          lease_token: held.token,
          attempts: held.attempts,
        }, {
          // Fence the old attempt's completion and lease renewal.
          lease_token: mint(),
          lease_expiry: due,
          // A deliberate handover doesn't spend a try. Unsafe work stays
          // interrupted for the replacement's normal recovery.
          ...safe(handled(held.handler))
            ? { attempts: Math.max(0, held.attempts - 1), next: due }
            : {},
        })
      ))
    },
    running: () =>
      [...running.values()]
        .map(({ eid, handler, target, since }) => ({
          eid,
          handler,
          target,
          since,
        }))
        .sort((a, b) => a.since - b.since),
  }
}
