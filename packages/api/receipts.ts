/**
 * A keyed write and its receipt: committed once, and every resend told what
 * the first send was told.
 *
 * Every host keeps its receipts in one place, its write log (`./log.ts`),
 * plain SQLite tables on the graph's own connection, and inserts each in the
 * transaction that commits its write.
 *
 * - Every receipt is named by its writer and key (`./log.ts` `receiptKey`),
 *   so two writers' same key never meet, and an outbox key's is bound to its
 *   body. @yaks/api's own door keeps one with its graph's hooks
 *   ({@link receipts}, {@link received}); the request token is an in-process
 *   capability, not client input.
 * - A host's door over the log ({@link door}) also keeps the input it could
 *   not commit yet: while its row ceiling stopped it, while it could not
 *   start, or while it failed, and replays it in order once the object may
 *   write again; {@link landing} completes each write in the transaction
 *   that commits it.
 *
 * @module
 */
import { decode } from '@yaks/vocab/wire'
import {
  type Actor,
  type Bundle,
  type Graph,
  type Plugin,
  token,
} from '@yaks/graph'
import type { WriteLog } from '@yaks/sql'
import { Refused } from '@yaks/graph/errors'
import { published } from './publish.ts'
import { json, refuse } from './refuse.ts'
import {
  durable,
  fingerprinted,
  first,
  fits,
  IDEMPOTENCY,
  keep,
  type Kept,
  landed,
  named,
  opened,
  owned,
  parked,
  type Receipt,
  receiptKey,
  received as logged,
  remembered,
  replayed,
  said,
  type Sent,
  taken,
} from './log.ts'

// A keyed write on its way to the graph: the request its receipt is kept
// under in the log (log.ts `named`), and whether it carried no bundles.
type Asked = { receipt: Request; empty: boolean }
let pending = new Map<string, Asked>()
let requestKey = '$apiReceipt'

class Replay extends Error {
  constructor(public answer: Bundle[]) {
    super('committed write replay')
    this.name = 'Refused'
  }
}

// The log, raised once a connection (@yaks/sql `WriteLog`): a host whose schema
// names it stands already, and one that does not gains it at its first
// keyed write.
let raised = new WeakSet<object>()
const writeLog = Symbol('API write log')
type ReceiptPlugin = Plugin & { [writeLog]?: WriteLog }
let standing = (log: WriteLog) => {
  if (raised.has(log.connection)) return
  log.raise()
  raised.add(log.connection)
}

/** API-owned graph hooks over the host's write log (`log`), also loaded by
 * the box's graph facet: a keyed write's receipt is inserted in the
 * transaction that commits it, and a resend is told what it was told. */
export let receipts = (log: WriteLog): Plugin => {
  let writes = new WeakMap<object, Asked>()
  let plugin: ReceiptPlugin = {
    [writeLog]: log,
    name: '@yaks/api/receipts',
    requests: [requestKey],
    authorize: (bundles, _tx, _error, context) => {
      let marked = bundles.find((b) => requestKey in b)
      if (!marked) return bundles
      let key = marked[requestKey]
      let held = typeof key == 'string' ? pending.get(key) : undefined
      if (!held) throw new Refused('invalid API receipt capability')
      // A foresight (@yaks/graph `foreseen`) opens no transaction and keeps no
      // receipt: it is told the batch without its mark.
      if (context?.transaction) {
        let name = held.receipt.headers.get(IDEMPOTENCY)!
        // Its body bound: another body under the same key is refused here.
        let was = first(log, name, held.receipt)
        if (was?.state == 'applied') {
          let vocab = (context.graph as Graph).vocab
          throw new Replay(decode(vocab, JSON.parse(was.answer)))
        }
        writes.set(context.transaction, held)
      }
      return bundles.flatMap((b) => {
        if (!(requestKey in b)) return [b]
        let { [requestKey]: _key, ...rest } = b
        return held.empty ? [] : [rest as Bundle]
      })
    },
    hooks: {
      commit: (bundles, _tx, _error, context) => {
        let held = context?.transaction && writes.get(context.transaction)
        if (!held) return bundles
        let vocab = (context!.graph as Graph).vocab
        logged(log, { request: held.receipt }, () => published(vocab, bundles))
        return bundles
      },
    },
  }
  return plugin
}

/** Apply with a receipt named by its writer and key (log.ts `receiptKey`),
 * kept in the graph's registered write log in the write's own transaction.
 * A standalone door may supply the graph's own write log as `writes`.
 * It is kept as every receipt under
 * that key is: an outbox key's for good and bound to its exact body, since a
 * durable browser outbox may replay after an arbitrary delay, and any other's
 * for the resend window. A host with no log refuses a keyed write
 * rather than apply it without the receipt that makes a resend safe. */
export let received = async (
  graph: Graph,
  writes: WriteLog | undefined,
  key: string,
  body: string,
  actor: Actor | null,
  bundles: Bundle[],
  options: Parameters<Graph['apply']>[1],
): Promise<Bundle[]> => {
  let registered = (graph.plugins as ReceiptPlugin[]).find((p) => p[writeLog])
    ?.[writeLog]
  let log = registered ?? writes
  if (!log) throw new Refused('Idempotency-Key needs a host with a write log')
  standing(log)
  if (!registered) graph.use(receipts(log))
  if (bundles.some((b) => requestKey in b)) {
    throw new Refused('invalid API receipt capability')
  }
  let capability = crypto.randomUUID()
  pending.set(capability, {
    receipt: named(receiptKey(actor, key), token(body)!),
    empty: !bundles.length,
  })
  try {
    let marked = bundles.length
      ? bundles.map((b, i) => i ? b : { ...b, [requestKey]: capability })
      : [{
        entity: { eid: crypto.randomUUID() },
        $quiet: true,
        [requestKey]: capability,
      }]
    return await graph.apply(marked, options)
  } catch (error) {
    if (error instanceof Replay) return error.answer
    throw error
  } finally {
    pending.delete(capability)
  }
}

// ---- landing a write in its batch's transaction -----------------------------

/** A host's log and the words its answers are kept in, read as each is
 * needed: an object opens its storage again with each incarnation. */
export type Beside = {
  readonly log: WriteLog
  readonly vocab: Graph['vocab']
  now: () => number
}

/** What a commit lands: a kept write by its place in the log, a live keyed
 * request by its receipt, or neither. */
export type Mark = number | Receipt | null

/** A host's hook into its graph's commits, and the one apply it names a
 * write for. */
type ApplyBatch = (bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>

export type Landing = {
  plugin: Plugin
  during: (
    mark: Mark,
    bundles: Bundle[],
    apply: ApplyBatch,
  ) => Promise<Bundle[]>
}

/** The hook that completes a write in the transaction that commits its
 * batch: a kept write leaves the log, or stays `applied` with its answer
 * (`landed`), and a live keyed request's receipt is inserted (`received`). A
 * resend cannot see one without the other. `during` marks the batch before
 * it prepares or waits for a serving fence. Authorization binds that mark
 * to its transaction, and later effect batches carry no mark.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { graph } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 * import { open } from '@yaks/sqlite/db'
 * import { writeLog } from '@yaks/sqlite/writes'
 * import { keep } from './log.ts'
 * import { landing } from './receipts.ts'
 * let vocab = loadVocab({ $defs: { doc: { component: true, type: 'object',
 *   properties: { title: { type: 'string' } } } } })
 * let writes = writeLog(open(':memory:'))
 * writes.raise()
 * let hook = landing({ log: writes, vocab, now: Date.now })
 * let g = graph({ vocab, storage: ram(vocab), plugins: [hook.plugin] })
 * let sent = new Request('http://store/apply', { method: 'POST', body: '[]' })
 * let seq = keep(writes, sent, '[]')
 * await hook.during(seq, [{ entity: { eid: 'a' }, doc: { title: 'A' } }], g.apply)
 * equal(writes.next(), null)
 * ```
 */
export let landing = (host: Beside): Landing => {
  let receipt = '$apiLanding'
  let pending = new Map<
    string,
    { mark: Exclude<Mark, null>; empty: boolean }
  >()
  let writes = new WeakMap<object, Exclude<Mark, null>>()
  let plugin: Plugin = {
    name: '@yaks/api/log',
    requests: [receipt],
    // Logging follows a successful write and adds no admission refusal.
    admission: () => true,
    authorize: (bundles, _tx, _error, context) => {
      let marked = bundles.find((b) => receipt in b)
      if (!marked) return bundles
      let key = marked[receipt]
      let held = typeof key == 'string' ? pending.get(key) : undefined
      if (!held) throw new Refused('invalid API receipt capability')
      // A foresight lands nothing, as in `receipts`.
      if (context?.transaction) {
        if (typeof held.mark != 'number') {
          let { request } = held.mark
          let key = request.headers.get(IDEMPOTENCY)
          let was = key && first(host.log, key, request)
          if (was && was.state == 'applied') {
            throw new Replay(decode(host.vocab, JSON.parse(was.answer)))
          }
        }
        writes.set(context.transaction, held.mark)
      }
      let { [receipt]: _key, ...row } = marked
      return bundles.flatMap((b) =>
        b !== marked ? [b] : held.empty ? [] : [row as Bundle]
      )
    },
    hooks: {
      commit: (bundles, _tx, _error, context) => {
        let at = context?.transaction && writes.get(context.transaction)
        if (at != null) {
          let answer = () => published(host.vocab, bundles)
          if (typeof at == 'number') landed(host.log, at, answer, host.now)
          else logged(host.log, at, answer, host.now)
        }
        return bundles
      },
    },
  }
  return {
    plugin,
    during: async (mark, bundles, apply) => {
      if (bundles.some((b) => receipt in b)) {
        throw new Refused('invalid API receipt capability')
      }
      if (mark == null) return await apply(bundles)
      let key = crypto.randomUUID()
      pending.set(key, { mark, empty: !bundles.length })
      try {
        let marked = bundles.length
          ? [{ ...bundles[0], [receipt]: key }, ...bundles.slice(1)]
          : [{
            entity: { eid: crypto.randomUUID() },
            $quiet: true,
            [receipt]: key,
          }]
        return await apply(marked)
      } catch (error) {
        if (error instanceof Replay) return error.answer
        throw error
      } finally {
        pending.delete(key)
      }
    },
  }
}

// ---- the door a kept write comes in at, and its replay ----------------------

/** A refusal that asks to be sent again `retry.after` ms on. */
export type Halt = Error & { retry: { after: number } }

/** What keeps an object from writing for a while, given as data: its row
 * ceiling (@yaks/durable-object `bounded`), whose statements the log's own
 * still take while it is stopped. */
export type Window = {
  /** What a write would be refused with now, if anything. */
  refusal: () => Halt | null
  /** Run statements a stopped object must still take. */
  free: <T>(body: () => T) => T
  /** Whether a failure is the window's refusal. */
  stops: (error: unknown) => error is Halt
}

/** What a host lends its write log's replay ({@link replays}). */
export type Replayer = {
  readonly log: WriteLog
  now: () => number
  readonly window: Window
  /** One kept write applied, `mark` naming it to {@link landing}. */
  commit: (request: Request, mark: Mark) => Promise<Response>
  /** The object's alarm at `at`; `why` says what for. */
  arm: (at: number, why?: string) => unknown
  /** A failure, where it happened. */
  report: (error: unknown, request: string) => void
  /** A replay, or a read's wait on one, as a phase of the host's trace. */
  stage?: (
    name: 'replay' | 'settle',
    work: () => Promise<void>,
  ) => Promise<void>
  /** How long until the alarm comes back for a write kept on a failure. */
  retry?: number
}

/** What a host lends its write log's door. */
export type Host = Beside & Replayer & {
  /** The object brought up for a request: its refusal, if it can't be. */
  ready: (request: Request) => Promise<Response | null>
  /** Every other door, for a write the log does not keep. */
  serve: (request: Request) => Promise<Response>
  /** Today's authority to write, asked of a durable outbox write before its
   * receipt is told: a cached acceptance is still a write answer. */
  authorize: (request: Request) => Promise<void>
  /** Whether the log may keep a body, as said before decoding: one carrying
   * a secret's value it may not. */
  keeps: (told: string) => boolean
  /** The caller's own view of an answer. */
  answer: (request: Request, response: Response) => Promise<Response>
  /** Why the object could not start, once it could not. */
  refused: () => string | null
  /** Who sent a request, said by its headers alone: the log names a keyed
   * write by its writer (`./log.ts` `receiptKey`) before the host may have
   * started to ask anything more. */
  writer: (request: Request) => Actor | null
}

/** The replay of a host's write log ({@link replays}). */
export type Replays = {
  /** The log, from its oldest waiting write, one replay at a time. */
  drain: () => Promise<void>
  /** The log first, for a request that reads: unless the log itself failed,
   * which the alarm owns, or a replay is already running. */
  settle: () => Promise<unknown> | void
  /** A replay asked for anew, by the alarm or a person's retry: the log that
   * failed last time may stand now. */
  mend: () => Promise<void>
}

/** A host's write door over its log ({@link door}). */
export type Door = Replays & {
  /** The hook that lands each write in its batch's transaction: last among
   * the graph's, so the answer a keyed write keeps is the batch as every
   * other commit hook left it. */
  plugin: Plugin
  /** A write in at `/apply`. */
  write: (request: Request) => Promise<Response>
  /** A durable outbox write as its commit begins: today's authority asked
   * first, then the request bound to its body. Only a matching durable
   * receipt may stand in for a rehearsal (`check`), which is told what the
   * write was told; a fresh rehearsal still runs every guard and never
   * writes a receipt. */
  bound: (
    request: Request,
    text: string,
    check?: boolean,
  ) => Promise<Request | Response>
  /** A batch's commit around the host's one `apply()`, the
   * write it lands named to `plugin` for exactly that call: a live keyed
   * write is looked for once more right before it, and one already in the
   * log is told what that one was told. */
  applying: (
    request: Request,
    mark: Mark,
    bundles: Bundle[],
    apply: ApplyBatch,
  ) => Promise<Bundle[]> | Response
}

// A JSON answer's headers, for one the write log kept as text.
let JSONED = { headers: { 'content-type': 'application/json' } }

/**
 * The one drain of a host's write log, from its oldest waiting write, and
 * the live callers it answers as each lands. What it leaves `running` (a
 * reset cut it off) or `failed` is the host's to take up, since only the
 * host knows whether a write it started may be tried again: a Store asks for
 * review (log.ts `interrupted`), a Builder hears a line in the transaction
 * that lands it, so it replays one again.
 */
let replaying = (host: Replayer) => {
  let { now, report } = host
  let retry = host.retry ?? 60_000
  let stage = host.stage ?? ((_name, work) => work())
  // The replay in progress, one at a time; whether the last one stopped
  // because the log itself failed, which the alarm or the next incarnation
  // takes up; and the live callers waiting on a kept write, by its place.
  let draining: Promise<void> | null = null
  let stuck = false
  let callers = new Map<number, (answer: Response) => void>()

  let wait = () => host.window.refusal()?.retry.after ?? 0
  // The alarm, `ms` from now: when this object's window ends.
  let later = (ms: number) => host.arm(now() + ms, 'stopped')
  let tell = (seq: number, answer: Response) => {
    let caller = callers.get(seq)
    callers.delete(seq)
    caller?.(answer)
  }

  /** The answer for a write kept while this object is stopped, `ms` more,
   * and the alarm that comes back for it then. */
  let waits = (seq: number, ms: number): Response => {
    void later(ms)
    let s = Math.ceil(ms / 1000)
    let answer = parked(
      seq,
      `this app is past the rows it may write for ${s} s`,
    )
    answer.headers.set('retry-after', String(s))
    return answer
  }

  /** The caller's answer for a kept write, and the alarm that comes back for
   * it. */
  let park = (seq: number, why: string): Response => {
    void host.arm(now() + retry)
    return parked(seq, why)
  }

  /** One kept write, applied: out of the log when it commits or is refused
   * as asked, and set aside when it fails (`aside`), its failure reported
   * where the host's commit caught it. `live` is a write whose caller is
   * still here to be told its refusal; a replay's refusal has nobody to
   * tell, so it stays in the log with its reason and is reported. */
  let land = async (k: Kept, live: boolean): Promise<Response> => {
    try {
      let r = await host.commit(replayed(k), k.seq)
      // The window's to wait out (`drain`), never the write's refusal.
      if (r.status == 429 && wait()) return r
      if (r.status < 300) host.log.done(k.seq)
      else if (r.status >= 500) host.log.aside(k.seq, await said(r.clone()))
      else if (live) host.log.done(k.seq)
      else {
        let why = await said(r.clone())
        host.log.dead(k.seq, why)
        report(
          new Error(`a kept write no longer applies: ${why}`),
          'write replay',
        )
      }
      return r
    } catch (e) {
      if (host.window.stops(e)) throw e
      report(e, 'write replay')
      if (host.log.held(k.seq)) host.log.aside(k.seq, String(e))
      return refuse(e)
    }
  }

  /** The log from its oldest waiting write to its newest, one at a time. A
   * write that fails is set aside (`land`) and the ones behind it go on;
   * only the log itself failing stops the pass, and then the alarm or the
   * next incarnation starts another. Each write whose caller is still
   * waiting is answered as it lands; the ones left waiting are told they are
   * kept. */
  let drain = (): Promise<void> => {
    if (draining) return draining
    let run = async () => {
      // Yield once, so `draining` is set before the loop can end and clear
      // it: a write that arrives in between must find the loop running.
      await null
      let at: Kept | null = null
      try {
        for (let k = at = host.log.next(); k; k = at = host.log.next(k.seq)) {
          let live = callers.has(k.seq)
          host.log.started(k.seq)
          let r = await land(k, live)
          // Stopped before it applied: it waits again as it was, and every
          // write behind it with it, until the window ends.
          let ms = r.status == 429 ? wait() : 0
          if (ms) {
            let seq = k.seq
            host.window.free(() => host.log.unstarted(seq))
            tell(seq, waits(seq, ms))
            break
          }
          let kept = r.status >= 500 && host.log.held(k.seq)
          // A storage failure can escape even the log's error handler. Keep
          // the live caller reachable until every response read is done, so
          // the failure cleanup below can still answer it.
          tell(k.seq, kept ? parked(k.seq, await said(r)) : r)
        }
      } catch (e) {
        if (host.window.stops(e)) {
          let seq = at?.seq
          if (seq != null) host.window.free(() => host.log.unstarted(seq))
        } else {
          stuck = true
          report(e, 'write replay')
        }
      }
      // Synchronously after the last look at the log: nothing can be kept
      // between that look and this line without finding the loop gone.
      draining = null
      let ms = wait()
      for (let [seq, caller] of callers) {
        caller(
          ms
            ? waits(seq, ms)
            : park(seq, 'earlier writes to this app are still waiting'),
        )
      }
      if (ms && !callers.size) void later(ms)
      callers.clear()
    }
    return draining = stage('replay', run)
  }

  return {
    drain,
    tell,
    waits,
    park,
    /** Whether a replay may start now: none is running, and the log did
     * not fail last time. */
    idle: () => !stuck && !draining,
    stuck: () => stuck,
    /** What a live caller is told once its kept write lands. */
    heard: (seq: number): Promise<Response> =>
      new Promise<Response>((r) => {
        let other = callers.get(seq)
        callers.set(seq, other ? (a) => (other(a.clone()), r(a)) : r)
      }),
    settle(): Promise<unknown> | void {
      let going = draining
      if (going) return stage('settle', () => going)
      // While stopped, what the log holds waits for the alarm.
      if (wait()) return
      if (!stuck && host.log.waiting()) return drain()
    },
    mend(): Promise<void> {
      stuck = false
      return drain()
    },
  }
}

/**
 * The replay of a host's write log, for a host whose input comes in at a
 * door of its own and is kept there (log.ts `keep`): a space's Builder keeps
 * a person's lines so, and replays them one turn at a time.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { writeLog } from '@yaks/sqlite/writes'
 * import { keep } from './log.ts'
 * import { replays } from './receipts.ts'
 * let writes = writeLog(open(':memory:'))
 * writes.raise()
 * let heard: string[] = []
 * let log = replays({
 *   log: writes,
 *   now: Date.now,
 *   arm: () => {},
 *   report: () => {},
 *   window: {
 *     refusal: () => null,
 *     free: (body) => body(),
 *     stops: (_e): _e is never => false,
 *   },
 *   commit: async (r) => (heard.push(await r.text()), new Response('[]')),
 * })
 * keep(writes, new Request('http://builder/say', { method: 'POST' }), 'hello')
 * await log.drain()
 * equal([heard, writes.next()], [['hello'], null])
 * ```
 */
export let replays = (host: Replayer): Replays => {
  let { drain, settle, mend } = replaying(host)
  return { drain, settle, mend }
}

/**
 * A host's write door over its log. A live keyed write commits its mutation
 * and successful receipt together, with no transient log stages. Input that
 * cannot commit is kept and replayed in order by the one drain that runs at a
 * time ({@link replays}). A write that finds the object stopped is kept and
 * told when to look again, and the alarm armed for the window's end replays
 * it. One that finds the object refusing to start, or the log itself
 * failing, is answered 202 and waits in the log. A resend (its idempotency
 * key already in the log) is the write it repeats: told what that one was
 * told, or waiting beside it.
 */
export let door = (host: Host): Door => {
  let { now, report } = host
  let { drain, tell, waits, park, idle, stuck, heard, settle, mend } =
    replaying(host)

  /** A write that arrives while this object may not write: kept in the log,
   * which the window lets through (`free`), as `pending`, and told when to
   * look again. A resend of one kept so is told the same; one of a write the
   * log already settled waits, and hears what it was once the object
   * writes. */
  let hold = (request: Request, body: string, stop: Halt): Response => {
    let key = request.headers.get(IDEMPOTENCY)
    let was = host.window.free(() => key ? first(host.log, key, request) : null)
    if (was && was.state != 'pending' && was.state != 'running') {
      return refuse(stop)
    }
    let seq = was?.seq ??
      host.window.free(() => keep(host.log, request, body, now))
    return waits(seq, stop.retry.after)
  }

  /** A write in at `/apply`, its key named by its writer from here on. */
  let write = async (came: Request): Promise<Response> => {
    let request = owned(came, host.writer(came))
    // A binary write is kept as it came, since decoding it needs a start
    // that may not run, and is decoded as it lands.
    let { body, told } = await taken(request)
    let sent = () =>
      new Request(request, { body: opened(request.headers, body) })
    let key = request.headers.get(IDEMPOTENCY)
    let seq: number
    let was: Sent | null
    let unkept = async () => {
      let req = sent()
      return await host.ready(req) ?? host.serve(req)
    }
    if (!fits(body) || !host.keeps(told)) {
      // A browser keeps retrying its intent until acceptance. Never apply it
      // without the receipt that makes a later resend safe.
      if (durable(key)) {
        return refuse(
          new Refused(
            'outbox writes must fit in the write log and cannot carry secret values',
          ),
        )
      }
      return unkept()
    }
    // Authority is the replay's to check (the host's commit), as for every
    // kept write.
    let stop = host.window.refusal()
    if (stop) return hold(fingerprinted(request, body), body, stop)
    if (durable(key)) {
      try {
        await host.authorize(request)
        request = fingerprinted(request, body)
      } catch (e) {
        if (host.window.stops(e)) {
          return hold(fingerprinted(request, body), body, e)
        }
        return refuse(e)
      }
    }
    try {
      was = key ? first(host.log, key, request) : null
      // No pending/running row for a successful live write. Readiness may
      // yield, so check the key again afterwards and inside the commit,
      // immediately before synchronous apply. Concurrent same-key requests
      // cannot mutate twice.
      if (!was && key) {
        let no = await host.ready(request)
        was = key ? first(host.log, key, request) : null
        if (!was && !no && idle() && !host.log.waiting()) {
          let r = await host.commit(sent(), { request })
          // Its transaction unwound when the window refused it mid-way.
          let stop = r.status == 429 ? host.window.refusal() : null
          if (stop) return hold(request, body, stop)
          if (r.status < 500) return host.answer(request, r)
          // An error after the transaction must not enqueue its mutation
          // again.
          let committed = key ? first(host.log, key, request) : null
          if (committed?.state == 'applied') {
            return host.answer(request, new Response(committed.answer, JSONED))
          }
          seq = keep(host.log, request, body, now)
          host.log.aside(seq, await said(r.clone()))
          return park(seq, await said(r))
        }
      }
      seq = was?.seq ?? keep(host.log, request, body, now)
    } catch (e) {
      if (e instanceof Refused) {
        return (e as Refused & { status?: number }).status == 503
          ? json({ error: e.name, message: e.message }, 503)
          : refuse(e)
      }
      if (host.window.stops(e)) return hold(request, body, e)
      report(e, 'write log')
      // Readiness can throw too. Keep that input if storage still works;
      // never bypass a keyed receipt after an error and risk a second
      // mutation.
      if (key) {
        try {
          let was = first(host.log, key, request)
          if (was?.state == 'applied') {
            return host.answer(request, new Response(was.answer, JSONED))
          }
          let seq = was?.seq ?? keep(host.log, request, body, now)
          host.log.aside(seq, String(e))
          return park(seq, String(e))
        } catch {
          return refuse(e)
        }
      }
      return unkept()
    }
    if (was?.state == 'applied') {
      return host.answer(request, new Response(was.answer, JSONED))
    }
    if (was?.state == 'refused') return refuse(new Refused(was.why))
    if (was?.state == 'failed') return parked(seq, was.why, was.audit)
    if (was?.state == 'interrupted' || was?.state == 'unreviewed') {
      return parked(seq, was.why, true)
    }
    // Heard before yielding, so a replay a startup effect drains meanwhile
    // answers it and treats its refusal as a live one.
    let answer = heard(seq)
    let no = await host.ready(request)
    if (no || stuck()) {
      tell(
        seq,
        park(
          seq,
          no
            ? host.refused() ?? 'this app could not start'
            : 'earlier writes to this app are still waiting',
        ),
      )
    } else void drain()
    return answer.then((response) => host.answer(request, response))
  }

  let { plugin, during } = landing(host)

  return {
    plugin,
    write,
    drain,
    async bound(
      request: Request,
      text: string,
      check = false,
    ): Promise<Request | Response> {
      let key = request.headers.get(IDEMPOTENCY)
      if (!durable(key)) return request
      await host.authorize(request)
      request = fingerprinted(request, text)
      // A rehearsal never comes in at `write`: its key is named here.
      let answer = check
        ? remembered(host.log, receiptKey(host.writer(request), key!), request)
        : null
      return answer ? host.answer(request, answer) : request
    },
    applying(request, mark, bundles, apply) {
      if (mark != null && typeof mark != 'number') {
        let key = mark.request.headers.get(IDEMPOTENCY)
        let was = key ? first(host.log, key, request) : null
        if (was?.state == 'applied') return new Response(was.answer, JSONED)
        if (was) return parked(was.seq, was.why, was.audit)
      }
      return during(mark, bundles, apply)
    },
    settle,
    mend,
  }
}
