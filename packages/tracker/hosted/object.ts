// One Durable Object is one tracker graph. Boot is retried on each wake; a
// failed installation never leaves a permanently rejected constructor promise.

import {
  driver,
  Durable,
  type Hibernation,
  moved,
  replaced,
  reserved,
  type Spec,
  type State as Durables,
  Stopped,
  stopped,
  storage,
  type Window,
  type Wire,
} from '@yaks/durable-object'
import { refuse, subscriptions } from '@yaks/api'
import { caught, origin, queue, report, type Sink } from '../report.ts'
import {
  type Config,
  options,
  platform,
  store,
  type TrackerStore,
  vocab,
} from './core.ts'
import { batch } from './queue.ts'
import { billing } from './bill.ts'
import { door, json, marking } from './door.ts'
import { authorize } from './auth.ts'
import { recovery } from './recovery.ts'
import { monitor, received } from './monitor.ts'
import { receiptOf } from '../backup.ts'
import { directory } from './changes.ts'
import { calling } from './rpc.ts'
import { settleOwn } from '../effects.ts'
import { activate, type Mailbox, none, type Post, sender } from './mail.ts'
import type { Bundle } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import type { Explanation } from '../resolution.ts'
import {
  FIT,
  follow,
  forget,
  meta,
  printed,
  printFor,
  printOf,
  raiseMeta,
  schema,
} from '@yaks/sqlite'
import { tables } from '@yaks/sqlite/physical'
import { type Driver, render } from '@yaks/sql'
import {
  reserveTrace,
  TRACE_CEILING,
  traceBatch,
  type TraceBudget,
  traceBudget,
} from '../intake.ts'

export type State = Hibernation & {
  id: { name?: string }
  storage: Durables['storage'] & {
    get: <T>(key: string) => Promise<T | undefined>
    put: (key: string, value: unknown) => Promise<void>
  }
}
export type TraceAdmission = {
  accepted: boolean
  dropped: number
  reserved: number
  reason?: string
}
export type Settings = {
  BUNDLE_HASH?: string
  CF_VERSION_METADATA?: { id: string }
  TRACKERS?: {
    getByName: (
      scope: string,
    ) => {
      ingestTrace: (rows: Bundle[]) => Promise<boolean>
      settle: (
        eids: string[],
        reason?: string,
        said?: Explanation,
      ) => Promise<number>
      changed: (
        scope: string,
        tag: string,
        populated?: boolean,
      ) => Promise<void>
    }
  }
  /** yak's `Reruns` entrypoint: the kernel, which hands an Operator run a
   * resolved bug stopped back to its space to run again (`rerun`). */
  KERNEL?: {
    repair: (scope: string, rows: Bundle[]) => Promise<void>
    rerun: (
      space: string,
      faults: string[],
      bug: string,
      said?: Explanation,
    ) => Promise<unknown>
    /** Whether an app of the space has an unresolved error, for its repair
     * task (@yaks/operator/operator-repairs `repairStands`). */
    repairing?: (space: string, app: string, open: boolean) => Promise<void>
    /** The platform's trials of the Plus plan, in Markdown, for the
     * day's digest (@yaks/billing/trial `trialsSince`). */
    trials?: (now: number) => Promise<string[]>
  }
  TRACKER_SECRET?: string
  /** the first night, `YYYY-MM-DD`, a backup receipt is expected of; unset,
   * the monitor reports nothing about the backup (./monitor.ts) */
  BACKUP_EPOCH?: string
  ERRORS?: {
    send: (
      rows: Bundle[],
      options?: { delaySeconds?: number },
    ) => Promise<void>
    sendBatch?: (
      messages: { body: Bundle[]; delaySeconds?: number }[],
    ) => Promise<void>
  }
} & Mailbox

let TRACE_READY = 'trace-archetypes-v2'
// The tag of the sockets that follow the change feed.
let FOLLOWING = 'changes'
let ddl = schema(vocab, options.derived)
// The tracker follows its vocabulary through its print, as the box and every
// yaks.app store do (@yaks/sqlite `follow`): its storage's own, with nothing
// beside it. The stamp and `trace-ready` are the markers the release before
// prints reads, which a rollback can still run.
let PRINT = printOf(printFor(vocab, options.derived), [])
let SCHEMA_READY = sha256([FIT, ...ddl.map((s) => render(s).sql)].join('\n'))
// Reserve both installations on every capture, including warm/redeliveries.
// Only empty storage may be installed by tracing; standing data never gets
// schema fitting, archetype backfill or mail writes under this fixed bound.
export let TRACE_SETUP_BOUND = 256
export let TRACE_ADMISSION_SETUP = 2 * TRACE_SETUP_BOUND

// A call of `bug_settle`'s on a receiver that may still run the release
// before it: the runtime answers that it "does not implement the method", and
// the call asks to be tried again once the receiver restarts on this release
// (@yaks/effects `retry`); only a receiver still without it after every try is
// reported.
let behind = async <T>(call: () => Promise<T>): Promise<T> => {
  try {
    return await call()
  } catch (error) {
    if (!/does not implement the method/.test(String(error))) throw error
    throw Object.assign(Error(String(error), { cause: error }), {
      retry: { after: BEHIND },
    })
  }
}
let BEHIND = 60_000

// The platform's call archiving a space's reports (`bug_settle`).
export let settling =
  (trackers: NonNullable<Settings['TRACKERS']>) =>
  (scope: string, eids: string[], reason: string, said?: Explanation) =>
    behind(() => trackers.getByName(scope).settle(eids, reason, said))

// The platform's call running again the Operator runs a fixed bug stopped
// (`bug_settle`), through the kernel.
export let rerunning =
  (kernel: NonNullable<Settings['KERNEL']>) =>
  (space: string, faults: string[], bug: string, said?: Explanation) =>
    behind(() => kernel.rerun(space, faults, bug, said))
// A space's tracker saying whether one of its apps has an unresolved error
// (`app_repair`), through the kernel.
export let repairing =
  (kernel: NonNullable<Settings['KERNEL']>, space: string) =>
  (app: string, open: boolean) =>
    behind(() => kernel.repairing!(space, app, open))
// The ceiling's lanes (@yaks/durable-object `lane`): the queue's deliveries,
// a box's outbox and the alarm's drain each spend a share of every window of
// their own. The outbox posts again as soon as it may, so on the queue's share
// it took all that share earned, and production's reports waited behind it.
export let INTAKE = 'intake', OUTBOX = 'outbox', DRAIN = 'drain'
let SHARES = { [INTAKE]: 0.25, [OUTBOX]: 0.125 }
// Let each lane spend a minute of its share up front. A burst of queue
// deliveries or effects can then pause for more capacity within the hour.
let BURST = 60_000

export class Tracker extends Durable {
  declare ctx: State
  tracker?: TrackerStore
  scope: string
  sink: Sink
  #config: Config
  #traceTail = Promise.resolve()
  #traceDropped = 0
  // One driver over this instance's storage: making one runs its pragma, so
  // a boot or a trace admission made three or four for nothing.
  #driver?: Driver
  // What each entry point's SQL read and wrote, said in the Worker's logs
  // when a costly one ends (./bill.ts).
  #rows = billing((bill) =>
    console.log('tracker rows', JSON.stringify({ scope: this.scope, ...bill }))
  )
  #run = <T>(kind: string, work: () => Promise<T>): Promise<T> =>
    this.#rows.run(kind, work)
  #sql = () => this.#driver ??= driver(this.ctx.storage, this.#rows.observe)
  #traceMeta = () => meta(this.#sql())
  constructor(
    ctx: State,
    public env: Settings = {},
    private now: () => number = Date.now,
    windows?: Window[],
    private wait?: (ms: number) => Promise<void>,
    private post: Post = none,
  ) {
    // A statement of this tracker's that scans, and the tracker past the rows
    // it may read or write, told where the statement ran: a scan is a warning
    // keyed by statement, a runaway a bug keyed by statement and scope. Past a
    // window it takes no statement until the window ends: a door answers how
    // long to wait, intake is delivered again then (./queue.ts), and the alarm
    // comes back then for the work it owes.
    super(ctx)
    this.#windows = windows
    this.scope = ctx.id.name ?? platform
    this.sink = env.ERRORS
      ? queue(env.ERRORS)
      : (rows) => console.error(JSON.stringify(rows))
    this.#config = {
      sink: this.sink,
      report: (error) => this.#report(error, 'Tracker.effect'),
      // How a run ended is written while this object is stopped too, so a
      // run that finished never runs again.
      free: (write) => this.ceiling.free(write),
      store: this.scope,
      // The box's tracker web, which reads platform bugs through, and this
      // Worker's own chart door, which draws the digest's chart.
      url: 'https://tracker.yak.sh',
      chart: 'https://yak-tracker.yaks.workers.dev/chart.png',
      // The object hibernates ten seconds after its last request, so the
      // bugs' tag is kept in its storage, not its memory.
      kept: {
        get: (k) => this.#traceMeta().get(k),
        set: (k, v) => this.#traceMeta().set(k, v),
      },
      sender: sender(env, post, this.scope),
      // The platform resolves the bugs of breaks in people's apps; each
      // space's tracker archives its own record of them.
      ...this.scope == platform && env.TRACKERS
        ? { settle: settling(env.TRACKERS) }
        : {},
      // and hands back to its space each Operator run a bug it resolved
      // stopped, which runs it again.
      ...this.scope == platform && env.KERNEL
        ? { rerun: rerunning(env.KERNEL) }
        : {},
      ...this.scope != platform && env.KERNEL?.repairing
        ? { repairing: repairing(env.KERNEL, this.scope) }
        : {},
      // and its digest says where yaks.app's trials stand.
      ...this.scope == platform && env.KERNEL?.trials
        ? { more: (now: number) => env.KERNEL!.trials!(now) }
        : {},
    }
    // Its ceiling is named before any driver: trace intake opens storage
    // without opening the object.
    this.ceiling
  }
  // What the package's object opens: the tracker's door, its subscriptions,
  // and the works of its alarm, each entry measured by what it read and
  // wrote (./bill.ts).
  #windows?: Window[]
  protected override specify = (): Spec => ({
    open: async () => {
      let tracker = await this.boot()
      return {
        serve: door(
          tracker,
          this.scope,
          this.env.TRACKER_SECRET,
          (request) => this.accept(request),
          (rows) => this.#admit(OUTBOX, rows),
        ),
        subs: subscriptions(tracker.graph),
        frame: this.#message,
        works: {
          // The schema's upkeep, a unit a ring while it is under its share.
          upkeep: () => {
            this.#upkeep?.()
            return this.#upkept()
          },
          // Before the pool, which then tells each app's repair task.
          reports: () => this.#settleReports(tracker),
          // Grouping and the pool pace their own half of every window.
          drain: async () => {
            await this.ceiling.lane(
              DRAIN,
              () => tracker.drain(this.now(), () => this.#paced() == 0),
            )
            let now = this.now(), next = await tracker.next(now)
            return next == null ? null : Math.max(next, now + this.#paced())
          },
          changes: this.#publish,
        },
      }
    },
    report: (error, entry) => this.recover(error, `Tracker.${entry}`),
    ceiling: {
      now: this.now,
      windows: this.#windows,
      report: (error, { fault, level, tags }) => {
        let from = this.#origin('Tracker.sql')
        void report(error, {
          ...from,
          sink: this.sink,
          fault: fault.startsWith('scan|') ? fault : `${fault}|${this.scope}`,
          level,
          tags: { ...from.tags, ...tags, scope: this.scope },
        })
      },
    },
    alarm: { now: this.now },
    around: this.#run,
    version: this.env.CF_VERSION_METADATA?.id,
  })
  #paced = () => this.ceiling.under(0.5, 0, DRAIN, BURST)
  // When the schema's upkeep is next owed, at most once a second.
  #upkept = () => {
    let wait = this.#upkeep?.(false)
    return wait == null ? null : this.now() + Math.max(1000, wait)
  }
  #upkeep?: (run?: boolean) => number | null
  #mailReady = false
  #traceStorage = () => {
    let sql = this.#sql(), kept = meta(sql)
    let names = tables(sql)
      .filter((name) => !reserved(name) && name != '__miniflare_do_name')
    let marked = names.includes('server_meta') &&
      kept.get('trace-ready') == TRACE_READY
    if (!marked && names.some((name) => name != 'server_meta')) {
      throw Error('tracker trace schema requires ordinary installation')
    }
    let saved = storage(this.ctx.storage, vocab, {
      ...options,
      deferred: true,
      report: this.#stored,
      schemaReady: () => true,
    }, this.#rows.observe)
    if (!marked) {
      this.ctx.storage.transactionSync(() => {
        saved.install()
        kept.set('trace-ready', TRACE_READY)
      })
    }
    return saved
  }
  boot = async (install = true): Promise<TrackerStore> => {
    if (this.tracker) {
      if (install) await this.#mail()
      return this.tracker
    }
    let sql = this.#sql()
    let saved = install
      ? storage(this.ctx.storage, vocab, {
        ...options,
        deferred: true,
        report: this.#stored,
        schemaReady: () => printed(sql, PRINT),
      }, this.#rows.observe)
      : this.#traceStorage()
    if (install) {
      // Until the release before prints can no longer run, its stamp decides
      // when the pass runs, since it installs over whatever a print stands
      // for; a print the tracker lacks at this stamp is recorded with no pass.
      let held = await this.ctx.storage.get<string>('schema')
      if (held && held != SCHEMA_READY) forget(sql, PRINT)
      let ran = false
      follow(sql, PRINT, () => {
        if (held == SCHEMA_READY) return
        // What the install leaves undone (a unique index the rows break) is
        // reported; the tracker serves the shape it holds, and the next boot
        // tries again.
        let left = saved.install()
        this.#traceMeta().set('trace-ready', TRACE_READY)
        for (let e of left) void this.#report(e, 'Tracker.schema')
        if (left.length) return false
        ran = true
      })
      if (ran) await this.ctx.storage.put('schema', SCHEMA_READY)
    }
    let tracker = store(saved, this.#config)
    this.tracker = tracker
    this.#upkeep = saved.upkeep
    if (install) await this.#mail()
    if (this.#upkeep(false) != null) await this.#arm()
    if (
      install && this.scope != platform &&
      (this.#unsettled() ||
        this.env.TRACKERS &&
          this.#traceMeta().get('scope-populated') == null)
    ) await this.#owe()
    return tracker
  }
  // Bugs resolved before `bug_settle` closed a space's own reports left them
  // open in `app_errors`. Each space's tracker closes them once, on its alarm.
  #unsettled = () =>
    this.scope != platform && this.#traceMeta().get('reports-settled') == null
  #settleReports = async (tracker: TrackerStore) => {
    if (!this.#unsettled()) return null
    await settleOwn(tracker.graph)
    this.ceiling.free(() => this.#traceMeta().set('reports-settled', '1'))
    return null
  }
  #mail = async () => {
    if (this.#mailReady) return
    // Only the platform's tracker writes letters: the digest covers the
    // box's bugs and people's apps', which it also records.
    if (this.scope == platform) {
      Object.assign(
        this.#config,
        await activate(this.tracker!.graph, this.env, this.post),
      )
      if (this.#config.to) await this.tracker!.schedule(this.now())
    }
    this.#mailReady = true
  }
  #origin = (entrypoint: string, request?: Request) =>
    origin(
      'yak-tracker',
      this.env.CF_VERSION_METADATA?.id,
      entrypoint,
      request,
    )
  // What an instance the runtime moved meets is its replacement's to redo
  // (@yaks/durable-object `replaced`).
  #report = (error: unknown, entrypoint: string, request?: Request) =>
    moved(error) && replaced(this.ctx.storage)
      ? Promise.resolve()
      : caught(error, {
        sink: this.sink,
        ...this.#origin(entrypoint, request),
      })
  // What the store outlives and repairs (@yaks/sqlite `report`).
  #stored = (error: Error) => void this.#report(error, 'Tracker.store')
  recover = async (
    error: unknown,
    entrypoint: string,
    request?: Request,
  ): Promise<void> => {
    console.error(entrypoint, error)
    await this.#report(error, entrypoint, request)
    await this.#soon()
  }
  // A second from now, or once a stopped tracker's window ends.
  #soon = async () => {
    try {
      await this.clock.arm(
        this.now() + Math.max(1000, this.ceiling.stopped(true)),
      )
    } catch { /* next queue delivery retries */ }
  }
  // Grouping owed by a write: a second from now, or at the end of a window
  // whose share the drain has spent. An alarm set sooner stands, so a
  // backlog's deliveries read nothing to arm it.
  #owe = () => this.clock.arm(this.now() + Math.max(1000, this.#paced()))
  // What the tracker owes, read off its rows: the soonest of its upkeep and
  // its next run or wake. A healthy monitor and an empty tracker set no
  // alarm.
  #arm = async () => {
    let now = this.now(), next = await this.tracker!.next(now)
    let at = Math.min(
      next == null ? Infinity : Math.max(next, now + this.#paced()),
      this.#upkept() ?? Infinity,
    )
    if (Number.isFinite(at)) await this.clock.arm(at)
  }
  ingest = (rows: Bundle[]): Promise<void> => this.#admit(INTAKE, rows)
  #admit = (lane: string, rows: Bundle[]): Promise<void> =>
    this.#run(
      lane == INTAKE ? 'ingest' : lane,
      () => this.ceiling.lane(lane, () => this.#ingest(lane, rows)),
    )
  #ingest = async (lane: string, rows: Bundle[]): Promise<void> => {
    if (rows.some((row) => row.trace || row.span)) {
      throw Error('trace intake requires platform admission')
    }
    if (batch(rows).scope != this.scope) {
      throw Error('tracker intake scope mismatch')
    }
    // Each lane paces its own share of each window. A paused delivery keeps
    // grouping's earlier alarm; a hard stop moves it to the window's end.
    let wait = this.ceiling.under(SHARES[lane], 0, lane, BURST)
    if (wait) {
      let hard = this.ceiling.refusal(true)
      if (hard) await this.#soon()
      throw hard ?? new Stopped(wait, 'written')
    }
    try {
      await this.open()
      await this.tracker!.ingest(rows)
      await this.#owe()
    } catch (error) {
      // The caller hears this failure and reports it: the queue's consumer
      // once a batch, the door for its request. Reported here as well, every
      // failed intake sent a second report back through intake.
      console.error('Tracker.ingest', error)
      await this.#soon()
      throw error
    }
  }
  #scopes = async () => await this.ctx.storage.get<string[]>('scopes') ?? []
  #index?: ReturnType<typeof directory>
  #changes = () =>
    this.#index ??= directory(
      this.ctx.storage,
      async () => [platform, ...await this.#scopes()],
    )
  // Every move of the index is told to the sockets following it, which read
  // the feed then. One that cannot be told finds the move at its next poll.
  #move = async (scope: string, tag?: string, populated?: boolean) => {
    if (!await this.#changes().move(scope, tag, populated)) return
    for (let ws of this.ctx.getWebSockets(FOLLOWING)) {
      try {
        ws.send('{"changed":true}')
      } catch { /* closing; its follower connects again */ }
    }
  }
  // The bug tag is committed with the graph. Until acknowledged here it owes
  // publication on the alarm, including after a restart or failed RPC.
  #publish = async () => {
    if (!this.tracker) return null
    if (this.scope == platform) {
      // The feed reads the platform's own tag as it answers, so its moves are
      // written ahead of a read only for somebody to hear them.
      if (this.ctx.getWebSockets(FOLLOWING).length) {
        await this.#move(platform, this.tracker.tag())
      }
      return null
    }
    if (!this.env.TRACKERS) return null
    let tag = this.tracker.tag(), kept = this.#traceMeta()
    if (
      kept.get('scope-published') == tag && kept.get('scope-populated') != null
    ) return null
    let populated = (await this.tracker.bugs(undefined, '.bug', 1)).length > 0
    try {
      await calling(this.env.TRACKERS, this.wait)(
        platform,
        (stub) => stub.changed(this.scope, tag, populated),
      )
    } catch (error) {
      // Worker and object versions converge independently during a deploy.
      if (/does not implement the method/.test(String(error))) {
        return this.now() + BEHIND
      }
      if (!kept.get('scope-publish-failed')) {
        await this.#report(error, 'Tracker.changes')
        this.ceiling.free(() => kept.set('scope-publish-failed', '1'))
      }
      return this.now() + BEHIND
    }
    this.ceiling.free(() => {
      kept.set('scope-published', tag)
      kept.set('scope-populated', populated ? '1' : '0')
      if (kept.get('scope-publish-failed')) {
        kept.set('scope-publish-failed', '')
      }
    })
    return this.tracker.tag() == tag ? null : this.now() + 1000
  }
  changed = (scope: string, tag: string, populated?: boolean): Promise<void> =>
    this.scope == platform
      ? this.#move(scope, tag, populated)
      : Promise.resolve()
  // Reached only by the Worker, never HTTP: a space tracker it routed to
  // joins the platform's list of them (`/scopes`), once.
  enroll = async (scope: string): Promise<void> => {
    if (this.scope != platform || scope == platform) return
    await this.#move(scope)
  }
  // Reached only by the platform tracker's `bug_settle`, never HTTP.
  settle = (
    eids: string[],
    reason?: string,
    said?: Explanation,
  ): Promise<number> =>
    this.#run('settle', async () => {
      try {
        await this.open()
        let count = await this.tracker!.settle(eids, reason, said)
        await this.#owe()
        return count
      } catch (error) {
        await this.recover(error, 'Tracker.settle')
        throw error
      }
    })
  // This RPC is reached only by the queue's platform authority, never HTTP.
  // Empty storage is installed inside the reserved setup bound; marked storage
  // reopens without installation writes. Notification setup is ordinary work.
  ingestTrace = async (rows: Bundle[]): Promise<boolean> => {
    let capture = traceBatch(rows)
    if (!capture || capture.scope != this.scope) return false
    let tracker: TrackerStore
    try {
      tracker = await this.boot(false)
    } catch {
      return false
    }
    await tracker.ingest(rows)
    return true
  }
  traceBudget = (): {
    ceiling: number
    reserved: number
    pending: boolean
    dropped: number
    initialized: boolean
  } => {
    let budget: TraceBudget | undefined
    try {
      budget = traceBudget(this.#traceMeta().get('trace-budget'))
      if (!budget) throw Error('invalid trace reservations')
    } catch {
      return {
        ceiling: TRACE_CEILING,
        reserved: TRACE_CEILING,
        pending: true,
        dropped: this.#traceDropped,
        initialized: false,
      }
    }
    let slots = budget!.slots.filter((slot) =>
      slot.until == null || slot.until > this.now()
    )
    return {
      ceiling: TRACE_CEILING,
      reserved: slots.reduce((n, slot) => n + slot.reserved, 0),
      pending: slots.some((slot) => slot.until == null),
      dropped: this.#traceDropped,
      initialized: true,
    }
  }
  admitTrace = (scope: string, rows: Bundle[]): Promise<TraceAdmission> => {
    let work = async (): Promise<TraceAdmission> => {
      let drop = (reason: string): TraceAdmission => {
        this.#traceDropped++
        return {
          accepted: false,
          dropped: this.#traceDropped,
          reserved: this.traceBudget().reserved,
          reason,
        }
      }
      if (this.scope != platform) return drop('platform authority required')
      let capture = traceBatch(rows)
      if (!capture || capture.scope != scope) {
        return drop('incomplete or oversized trace')
      }
      let kept = this.#traceMeta(), next: TraceBudget | undefined
      try {
        // Bootstrap only the authority's metadata table and pending charge
        // atomically. Schema setup follows that durable reservation: even a
        // failed installation may have billed writes and cannot refund it.
        this.ctx.storage.transactionSync(() => {
          let sql = this.#sql()
          if (!tables(sql).includes('server_meta')) raiseMeta(sql)
          let held = traceBudget(kept.get('trace-budget'))
          if (!held) throw Error('invalid trace reservations')
          next = reserveTrace(
            held,
            this.now(),
            capture.cost + TRACE_ADMISSION_SETUP,
          )
          if (next) kept.set('trace-budget', JSON.stringify(next))
        })
      } catch {
        return drop('trace reservation unavailable')
      }
      if (!next) return drop('trace ceiling')
      try {
        if (!this.tracker) this.#traceStorage()
      } catch {
        return drop('trace setup unavailable')
      }
      let accepted = false
      try {
        accepted = scope == platform
          ? await this.ingestTrace(rows)
          : await this.env.TRACKERS!.getByName(scope).ingestTrace(rows)
      } catch {
        return drop('trace delivery failed')
      }
      if (!accepted) return drop('trace target unavailable')
      next.slots[next.slots.length - 1].until = this.now() + 3_600_000
      try {
        kept.set('trace-budget', JSON.stringify(next))
      } catch {
        return drop('trace completion unavailable')
      }
      return {
        accepted: true,
        dropped: this.#traceDropped,
        reserved: this.traceBudget().reserved,
      }
    }
    let ran = this.#traceTail.then(work)
    this.#traceTail = ran.then(() => {}, () => {})
    return ran
  }
  // The door checks a caller's scope and answers the platform's own paths
  // before the tracker opens: a stopped tracker an administrator resumes, or
  // one whose boot fails, still answers them.
  override fetch = (request: Request): Promise<Response> =>
    this.#run(
      `${request.method} ${new URL(request.url).pathname}`,
      () => this.#fetch(request),
    )
  #fetch = async (request: Request): Promise<Response> => {
    try {
      let access = await authorize(
        request,
        this.env.TRACKER_SECRET,
        this.scope,
      )
      if (!access) return json({ error: 'tracker scope denied' }, 403)
      let recovered = await recovery(
        request,
        access,
        this.ceiling,
        (key, value) => this.ctx.storage.put(key, value),
      )
      if (recovered) {
        if (request.method == 'POST' && recovered.ok) await this.#soon()
        return recovered
      }
      if (
        new URL(request.url).pathname == '/heartbeat' &&
        request.method == 'POST'
      ) {
        if (this.scope != platform || !access.admin) {
          return json({ error: 'platform only' }, 403)
        }
        await this.ctx.storage.put('heartbeat', Date.now())
        return json({ ok: true })
      }
      if (
        new URL(request.url).pathname == '/backup/receipt' &&
        request.method == 'POST'
      ) {
        if (
          this.scope != platform || !access.admin || access.backup !== true
        ) return json({ error: 'backup receipt denied' }, 403)
        let receipt = receiptOf(
          await request.json().catch(() => null),
          this.now(),
        )
        if (typeof receipt == 'string') return json({ error: receipt }, 400)
        await received(
          this,
          this.#backup(),
          receipt,
          this.now(),
          this.#origin('Tracker.backup'),
        )
        return json({ ok: true })
      }
      // The bundle this object runs, which a deploy waits on: objects move to
      // a new version eventually, minutes after the Worker in front of them.
      if (new URL(request.url).pathname == '/bundle') {
        if (this.scope != platform || !access.admin) {
          return json({ error: 'platform only' }, 403)
        }
        return json({
          hash: this.env.BUNDLE_HASH ?? null,
          version: this.env.CF_VERSION_METADATA?.id ?? null,
        })
      }
      // The space trackers this one has routed to, which every bug door
      // reads beside it.
      if (new URL(request.url).pathname == '/changes') {
        if (this.scope != platform || !access.admin) {
          return json({ error: 'platform only' }, 403)
        }
        if (request.method != 'GET') return json({ error: 'read only' }, 405)
        if (request.headers.get('upgrade')?.toLowerCase() == 'websocket') {
          await this.open()
          return this.accept(request, undefined, undefined, {
            tags: [FOLLOWING],
            opened: () => {},
          })
        }
        let tracker = await this.boot()
        await this.#move(platform, tracker.tag())
        let held = request.headers.get('if-none-match')
        let answer = await this.#changes().read(held)
        let unchanged = held?.replace(/^W\//, '') == answer.tag
        return new Response(
          unchanged ? null : JSON.stringify({ scopes: answer.scopes }),
          {
            status: unchanged ? 304 : 200,
            headers: { etag: answer.tag, 'content-type': 'application/json' },
          },
        )
      }
      if (new URL(request.url).pathname == '/scopes') {
        if (this.scope != platform || !access.admin) {
          return json({ error: 'platform only' }, 403)
        }
        let { scopes } = await this.#changes().read()
        if (new URL(request.url).searchParams.get('bugs') == 'true') {
          scopes = scopes.filter((s) => s.populated !== false)
        }
        return json({
          scopes: scopes.map((s) => s.scope).filter((s) => s != platform),
        })
      }
      if (new URL(request.url).pathname == '/trace-budget') {
        if (this.scope != platform || !access.admin) {
          return json({ error: 'platform only' }, 403)
        }
        return json(this.traceBudget())
      }
      let serve = async () => {
        let answer = await (await this.open()).serve!(request)
        // A mark or a retry owes runs the pool works on its alarm, not a
        // minute later on the monitor's.
        if (request.method == 'POST' && answer.ok) await this.#owe()
        return answer
      }
      // A fixer's mark on a known bug is a few rows, told and never refused:
      // on 2026-11-12 a flood's grouping stopped the platform's tracker for
      // its hour, and every resolution of the bug behind the flood with it.
      if (marking(request)) return await this.ceiling.free(serve)
      // Anything else a stopped tracker answers here, as its ceiling asks of
      // a door: an answer that needs no statement would otherwise slip past.
      let held = this.ceiling.refusal(request.method != 'GET')
      if (held) return refuse(held)
      return await serve()
    } catch (error) {
      // A stopped tracker's answer says how long to wait.
      if (stopped(error)) return refuse(error)
      await this.recover(error, 'Tracker.fetch', request)
      return json({ error: 'tracker temporarily unavailable' }, 503)
    }
  }
  rpc = async <T>(
    ticket: string,
    path: string,
    body?: unknown,
  ): Promise<T> => {
    let request = new Request(`https://tracker.internal${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${ticket}` },
      ...body ? { body: JSON.stringify(body) } : {},
    })
    let response = await this.fetch(request)
    if (!response.ok) throw Error(`tracker RPC refused: ${response.status}`)
    return await response.json()
  }
  bugs = (ticket: string, app: string): Promise<Bundle[]> =>
    this.rpc(ticket, `/bugs?app=${encodeURIComponent(app)}`)
  resolve = (
    ticket: string,
    bug: string,
    said: Explanation,
  ): Promise<unknown> => this.rpc(ticket, '/resolve', { bug, ...said })
  archive = (
    ticket: string,
    bug: string,
    reason: string,
  ): Promise<unknown> => this.rpc(ticket, '/archive', { bug, reason })
  unseen = (ticket: string, app: string): Promise<Bundle[]> =>
    this.rpc(ticket, `/unseen?app=${encodeURIComponent(app)}`)
  #backup = () => ({
    storage: this.ctx.storage,
    epoch: this.env.BACKUP_EPOCH,
  })
  monitor = (): Promise<void> => this.#run('monitor', this.#monitor)
  #monitor = async () => {
    try {
      let tracker = await this.boot()
      await monitor(
        tracker,
        await this.ctx.storage.get<number>('heartbeat'),
        undefined,
        this.now(),
        this.#origin('Tracker.monitor'),
        this.#backup(),
      )
      await this.#arm()
    } catch (error) {
      await this.recover(error, 'Tracker.monitor')
    }
  }
  // A frame from a socket: the box subscribes here, and arbitrary graph
  // writes are not a tracker RPC.
  #message = async (ws: Wire, data: string | ArrayBuffer) => {
    let frame = JSON.parse(
      typeof data == 'string' ? data : new TextDecoder().decode(data),
    )
    if (
      !frame || typeof frame != 'object' ||
      Object.keys(frame).some((key) =>
        !['subscribe', 'unsubscribe', 'ack', 'id'].includes(key)
      )
    ) {
      ws.send(
        JSON.stringify({
          id: frame.id,
          error: 'tracker sockets are read only',
        }),
      )
      return
    }
    await this.live?.message(ws, data)
  }
}
