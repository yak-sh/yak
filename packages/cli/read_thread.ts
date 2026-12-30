// A web or worker host reads through a bounded pool of read-only workers, each
// started once and kept. A worker is never ended to cancel a read: Deno keeps part of
// every worker that ends (7 to 14 MB of the modules it loaded, measured on
// Deno 2.9), so a web that ended one per cancelled read grew by gigabytes a
// day as tabs navigated (T-130803). A cancelled read is answered at once, and
// its worker finishes the synchronous SQL unheard, then takes the next read.
import { described, mask, parse } from '@yaks/query'
import type {
  Binding,
  Bundle,
  Committed,
  Eid,
  Graph,
  Graves,
  Query,
  ReadOpts,
  Row,
  Taken,
  Tx,
} from '@yaks/graph'
import type { Search } from '@yaks/graph/tools'
import { type Asker, asker } from '@yaks/graph/asker'
import { Interrupted } from '@yaks/tools/errors'
import { Refused } from '@yaks/graph/errors'
import type { Meaning, MeaningHit } from '@yaks/host'
import { type Context, context, type Event, forward } from '@yaks/trace'
import { how, millis, off, own, since, type Spent, spent } from './stall.ts'
import { cpuStarvation, diskStarvation } from './starvation.ts'
import { readActivity } from './read_activity.ts'
import { waitLog, waits, watchWait } from './stall_wait.ts'
import { type Found, searching } from './searching.ts'
import type { Hit } from '@yaks/fts'
import type { Stmt } from '@yaks/sql'
import { interrupt as interruptRead } from '@yaks/sqlite/read-db'

/** Everything a web host asks of its store that only reads it: the graph's
 * reads, ranked text search and search by meaning. */
export type Reader = Pick<Graph, 'read' | 'rows' | 'get'> & {
  search: Search
  meaning: Meaning
  storage: Committed
  statements: {
    query: (stmt: Stmt, opts?: { first?: boolean }) => Promise<Row[]>
  }
  /** what each lane is reading now, for how long, for whom and where its
   * worker's time went, and how many reads wait: what a caller with a short
   * wait says it ran beside */
  doing: (opts?: { brief?: boolean }) => string
  tool: (name: string, call: Bundle) => Promise<Bundle[]>
  readable: (answer: Bundle[]) => Promise<Bundle[]>
}

/** A read diagnostic, with the request that ran it and how it is reported. */
export type Overrun = (
  error: Error,
  asker?: Asker,
  level?: 'warning',
) => void

type Call =
  | { op: 'rawRead'; query: Query; opts?: ReadOpts; comps?: string[] }
  | { op: 'rawRows'; query: Query; opts?: ReadOpts }
  | { op: 'rawGet'; eids: Eid[]; comps?: string[]; opts?: ReadOpts }
  | { op: 'revision' }
  | { op: 'newest'; comp: string }
  | { op: 'buried'; before: string; page: { after?: string; limit: number } }
  | { op: 'bindings'; args: Parameters<NonNullable<Tx['bindings']>> }
  | { op: 'statement'; stmt: Stmt }
  | { op: 'tool'; name: string; call: Bundle }
  | { op: 'readable'; answer: Bundle[]; opts?: { signal?: AbortSignal } }
  | { op: 'read' | 'rows'; query: Taken; opts?: ReadOpts }
  | { op: 'get'; eids: Eid[]; comps?: string[]; opts?: ReadOpts }
  | {
    op: 'hits' | 'meaning'
    words: string
    opts?: {
      limit?: number
      within?: string
      vector?: Float32Array
      signal?: AbortSignal
      first?: boolean
    }
  }
  | {
    op: 'said'
    words: string
    found: Found
    opts: { limit: number; signal?: AbortSignal }
  }

export type Said =
  /** `keyed`: this worker answers only keyed reads, so it preloads nothing */
  | { start: string; activity: SharedArrayBuffer; keyed?: boolean }
  | (Call & { id: number; observed?: boolean })
  | { close: true }

type Traced = { spans?: Event[]; origin?: number }
export type Heard =
  | ({ id: number; value: unknown } & Traced)
  | (
    & { id: number; error: { name: string; message: string; details: object } }
    & Traced
  )
  | { closed: true }
  /** where the worker's thread is, for {@link spent} */
  | { thread: string }
  /** its open connection, by which this thread stops a statement in it */
  | { address: bigint }
  /** its worker composed its graph, or failed to: a read it was given begins */
  | { started: true }

let later = (fn: () => void, ms: number) => {
  let id = setTimeout(fn, ms)
  return () => clearTimeout(id)
}

/** What a read asked, as a trace keeps it: every value masked, bounded. */
let asked = (call: Call): string =>
  call.op == 'get' || call.op == 'rawGet'
    ? `get of ${call.eids.length} entities`
    : call.op == 'tool'
    ? call.name
    : 'words' in call
    ? `${call.op} of ${call.words.length} characters`
    : !('query' in call)
    ? call.op
    : mask(described(call.query)).slice(0, 512)

// A read that seeks what it names and scans nothing, so it is short whatever
// the store holds.
let KEYED = ['get', 'rawGet', 'revision', 'newest']
let keyed = (call: Call): boolean => KEYED.includes(call.op)

// A read refused at shutdown says which read it was and who asked it, so the
// reader that outlived its host is named in the report.
let shut = (said: string, call: Call, by = asker()): string =>
  `${said}: ${asked(call)}${by ? ` (asked by ${by.door})` : ''}`

/** Independent reads share at most two workers, started when needed or by
 * `ready`, and kept for the reader's life. A third takes only keyed reads
 * (`get`, `revision`, `newest`, and a query asked `keyed`, as the effects
 * pool asks for its runs), so one of a millisecond never waits for the
 * long queries holding the other two: a finished tool call once waited 9 s to
 * read its own answer (T-10218). Each worker owns one read at a time. A read
 * cancelled while it runs is rejected at once and its answer dropped when it
 * comes; only one still running `grace` ms after its caller left and its
 * worker began it (a runaway query) ends its worker, so it cannot hold a lane for good.
 * Its caller leaves by the read's own `signal` or its asker's. Once the host is
 * stopping (`ending`), that grace is `brief`: the writes it admitted wait for
 * these lanes, against its supervisor's stop timeout. A read still
 * running when its own time passes `slow` ms is told to whoever `overrun` was
 * given, once, with its masked query and who asked it (@yaks/graph/asker,
 * taken when the read was asked). Exceeding the time budget alone is a
 * warning; the query and its door are what name it. A read's time begins when its worker
 * has started: a read given to a worker still loading its modules and
 * composing its graph waits on the start, as a queued read waits on its lane,
 * and a start the disk held is not the query's. Its own time is its wall
 * clock less what the box kept its worker waiting for a CPU (./stall.ts), and
 * less the time it was blocked on a disk others kept busy, so a busy box makes
 * no read slow: each is told once per box incident (./starvation.ts), a CPU
 * wait only once it is at least the read's own time. One the worker cuts off past its budget (@yaks/sqlite/budget) is a
 * refusal its caller hears, not a failure. A read that still runs
 * `longest` ms after its worker began it, whatever held it, is refused to its
 * caller and stopped, so two that never end cannot hold both lanes for good.
 *
 * Long reads share one lane. When reads wait while both shared lanes hold
 * reads that have run `share` ms, the newer is stopped, and asked again from
 * the start once no other long read runs: two searches of every kept tool
 * result once held 489 reads behind them (T-11969). A read gives way at most
 * once. Where the platform's SQLite can be interrupted, a stopped read, one
 * its caller left among them, ends its statement and keeps its worker; the
 * worker is ended only where that does not free it. A read asked `first` (a statement of
 * the journal feed's, which must keep up with what the store keeps, or a
 * prompt's recall, which has 700 ms) takes the next free lane, ahead of every
 * waiting read that was not. */
export let readThread = (
  config: string,
  {
    grace = 10_000,
    brief = 1_000,
    slow = 10_000,
    longest = 120_000,
    share = 2_000,
    interrupt = interruptRead,
    draw = 5_000,
    timer = later,
    now = Date.now,
    measure = spent,
    starved = cpuStarvation,
    diskStarved = diskStarvation,
    observe = watchWait,
  }: {
    grace?: number
    /** `grace` once the host is stopping */
    brief?: number
    slow?: number
    /** ms a read may hold its lane, whatever slowed it */
    longest?: number
    /** ms after which a read is long, and long reads share one lane */
    share?: number
    /** stop the statement a worker's connection is running */
    interrupt?: (address: bigint) => void
    /** ms an answer waits to have its prose drawn before it is given undrawn */
    draw?: number
    /** schedule `fn` after `ms` and return its cancellation */
    timer?: (fn: () => void, ms: number) => () => void
    /** ms since the epoch: the clock the worker stamps its operations by */
    now?: () => number
    /** what a worker's thread has spent, by where it is */
    measure?: (thread: string) => Spent | undefined
    starved?: (evidence: string, report: (error: Error) => void) => void
    diskStarved?: (evidence: string, report: (error: Error) => void) => void
    observe?: typeof watchWait
  } = {},
): Reader & {
  ready: () => Promise<void>
  close: () => Promise<void>
  /** where a read that runs past `slow` is told, with who asked it */
  overrun: (tell: Overrun) => void
  /** the host is stopping: reads go on, and one nobody waits for gives up its
   * worker after `brief` */
  ending: () => void
} => {
  type Job = {
    id: number
    call: Call
    resolve: (value: unknown) => void
    reject: (error: unknown) => void
    trace?: Context
    /** who asked it, as its door said */
    asker?: Asker
    off: () => void
    /** its caller left; the answer goes nowhere */
    dropped?: boolean
    /** asked ahead of every read waiting that was not */
    first?: boolean
    /** it has run `share` ms */
    long?: boolean
    /** being stopped so the reads waiting can run, then asked again */
    yielding?: boolean
    /** it gave way once: it runs beside no other long read, and to its end */
    yielded?: boolean
    /** it may take the lane kept for keyed reads */
    keyed: boolean
    /** when its worker began it (`now`): given it, once started, and what
     * the worker's thread had spent then */
    sent?: number
    spent?: Spent
    /** what this thread had spent then */
    host?: Spent
    starved?: boolean
    diskStarved?: boolean
    waitLog?: ReturnType<typeof waitLog>
  }
  type Lane = {
    worker: Worker
    job?: Job
    overdue?: () => void
    long?: () => void
    unwatch?: () => void
    /** cancels the look at whether its read is long */
    turn?: () => void
    /** cancels the next try at stopping its read */
    cut?: () => void
    /** its worker's open connection, where one can be interrupted */
    address?: bigint
    /** its worker has composed its graph, or failed to */
    started?: boolean
    /** its worker has answered a read */
    heard?: boolean
    /** where its worker's thread is, once the worker has said */
    thread?: string
    activity: ReturnType<typeof readActivity>
    key: string
    /** it takes only keyed reads */
    keyed: boolean
  }
  let told: Overrun = () => {}
  let lanes = new Set<Lane>()
  let waiting: Job[] = []
  let next = 0
  let closed = false
  let settle = (lane: Lane) => {
    lane.overdue?.()
    lane.long?.()
    lane.unwatch?.()
    lane.turn?.()
    lane.cut?.()
  }
  // Ending a worker leaves its statement running, so that is stopped first.
  let stop = (lane: Lane) => {
    settle(lane)
    if (lane.job && lane.address != undefined) interrupt?.(lane.address)
    lane.worker.terminate()
    lanes.delete(lane)
  }
  // Stop what a lane's read is running, again until it answers: an interrupt
  // that lands between two of its statements stops neither. A worker given a
  // read it has not begun may be refreshing what it holds, which goes on.
  let cut = (lane: Lane, job: Job) => {
    lane.cut?.()
    if (
      !interrupt || lane.address == undefined || lane.job !== job ||
      lane.activity.completed(job.id)
    ) return
    if (lane.activity.begun(job.id) != undefined) interrupt(lane.address)
    lane.cut = timer(() => cut(lane, job), 100)
  }
  let long = (job?: Job) => !!(job?.long || job?.yielded)
  // A read that gave way waits while another long one runs.
  let held = (job: Job) =>
    !!job.yielded && [...lanes].some((l) => !l.keyed && long(l.job))
  // Where reads wait behind two long ones, the newer gives way.
  let giveWay = () => {
    if (!waiting.some((j) => !held(j))) return
    let running = [...lanes].filter((l) =>
      !l.keyed && long(l.job) && !l.job!.dropped
    )
    if (running.length < 2 || running.some((l) => l.job!.yielding)) return
    let [lane] = running
      .filter((l) => !l.job!.yielded && l.address != undefined)
      .sort((a, b) => b.job!.sent! - a.job!.sent! || b.job!.id - a.job!.id)
    if (!lane) return
    lane.job!.yielding = true
    cut(lane, lane.job!)
  }
  let finish = (lane: Lane, answer: Heard) => {
    if ('address' in answer) {
      return void (lane.address = answer.address)
    }
    if ('thread' in answer) return void (lane.thread = answer.thread)
    if ('started' in answer) {
      lane.started = true
      if (lane.job) begin(lane, lane.job)
      return
    }
    if ('closed' in answer || lane.job?.id != answer.id) return
    let job = lane.job
    lane.job = undefined
    lane.heard = true
    settle(lane)
    if (job.dropped) {
      job.off()
      return drain()
    }
    // Whatever it answered, a statement of it may have been stopped.
    if (job.yielding) {
      job.yielding = job.long = false
      job.yielded = true
      job.sent =
        job.spent =
        job.host =
        job.waitLog =
          undefined
      // Ahead of the reads that never ran, behind others that gave way.
      waiting.splice(waiting.findLastIndex((j) => j.yielded) + 1, 0, job)
      return drain()
    }
    job.off()
    if (job.trace && answer.spans) {
      forward(job.trace, answer.spans, answer.origin)
    }
    if ('error' in answer) {
      let error = Object.assign(
        new Error(answer.error.message),
        answer.error.details,
      )
      error.name = answer.error.name
      job.reject(error)
    } else {
      job.resolve(
        // Revision tokens belong to one connection: equal numbers from two
        // lanes need not describe the same committed state.
        job.call.op == 'revision' && answer.value !== undefined
          ? JSON.stringify([lane.key, answer.value])
          : answer.value,
      )
    }
    drain()
  }
  let start = (keyed = false) => {
    let worker = new Worker(new URL('./read_worker.ts', import.meta.url), {
      type: 'module',
    })
    let activity = readActivity(undefined, now)
    activity.say('waiting for the worker to receive its configuration')
    let lane: Lane = { worker, activity, key: crypto.randomUUID(), keyed }
    lanes.add(lane)
    worker.onmessage = ({ data }: MessageEvent<Heard>) => finish(lane, data)
    worker.onerror = (event) => {
      event.preventDefault()
      let job = lane.job
      // Its connection may have gone with it.
      lane.address = undefined
      stop(lane)
      job?.off()
      job?.reject(
        event.error instanceof Error ? event.error : new Error(event.message),
      )
      drain()
    }
    worker.postMessage(
      { start: config, activity: activity.buffer, keyed } satisfies Said,
    )
    return lane
  }
  // The worker's operation, and how long it had been in it, so a report
  // tells a slow query from a slow reply.
  let doing = (lane: Lane) => {
    let op = lane.activity.read()
    return `worker operation: ${
      op
        ? `${op.text}, for ${(op.ms / 1000).toFixed(1)} s`
        : 'changing while sampled'
    }`
  }
  let spentBy = (lane: Lane) => lane.thread ? measure(lane.thread) : undefined
  // Where a read some ms long has got to: how late its worker took it up (it
  // may have been refreshing what it holds, ./refresh.ts), how its thread
  // spent the time, the operation it is in and the statements before it. A
  // recall that ran out of its 700 ms once named only the read, which left a
  // slow statement, a starved worker and a blocked one alike (T-7729).
  let progress = (lane: Lane, job: Job): string => {
    let begun = lane.activity.begun(job.id), op = lane.activity.read()
    let s = since(job.spent, spentBy(lane))
    return [
      begun == undefined
        ? 'its worker had not begun it'
        : `its worker began it after ${millis(Math.max(0, begun - job.sent!))}`,
      ...s ? [how('that worker', now() - job.sent!, s, millis)] : [],
      ...op ? [`it was in ${op.text}, for ${millis(op.ms)}`] : [],
      ...op?.past ? [`before that ${op.past}`] : [],
    ].join('; ')
  }
  // How long a posted reply has waited for this thread, and how this thread
  // spent the read: at work, kept off a CPU by the box, or blocked. A recall
  // once ran out with all three replies unheard, and nothing said whether they
  // had waited a second or a moment, or on what (T-7729).
  let unheard = (lane: Lane, job: Job): string => {
    let at = lane.activity.replied(job.id)
    let s = since(job.host, measure('thread-self'))
    return [
      ...at == undefined ? [] : [`posted ${millis(now() - at)} ago`],
      ...s ? [how('the main thread', now() - job.sent!, s, millis)] : [],
    ].join('; ')
  }
  // What a read past `slow` waited on, as far as this thread can see: how its
  // worker spent the time, a worker that never answered was still loading,
  // and the other lane's read and the queue are what it ran beside.
  let waited = (lane: Lane, job: Job, ran: number, s?: Spent): string =>
    [
      how('its worker', ran, s),
      doing(lane),
      job.waitLog
        ? waits(job.waitLog.read(), job.sent!, job.sent! + ran)
        : lane.thread
        ? 'kernel wait sampling did not start'
        : '',
      lane.heard ? '' : 'its worker had not answered a read yet',
      ...[...lanes].flatMap((l) =>
        l == lane || !l.job
          ? []
          : l.job.sent == undefined
          ? [`the other lane's worker was starting for ${asked(l.job.call)}`]
          : [
            `the other lane ran ${asked(l.job.call)} for ${
              ((now() - l.job.sent) / 1000).toFixed(1)
            } s`,
          ]
      ),
      waiting.length ? `${waiting.length} reads waited behind it` : '',
    ].filter(Boolean).join('; ')
  // The ms the disk held a read: all the time its worker was blocked, when
  // most of its sampled waits were uninterruptible (D: the disk, or memory
  // paged back in) and storage read it under 1 MB a second of them. A query
  // that reads much reads at the disk's speed; one that waits seconds on a
  // few pages waited behind others' use of the disk.
  let diskHeld = (job: Job, ran: number, s?: Spent): number => {
    if (s?.read == undefined || !job.waitLog) return 0
    let samples = job.waitLog.read().filter((w) =>
      w.at >= job.sent! && w.at <= job.sent! + ran
    )
    let stuck = samples.filter((w) => w.state.startsWith('D/')).length
    let blocked = off(ran, s)
    return samples.length && stuck * 2 >= samples.length &&
        s.read < blocked * 1000
      ? blocked
      : 0
  }
  // A timer can run first in the very turn the main thread comes free, with
  // the answer already waiting behind it, so no first look tells: a second
  // one follows a turn later (./stall.ts tells of what held the thread).
  let check = (lane: Lane, job: Job, due: number, looked = false) => () => {
    if (lane.job !== job || lane.activity.completed(job.id)) return
    let at = now()
    let again = (ms: number) =>
      void (lane.long = timer(check(lane, job, at + ms, true), ms))
    let ran = at - job.sent!, s = since(job.spent, spentBy(lane))
    let held = diskHeld(job, ran, s)
    let left = slow - own(ran, s) + held
    // The box starved the read only when it kept it waiting for a CPU at
    // least as long as the read had of its own: a second's wait in a read
    // that spent the rest on its own disk reads is the read's slowness.
    let wait = s?.wait ?? 0
    if (
      left > 0 && wait >= 1000 && wait >= own(ran, s) && !job.starved
    ) {
      job.starved = true
      starved(
        `${how('a read worker', ran, s)}; ${doing(lane)}`,
        (error) => told(error),
      )
    }
    if (left > 0 && held >= 1000 && !job.diskStarved) {
      job.diskStarved = true
      diskStarved(waited(lane, job, ran, s), (error) => told(error))
    }
    // The box's slowness excuses the report, never the lane: a read the disk
    // held was looked at again for good, and the reads behind it waited.
    if (looked && left > 0 && ran >= longest) return refuse(lane, job)
    if (!looked || at - due >= 1000 || left > 0) {
      return again(Math.max(1000, Math.min(left, longest - ran)))
    }
    told(
      Object.assign(
        new Error(
          `a read has run ${slow / 1000} s and is still running: ` +
            asked(job.call),
          { cause: new Error(waited(lane, job, ran, s)) },
        ),
        { name: 'SlowRead' },
      ),
      job.asker,
      'warning',
    )
    lane.unwatch?.()
    lane.long = timer(() => refuse(lane, job), Math.max(0, longest - ran))
  }
  // A read nobody cancelled that never ends. Its statement is stopped, or,
  // where that cannot be, its worker let go, since one held in a synchronous
  // statement hears nothing.
  let refuse = (lane: Lane, job: Job) => {
    if (lane.job !== job || lane.activity.completed(job.id)) return
    if (interrupt && lane.address != undefined) leave(lane, job)
    else stop(lane)
    job.off()
    job.reject(
      new Refused(
        `this read ran ${longest / 1000} s without an answer and was ` +
          `stopped: ${asked(job.call)}. Narrow it, or split it into ` +
          'smaller reads',
      ),
    )
    drain()
  }
  // A read its caller left that still runs `grace` ms on ends its worker.
  let overdue = (lane: Lane, job: Job) => {
    lane.overdue?.()
    lane.overdue = timer(() => {
      if (lane.job !== job || lane.activity.completed(job.id)) return
      stop(lane)
      drain()
    }, grace)
  }
  // Nobody hears this read's answer any more.
  let leave = (lane: Lane, job: Job) => {
    job.dropped = true
    if (job.sent == undefined) return
    overdue(lane, job)
    cut(lane, job)
  }
  // A read's clocks start once its worker has: `slow` for its report, and
  // `grace` for one its caller already left.
  let begin = (lane: Lane, job: Job) => {
    job.sent = now()
    job.spent = spentBy(lane)
    job.host = measure('thread-self')
    lane.unwatch = timer(() => {
      if (lane.job !== job || lane.activity.completed(job.id) || !lane.thread) {
        return
      }
      job.waitLog = waitLog()
      lane.unwatch = observe(lane.thread, job.waitLog, { now })
    }, Math.min(1000, slow))
    lane.long = timer(check(lane, job, job.sent + slow), slow)
    if (!lane.keyed && lane.address != undefined) {
      lane.turn = timer(() => {
        job.long = true
        giveWay()
      }, share)
    }
    if (job.dropped) leave(lane, job)
  }
  // The lane a read may take now. A keyed read leaves the shared lanes to the
  // queries where it can.
  let laneFor = (job: Job): Lane | undefined => {
    let free = (own: boolean) =>
      [...lanes].find((l) => !l.job && l.keyed == own)
    let shared = () =>
      free(false) ??
        ([...lanes].filter((l) => !l.keyed).length < 2 ? start() : undefined)
    if (!job.keyed) return shared()
    return free(true) ?? shared() ??
      ([...lanes].some((l) => l.keyed) ? undefined : start(true))
  }
  let give = (lane: Lane, job: Job) => {
    lane.job = job
    if (lane.started) begin(lane, job)
    lane.worker.postMessage({
      ...job.call,
      id: job.id,
      observed: !!job.trace,
    })
  }
  // Only two reads can be next: the first waiting that may run, and, where
  // that one has no lane, the first keyed one.
  let upcoming = (): { lane: Lane; job: Job } | undefined => {
    for (
      let job of [
        waiting.find((j) => !held(j)),
        waiting.find((j) => j.keyed),
      ]
    ) {
      let lane = job && laneFor(job)
      if (job && lane) return { lane, job }
    }
  }
  let drain = () => {
    while (!closed) {
      let next = upcoming()
      if (!next) return giveWay()
      waiting.splice(waiting.indexOf(next.job), 1)
      give(next.lane, next.job)
    }
  }
  let ask = (call: Call, ahead = false): Promise<unknown> => {
    if (closed) {
      return Promise.reject(new Error(shut('the reader is closed', call)))
    }
    let { signal, first = ahead, keyed: seeks, ...opts }: ReadOpts =
      ('opts' in call ? call.opts : undefined) ?? {}
    let by = asker()
    let signals = [signal, by?.signal].filter((s) => s != undefined)
    let left = () => signals.find((s) => s.aborted)
    if (left()) return Promise.reject(left()!.reason)
    return new Promise((resolve, reject) => {
      let cancel = () => {
        waiting = waiting.filter((j) => j !== job)
        job.off()
        reject(left()!.reason)
        let lane = [...lanes].find((l) => l.job === job)
        if (!lane) return
        leave(lane, job)
      }
      let job: Job = {
        id: ++next,
        call: { ...call, ...('opts' in call ? { opts } : {}) } as Call,
        resolve,
        reject,
        trace: context(),
        asker: by,
        off: () =>
          signals.forEach((s) => s.removeEventListener('abort', cancel)),
        first,
        keyed: seeks || keyed(call),
      }
      signals.forEach((s) =>
        s.addEventListener('abort', cancel, { once: true })
      )
      // A read asked first waits only behind others asked first, in order.
      let at = first ? waiting.findIndex((j) => !j.first) : -1
      if (at < 0) waiting.push(job)
      else waiting.splice(at, 0, job)
      drain()
    })
  }
  return {
    storage: {
      read: (query, opts, comps) =>
        ask({ op: 'rawRead', query, opts, comps }).then((value) =>
          value as Bundle[]
        ),
      rows: (query, opts) =>
        ask({ op: 'rawRows', query, opts }).then((value) => value as Row[]),
      get: (eids, comps, opts) =>
        ask({ op: 'rawGet', eids, comps, opts }).then((value) =>
          value as Bundle[]
        ),
      revision: () => ask({ op: 'revision' }),
      newest: (comp) => ask({ op: 'newest', comp }),
      buried: (before, page) =>
        ask({ op: 'buried', before, page }).then((value) => value as Graves),
      bindings: (...args) =>
        ask({ op: 'bindings', args }).then((value) => value as Binding[][]),
    },
    statements: {
      query: (stmt, opts) =>
        ask({ op: 'statement', stmt }, opts?.first).then((value) =>
          value as Row[]
        ),
    },
    // A reply posted and not yet heard is this thread's delay, not the lane's.
    doing: ({ brief = false } = {}) =>
      [
        ...[...lanes].map((lane) => {
          let { job, activity } = lane
          if (!job) return 'a read lane was idle'
          let what = asked(job.call) +
            (job.asker ? ` (asked by ${job.asker.door})` : '')
          return job.sent == undefined
            ? `a read lane was starting for ${what}`
            : `a read lane had ${what} for ${now() - job.sent} ms` +
              (activity.completed(job.id)
                ? ', its reply not yet heard' +
                  (brief ? '' : ` (${unheard(lane, job)})`)
                : brief
                ? ''
                : ` (${progress(lane, job)})`)
        }),
        `${waiting.length} reads waited for a lane`,
      ].join('; '),
    tool: (name, call) =>
      ask({ op: 'tool', name, call }).then((value) => value as Bundle[]),
    // Drawing only makes an answer easier to read, so one that takes too long
    // is given as stored, its eids whole, and the read is dropped like one its
    // caller left: a text slow to parse never holds a lane, or a stopping
    // server, for good.
    readable: async (answer) => {
      let late = new AbortController()
      let off = timer(() => late.abort(), draw)
      try {
        return await ask({
          op: 'readable',
          answer,
          opts: { signal: late.signal },
        }) as Bundle[]
      } catch (error) {
        if (late.signal.aborted) return answer
        throw error
      } finally {
        off()
      }
    },
    read: (query, opts) =>
      ask({ op: 'read', query: query as Taken, opts }).then((value) =>
        value as Bundle[]
      ),
    rows: (query, opts) =>
      ask({ op: 'rows', query: query as Taken, opts }).then((value) =>
        value as Row[]
      ),
    get: (eids, comps, opts) =>
      ask({ op: 'get', eids, comps, opts }).then((value) => value as Bundle[]),
    // Each half of a search on a lane of its own, at once, then its lines
    // made where its rows are read.
    search: searching(
      (words, count, semantic) =>
        Promise.all([
          ask({ op: 'hits', words, opts: { limit: count } }),
          ask({ op: 'meaning', words: semantic, opts: { limit: count } }),
        ]).then(([hits, meaning]) => ({
          words: hits as Hit[],
          meaning: meaning as MeaningHit[],
        })),
      (words, found, limit) =>
        ask({ op: 'said', words, found, opts: { limit } }).then((value) =>
          value as Bundle[]
        ),
    ),
    meaning: (words, opts) =>
      ask({ op: 'meaning', words, opts }).then((value) =>
        value as MeaningHit[]
      ),
    // Every lane, so no read waits on a worker starting: one started once the
    // web's stack sampler runs waits in its inspector before it hears anything.
    ready: () =>
      Promise.all([
        ...[1, 2].map(() => ask({ op: 'read', query: parse('.limit=1') })),
        ask({ op: 'revision' }),
      ]).then(() => {}),
    overrun: (tell) => void (told = tell),
    ending: () => {
      grace = Math.min(grace, brief)
      for (let lane of lanes) {
        let { job } = lane
        if (job?.dropped && job.sent != undefined) overdue(lane, job)
      }
    },
    close: () => {
      closed = true
      let jobs = [
        ...waiting,
        ...[...lanes].flatMap((l) => l.job ? [l.job] : []),
      ]
      waiting = []
      for (let lane of lanes) stop(lane)
      for (let job of jobs) {
        job.off()
        // A read still running when its host closes is cut off by the
        // shutdown, as the host already ended its call (`interrupt calls` in
        // ./host.ts): an interruption its tool records, not a defect.
        job.reject(
          new Interrupted(
            shut('the reader closed', job.call, job.asker),
            'signal',
          ),
        )
      }
      return Promise.resolve()
    },
  }
}
