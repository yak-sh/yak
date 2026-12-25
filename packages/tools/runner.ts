// The runner: the one place a tool function is called, and the record it
// leaves behind. A tool is a function `(call, graph) => bundles`, handed the
// call entity and nothing else about the request. A caller can invoke one
// directly and get its bundles back; what this file adds is the stored record,
// which is why callers normally go through here: the `call` entity recording
// what was asked, the `result{call, ms}` recording what came back, and the
// `execution{state}` recording that a run is in flight.
//
// The call a tool is handed is the stored one, completed: its arguments
// checked against the tool's schema and the entities they name resolved to
// eids (./args.ts), `who(call)` saying who decided the request even
// where the graph stamps nothing, and `process{pid, command, cwd}` naming the
// program running the tool on this machine. A session identifies its author,
// not its checkout: sub-agents can share a session and connection. This is a
// bundle, not a row — the stored call never wears `process`.
//
// The result entity is emitted by the declared effect's match (./vocab.json,
// @yaks/graph `emitted`), so its id is derived from the match — `call_ready(<the call>)` —
// and the same call names the same result entity in this process, in another
// process, or a year later. Running a call twice patches one entity, never
// two.
//
// Finding a call another process wrote — one nobody claimed, one scheduled for
// later — is not this file's job. That is an effect, and ./vocab.json declares
// two (`call_ready`, `call_woken`), each a query over calls; a host that runs
// effects handles both with `run.due` (@yaks/effects `handle`), one line each,
// nothing more. A call written claimed owes neither: the caller is running it.
// `drive()` runs those same two queries once, and asks for every claimed call
// with no answer besides, for explicit recovery without a durable effect pool.
//
// At most once, and how a crash is recovered: `execution{state, by}` on the
// call is the claim. The runner writes `running` with a `$was` precondition
// that the property was absent, so a second server loses the race instead of
// running the tool twice; it writes `done` or `failed` when the result is
// applied. A call asked through `call()` is written already claimed, in the
// same batch: the caller asking is the one waiting for the answer, so the
// tool runs where it asked, and every other runner (an effect of the same
// commit, another thread of the process, another process) finds the call held
// from the moment it exists. A call left `running` by a process that died has
// no result. Its recorded effect retries `due`; an explicitly requested
// `drive({ redrive: true })` also finds claimed calls, including ones written
// already claimed that owed no effect. `by` records whose claim it is:
// a runner leaves a live process's claim alone, its own owner's included,
// since a claim this runner is not running is running in another runner under
// the same name. That is also what a transcript imported from another
// machine needs: every call in it arrives already executed. The exception is
// a holder that has finished: a process
// writes its `exit` row in the last transaction it will ever write, so a call
// it left `running` has nobody coming back to finish it. That claim has
// lapsed, and the next sweep takes it the way a re-run takes one — which is
// what makes a crash recoverable now that a restarted process is a new entity
// rather than a reused name.
//
// The identity is the caller's. The bundles a tool returns are stamped with
// whoever wrote the call, never with the process running it, so authorization
// is decided about the caller. The runner's own bookkeeping — the result and
// the execution rows — belongs to the server and carries no identity at all.

import {
  type Bundle,
  type Comp,
  derivedEid,
  type Eid,
  type Graph,
  mint,
  type NamedTool,
  namedTool,
  type Ready,
  signed,
  Stale,
  type Tool,
  who,
} from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { Busy, CallError, UnfinishedCall } from './errors.ts'
export { UnfinishedCall } from './errors.ts'
import { persist } from './persist.ts'
import { carried, invoke } from './invoke.ts'
import { TOLD } from './said.ts'
import {
  answerOf,
  measuring,
  results,
  type Times,
  toolEid,
  toolRow,
  worded,
} from './result.ts'
import type { CommandRef } from './errors.ts'
import { lateness } from './late.ts'
import { asker, asking } from '@yaks/graph/asker'
import { type Clock, system } from '@yaks/fp'
import type { Vocab } from '@yaks/vocab'
import { type Registry, registryOf } from './registry.ts'

// What each call is doing right now in this process, keyed per graph, not per
// runner: a second runner over the same graph that is asked for a call in
// flight finds the first's promise instead of racing it, and an effect finds
// the call taken.
let running = new WeakMap<Graph, Map<Eid, Promise<Bundle[]>>>()
// When a deferred call first started, per graph for the same reason.
let deferrals = new WeakMap<Graph, Map<Eid, number>>()

/** A refusal as its answer says it: the code that classes it and its words. */
export type Refusal = {
  code: string
  said: string
  summary?: string
  commands?: CommandRef[]
}

type Defer = (delay: number, reason: string) => Promise<void>

/** What hears a refusal: the refusal, the call it answered and the tool. */
export type Refused = (
  refusal: Refusal,
  call: Bundle,
  tool?: string,
) => unknown

/** What a runner is built with. */
export type Opts = {
  /** what it can run: a function makes them only once a call asks for a
   * tool, so a process that runs none builds none */
  tools: Tool[] | Registry | (() => Tool[] | Registry)
  /** the graph the tools read and write, when that is not the graph the calls
   * are recorded in (a server that keeps its call records separately) */
  host?: Graph
  /** where caught failures are reported with the original thrown value, the
   * call and the tool it asked for, independently of recording its answer.
   * A refusal (a `CallError`, or an error @yaks/graph's
   * `status` puts below 500) is never reported. A service that did not
   * answer for now (status 503) is reported as a warning. A report that
   * answers a promise is awaited before the call's answer is. */
  report?: (err: unknown, call: Bundle, tool?: string) => unknown
  /** what hears each refusal a call is answered with, apart from
   * {@link report}: arguments its schema refuses, a tool named that this
   * runner lacks (answered by {@link otherwise}), the tool's own `CallError`,
   * a write the graph refuses. It is told the code and words of the refusal,
   * the call and the tool it asked for: the name the call keeps
   * (`call.name`), or else the tool that answered. Awaited like a report; what it
   * throws is reported, and never changes the call's answer. */
  refused?: Refused
  /** what answers a call naming a tool this runner does not have. Omitted,
   * nothing does: the call is left for whichever runner has that tool. */
  otherwise?: Tool
  /** which calls are this runner's to run. One it does not take is left
   * alone, the way a call naming a tool it lacks is: a transcript's calls,
   * say, which the transcript's own runner runs in the order the model asked
   * (@yaks/session). Omitted, it takes every call it has a tool for. */
  takes?: (call: Bundle) => boolean
  /** the clock a runner keeps: `result.ms` is measured by its `now`, and a
   * write storage refused is tried again after its `after` (default
   * {@link measuring}) */
  clock?: Clock
  /** keep on each result what the call waited for: `waited` before its tool
   * started, `locked` for its writes' turns and `late` for its thread. For a
   * host whose calls share one thread; it runs a timer while a tool runs. */
  times?: boolean
  /** the most characters an answer may take as JSON; past it the call is
   * refused as `too_large` (default {@link MOST}) */
  most?: number
  /** which entity this runner runs as: its claims record it in
   * `execution.by`, and a call held by anyone else is left alone — a
   * transcript imported from elsewhere arrives already executed, held by the
   * process that made the calls, and no boot pass here re-runs it. A holder
   * that has written an `exit` row holds nothing: its calls are free. A claim
   * naming this owner that this runner is not running is left alone too: it
   * is running in another runner under the same name. Omitted, this runner
   * claims anonymously and takes any call nobody else holds. */
  owner?: Eid
  /** whether a holder other than {@link owner} is known to have ended without
   * writing its `exit` (a Durable Object reset under a call): its calls are
   * free, as an exited holder's are. The host says; this package never
   * looks. */
  gone?: (holder: Eid) => boolean | Promise<boolean>
  /** whether a tool may run again for a call whose holder went without
   * answering, and may even be running it still. One that may not is ended as
   * interrupted, saying it may have run (default: every tool may) */
  repeats?: (tool: NamedTool) => boolean
  /** the program running these calls on this machine, as @yaks/process
   * records one — `{pid, command, cwd}` — put on every call a tool is handed,
   * for a tool that acts on the machine rather than the graph. The caller
   * supplies it; this package touches no runtime API and never looks it up. */
  process?: Comp
  /** Extra bundles a direct caller is owed beside a tool's answer. A plugin
   * may supply them without the tool or its transport knowing about them. */
  reply?: Reply
  /** record what a lone answer marks on the call's result, as a transcript
   * keeps it, one entry per answer (@yaks/session): a refusal is
   * `refusal{code}` beside `result{call}` and its words rather than an entity
   * of its own, and a `$said` answer's components beside its words and source
   * (an image it shows) are the result's ({@link ridden}). A defect keeps its
   * own `exception` entity either way. */
  onResult?: boolean
}

/** What a direct caller is owed beside a tool's answer: the call, what the
 * tool answered, and what the call's own write applied, in; the bundles to add
 * after that answer, out. `wrote` is the answer where the tool wrote and the
 * write was kept, so an entity it created wears the `created` its write was
 * stamped with, and it is empty for a read, a rehearsal or a refusal, whose
 * answer is entities that were there already or were never written. */
export type Reply = (
  call: Bundle,
  answer: Bundle[],
  wrote: Bundle[],
) => Promise<Bundle[]>

/** The kind a written bundle made its entity, if it made one: a created
 * entity's kind, or a kind that is a mark (@yaks/vocab `CompInfo.mark`) whose
 * `at` this write stamped, so marked for the first time. What a {@link Reply}
 * reads of `wrote` to find the entities its call made. */
export let became = (vocab: Vocab, b: Bundle): string | undefined => {
  if (b.tombstone) return undefined
  if (b.created) return vocab.kindOf(b)
  return Object.keys(b).find((c) => {
    let info = vocab.comp(c)
    return info?.kind && info.mark && (b[c] as Comp | undefined)?.at
  })
}

// What `work` answers, or what `instead` says once `cut` aborts first. An
// `instead` that says nothing leaves the answer to `work`.
let unless = (
  work: Promise<Bundle[]>,
  cut: AbortSignal | undefined,
  instead: () => Bundle[] | undefined,
): Promise<Bundle[]> => {
  if (!cut) return work
  let off!: () => void
  let gone = new Promise<Bundle[]>((done) => {
    off = () => {
      let said = instead()
      if (said) done(said)
    }
    if (cut.aborted) off()
    else cut.addEventListener('abort', off, { once: true })
  })
  return Promise.race([work, gone]).finally(() =>
    cut.removeEventListener('abort', off)
  )
}

// What a caller let go of a call still running is told: where its answer will
// be kept, and what an interruption means for it.
let outrun = (id: Eid, tool: string): Bundle => ({
  entity: { eid: '$said' },
  content: {
    body: `${tool} is still running as call ${id}, and this server is ` +
      'stopping. Its answer is kept on the call: find it by querying ' +
      `.result.call=${id}. If the server ends before the tool returns, the ` +
      'call ends interrupted, and can be asked again.',
  },
  output: { source: id },
})

/** One admitted call, retaining its tool through execution while registration
 * advertises the provider's current declaration at the stable tool identity. */
export type Invocation = {
  tool: NamedTool
  ensure: () => Promise<Bundle[]>
  /** Run it recorded. Once `cut` aborts, a stopping server's request lets go
   * of the call. One whose answer is kept is answered without its
   * {@link Reply}: the write stands, and only the extras read beside it are
   * dropped, as a stopping server drops its reads. One whose tool has not
   * returned is answered with the call, claimed and unanswered
   * ({@link pending}), and where its answer will be kept; the tool runs on,
   * and a host that closes first ends it as interrupted. */
  call: (o?: { cut?: AbortSignal }) => Promise<Bundle[]>
  /** Run a read-only tool unrecorded. Once `cut` aborts, what it is reading is
   * let go, so it holds no reader that an admitted write waits for. */
  read: (o?: { cut?: AbortSignal }) => Promise<Bundle[]>
}

/** A live runner: the rules a sweep queries, and the functions a caller
 * invokes. */
export type Runner = {
  /** the queries a deferred call is found by — the two declared effects, by
   * name */
  rules: Ready[]
  /** The shared discovery and lookup catalog. */
  registry: Registry
  admit: (asked: Bundle) => Invocation | undefined
  /** the tools it runs, named */
  tools: NamedTool[]
  /** write the `tool` rows that calls point at: the named tools', or every
   * tool's. Each row is written at most once per runner however many times it
   * is asked for, so a request handler may call it on the way into every
   * call, naming the one tool that call points at. Answers what the rows it
   * asked about were written as. */
  ensure: (names?: string[]) => Promise<Bundle[]>
  /** invoke a tool: the call in, the answer's bundles out. The call is
   * written claimed and runs here; an `$alias` eid is given a fresh one. */
  call: (asked: Bundle) => Promise<Bundle[]>
  /** Run a read-only tool without recording a call, claim, result or reply. */
  read: (asked: Bundle) => Promise<Bundle[]>
  /** Run a tool as the body of a call its caller holds and records, as a
   * session's own runner does: what the tool wrote is written, signed as the
   * call's `$actor`, and nothing is recorded of the call. Answers what a
   * direct caller reads, its {@link Reply} included; what the tool throws is
   * thrown. */
  inside: (asked: Bundle) => Promise<Bundle[]>
  /** run one call that is already in the graph: its answer if it has one, the
   * same promise if it is in flight here, nothing if a live process holds it,
   * and {@link UnfinishedCall} if it was claimed anonymously and never
   * answered */
  run: (
    call: Eid,
    opts?: { redrive?: boolean; defer?: Defer },
  ) => Promise<Bundle[]>
  /** run one call a rule selected, if it is this runner's to take: what an
   * effect handler calls. A held call, including one in flight here, or one
   * removed since selection returns an empty answer. */
  due: (
    call: Eid,
    opts?: { redrive?: boolean; defer?: Defer },
  ) => Promise<Bundle[]>
  /** Explicit recovery over eligible call identities, including unanswered
   * claims. Durable effect hosts recover recorded runs instead of sweeping. */
  drive: (opts?: { redrive?: boolean }) => Promise<Bundle[]>
  /** The calls claimed by a holder that ended without answering: what a host
   * that leaves its calls to a worker owes it a run for, instead of
   * `drive`. */
  abandoned: () => Promise<Eid[]>
  /** end every call this runner claimed and is still running, as
   * `interrupted{code}` saying `why`: what a process that is ending
   * before its tools returned writes, so no claim of its own is left to lapse
   * and run again somewhere it was never asked. Given a `holder`, the calls
   * that holder claimed and never answered instead, read from the graph: what
   * is written for a process that ended without writing it itself. One its
   * writer runs by an effect of its own (`tool_async`) is left to that effect,
   * which takes it up again. */
  interrupt: (why: string, holder?: Eid) => Promise<Bundle[]>
  /** Give an unstarted or abandoned, anonymously claimed call a result
   * without invoking its tool. A claimed call's effects may have landed. */
  interruptCall: (
    call: Eid,
    why: string,
    answer?: Bundle[],
  ) => Promise<Bundle[]>
}

/** The result and the answer a transcript keeps (`onResult`), from what a
 * call `made` and how its result `end`s in those words: a lone refusal rides
 * on the result and keeps no entity, and so does a lone `$said` answer: its
 * words are the result's words, and its other components move onto the result,
 * where a reader of the transcript's entries finds them. Its value as data rides as `result{value}`:
 * `output` on an entry says the model spoke it, and a result is the tool's.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let end = () => [{ entity: { eid: 'r' }, result: { call: 'c' } }]
 * let words = {
 *   entity: { eid: '$said' },
 *   content: { body: 'shown' },
 *   output: { source: 'c' },
 * }
 * assertEquals(ridden([{ ...words, files: { n: 1 } }], 'done', end), [
 *   [{ entity: { eid: 'r' }, result: { call: 'c' }, files: { n: 1 } }],
 *   [],
 * ])
 * let valued = { ...words, output: { source: 'c', value: { n: 1 } } }
 * assertEquals(ridden([valued], 'done', end), [
 *   [{ entity: { eid: 'r' }, result: { call: 'c', value: { n: 1 } } }],
 *   [],
 * ])
 * ```
 */
export let ridden = (
  made: Bundle[],
  state: string,
  end: (said: Bundle[]) => Bundle[],
): [Bundle[], Bundle[]] => {
  let [one, ...more] = made
  if (!one || more.length) return [end(made), made]
  if (state == 'failed' && one.refusal && !one.exception) {
    let [result, ...rest] = end(made)
    return [[{ ...result, refusal: one.refusal }, ...rest], []]
  }
  let carried = one.entity.eid == '$said'
    ? Object.keys(one).filter((k) =>
      !['entity', 'content', 'output'].includes(k) && !k.startsWith('$')
    )
    : []
  let value = one.entity.eid == '$said'
    ? (one.output as Comp | undefined)?.value
    : undefined
  // Its words are the result's own, so they keep no second row. One that says
  // more in `output` than its source and value keeps that row.
  let alone = one.entity.eid == '$said' &&
    Object.keys((one.output ?? {}) as Comp).every((k) =>
      k == 'source' || k == 'value'
    )
  if (!carried.length && value === undefined) {
    return [end(made), alone ? [] : made]
  }
  let words = Object.fromEntries(
    Object.entries(one).filter(([k]) => !carried.includes(k)),
  ) as Bundle
  let [result, ...rest] = end([words])
  return [
    [
      {
        ...result,
        ...Object.fromEntries(carried.map((k) => [k, one[k]])),
        ...value === undefined
          ? {}
          : { result: { ...result.result as Comp, value } },
      },
      ...rest,
    ],
    alone ? [] : [words],
  ]
}

// Whether a bundle is only what a tool said about the call: words and the same
// answer as data, with no component of its own to keep.
let spoken = (b: Bundle, call: Eid): boolean =>
  (b.entity.eid == '$said' ||
    b.entity.eid[0] == '$' &&
      (b.output as Comp | undefined)?.source == call) &&
  Object.keys(b).every((k) =>
    ['entity', 'content', 'output'].includes(k) || k[0] == '$'
  )

/** Whether the runner writes what `tool` answered, ending in `state`, or
 * hands the answer back as the tool built it. A read-only tool's answer is
 * entities that already exist, and writing them would patch every row the
 * query found and move its `updated` stamp; an applied tool's host has written
 * its own. So the runner writes only its bookkeeping for either. A failure is
 * written whatever the tool was: an error is worth recording. */
export let keeps = (
  tool: Pick<Tool, 'readOnly' | 'applied'>,
  state: string,
): boolean =>
  (!tool.readOnly && !tool.applied) || state == 'failed' ||
  state == 'interrupted'

/**
 * Build a runner over a graph.
 *
 * ```ts ignore
 * let r = runner(g, { tools })
 * await r.ensure()
 * // the call entity is the record; the answer is the tool's own bundles
 * let id = mint()
 * let landed = await r.call({
 *   entity: { eid: id },
 *   call: { to: toolEid('text_echo'), args: {} },
 * })
 * answerOf(landed, id)
 * ```
 *
 * Nothing polls the graph for calls. A server that wants the deferred ones too
 * handles the two effects ./vocab.json declares — `fx.handle({ [r.rule.name]:
 * (e) => run.due(e.entity.eid) })` for each of `run.rules`. A durable effect
 * pool recovers recorded runs after a crash; it needs no startup scan.
 * `drive({ redrive: true })` is explicit recovery for calls without a recorded
 * effect.
 */
export let runner = (g: Graph, opts: Opts): Runner => {
  let made: Registry | undefined
  let catalog = () => made ??= registryOf(opts.tools)
  let otherwise = opts.otherwise && namedTool(opts.otherwise)
  let clock = opts.clock ?? measuring
  let now = () => clock.now()
  let { rules: plans, held: claimed, ending } = results(g.vocab, now)
  let inflight = running.get(g) ?? new Map<Eid, Promise<Bundle[]>>()
  running.set(g, inflight)
  // `result.ms` counts every attempt of a call, the waits between them too.
  let deferred = deferrals.get(g) ?? new Map<Eid, number>()
  deferrals.set(g, deferred)
  // The calls this runner claimed and whose tool has not returned, with when
  // each started: what an interruption ends.
  let held = new Map<Eid, { call: Bundle; started: number }>()
  // Whose claim a call carries, as this runner reads it. Unclaimed, or claimed
  // with no owner named, is `free`. This owner's own claim is `mine`: one
  // this runner is not running is running in another runner under the same
  // name, or failed there, and either way the owner is not over. Another's
  // claim is `theirs` — unless its row records an `exit`, which makes the
  // claim `lapsed`: nothing is coming back to finish the call, so it is
  // taken the way a re-run takes one, claiming over `running`; so does a
  // holder the host's `gone` says is over. The holder
  // entity is fetched whole rather than queried by `.exit`, so a graph that
  // tracks no processes simply never finds one — this package reads a
  // component by name and requires nothing of the vocabulary.
  let whose = async (
    call: Bundle,
  ): Promise<'free' | 'mine' | 'lapsed' | 'theirs'> => {
    let by = (call.execution as Comp | undefined)?.by
    if (by == null) return 'free'
    // An unnamed runner's own claim still owes the unfinished-call check.
    if (!opts.owner && by == owner) return 'free'
    if (by == opts.owner) return 'mine'
    if (await opts.gone?.(by as Eid)) return 'lapsed'
    let [holder] = await g.get([String(by)], ['exit'])
    return holder?.exit ? 'lapsed' : 'theirs'
  }
  // Each tool's row, as the batch that stood it up (`ensure`): one entry per
  // tool name, several names sharing the batch they were written in.
  let stood = new WeakMap<NamedTool, Promise<Bundle[]>>()
  let registering = Promise.resolve<Bundle[]>([])
  // The rows of these tools that are missing or say something else, written.
  let standing = (some: NamedTool[]): Promise<Bundle[]> =>
    Promise.resolve(g.get(some.map((t) => toolEid(t.name)), ['tool'])).then(
      (held) => {
        let said = new Map(held.map((b) => [b.entity.eid, b.tool as Comp]))
        let stale = some.filter((t) => {
          let row = said.get(toolEid(t.name))
          return row?.name != t.name || row?.description != t.description ||
            row?.revision != t.revision
        })
        return stale.length ? g.apply(stale.map(toolRow)) : []
      },
    )

  // The answer, read back out of the graph: the result entity the rule named,
  // plus every entity recording that it came from this call. This is what a
  // caller sees when another process ran the tool. A read-only tool's answer
  // was never written, so only the result comes back for one, and the way to
  // see the answer again is to call it again.
  let recalled = async (id: Eid): Promise<Bundle[]> => {
    let result = await g.read(line`.result.call=${id}&*`)
    if (!result.length) return []
    let made = await g.read(line`.output.source=${id}&*`)
    return [...made, ...result]
  }

  // The claim this runner writes.
  let owner = opts.owner ?? mint()
  let claim = (): Comp => ({ by: owner })
  // The tool a call names, as this runner has it. A call naming a tool this
  // runner does not have is left alone: another runner may have that tool,
  // and failing the call here would be this runner's verdict on somebody
  // else's work.
  let toolOf = (call: Bundle): NamedTool | undefined =>
    opts.takes && !opts.takes(call)
      ? undefined
      : catalog().get(String((call.call as Comp).to)) ?? otherwise
  // One promise per call in flight in this process, in the map before the
  // work starts, so nothing the work sets off finds the call untaken.
  let tracked = (id: Eid, go: () => Promise<Bundle[]>): Promise<Bundle[]> => {
    let pending = Promise.resolve().then(go)
      .finally(() => inflight.delete(id))
    inflight.set(id, pending)
    return pending
  }

  // A call written and claimed in one batch, then run here. The claim is its
  // own bundle: the call is the caller's, the claim is the runner's
  // bookkeeping and carries no identity. A call somebody claimed first (only
  // a named one can be) reads the way `run` reads it.
  let born = (
    asked: Bundle,
    admitted?: NamedTool,
    cut?: AbortSignal,
  ): Promise<Bundle[]> => {
    let id = asked.entity.eid.startsWith('$') ? mint() : asked.entity.eid
    let call = { ...asked, entity: { ...asked.entity, eid: id } }
    let tool = admitted ?? toolOf(call)
    let work = tracked(id, async () => {
      if (!tool) {
        await g.apply([call])
        return []
      }
      try {
        await g.apply([call, {
          entity: { eid: id },
          execution: claim(),
          $was: { execution: { by: null } },
        }])
      } catch (error) {
        if (error instanceof Stale) return perform(id, {})
        throw error
      }
      let [stored] = await g.get([id])
      return execute(stored, tool, true, false, cut)
    })
    if (!tool) return work
    // Let go at the cut while the tool is running: what goes wrong with it
    // from then on has no caller to hear it, and is reported. A call the
    // host's close ended meanwhile answers Stale, and is over. One whose tool
    // has returned answers as it is, without its reply.
    return unless(work, cut, () => {
      if (!held.has(id)) return undefined
      work.catch((error) =>
        error instanceof Stale
          ? undefined
          : opts.report?.(error, call, tool.name)
      )
      return [
        { entity: { eid: id }, execution: claim() },
        outrun(id, tool.name),
      ]
    })
  }

  let perform = async (
    id: Eid,
    o: { redrive?: boolean; due?: boolean; defer?: Defer },
  ): Promise<Bundle[]> => {
    let [call] = await g.get([id])
    if (!call?.call) {
      if (o.due) return []
      throw new CallError('call', 'Not a call: ' + id)
    }
    // A recurring call is not one invocation: it is the row that keeps asking
    // for one. Each firing writes its own call entity, with an id derived from
    // the schedule and the instant it fired, and that new call is what runs —
    // so a finished call is never re-run, the record shows how many times the
    // schedule fired, and the schedule itself stays a standing request. A wake
    // recurs by its `every` or by its `while` (@yaks/wake). A one-shot has
    // nothing to advance and runs in place.
    let wake = call.wake as Comp | undefined
    let went = (call.fired as Comp | undefined)?.at
    if ((wake?.every || (wake?.while as unknown[] | null)?.length) && went) {
      // The firing's own call carries no wake, so whether this runner takes
      // the schedule is asked of the schedule.
      if (opts.takes && !opts.takes(call)) return []
      let asked = call.call as Comp
      let [each] = signed([{
        entity: { eid: derivedEid(`call ${id} ${went}`) },
        call: { to: asked.to, args: asked.args, source: id },
      }], who(call))
      return born(each)
    }
    let held = await recalled(id)
    if (held.length) return held
    if (call.interrupted) return []
    // A live process's claim is not this runner's to take, redrive or not,
    // its own owner's included: a claim this runner is not running is running
    // in another runner under the same name. A lapsed one is taken here and now,
    // without waiting for a boot sweep.
    let hold = await whose(call)
    if (hold == 'theirs' || hold == 'mine') return []
    let redrive = o.redrive || hold == 'lapsed'
    // A durable run may have put its claim down while waiting. The empty
    // execution record keeps call_ready from creating a second effect.
    if (call.execution && !redrive && !o.defer) {
      if (o.due) return []
      throw new UnfinishedCall(id)
    }
    let tool = toolOf(call)
    if (!tool) return []
    if (hold == 'lapsed' && opts.repeats && !opts.repeats(tool)) {
      return await lost(call)
    }
    let c = call.call as Comp
    // The claim. A runner that loses it to another has nothing to run.
    try {
      await g.apply([{
        entity: { eid: id },
        execution: claim(),
        $was: {
          execution: {
            by: redrive ? token((call.execution as Comp)?.by) : null,
          },
          call: Object.fromEntries(
            g.vocab.props('call').filter((p) => p != 'id')
              .map((p) => [p, token(c[p])]),
          ),
        },
      }])
    } catch (error) {
      if (error instanceof Stale) return []
      throw error
    }
    return execute(
      { ...call, execution: claim() },
      tool,
      false,
      false,
      undefined,
      o.defer,
    )
  }

  // Running a claimed call: the tool, its answer, and the record of both.
  let execute = async (
    call: Bundle,
    tool: NamedTool,
    direct = false,
    unrecorded = false,
    cut?: AbortSignal,
    defer?: Defer,
  ): Promise<Bundle[]> => {
    let id = call.entity.eid
    let started = deferred.get(id) ?? now()
    deferred.delete(id)
    held.set(id, { call, started })
    let locked = 0
    let since = Date.parse(String((call.created as Comp | undefined)?.at))
    // A wake's call was recorded long before it was due. A deferred one's
    // earlier attempts are in its `ms`.
    let waited = (opts.clock ?? system).now() - since - (now() - started)
    let late = opts.times ? lateness(clock) : undefined
    let kept: Times | undefined
    let times = () =>
      kept ??= late && {
        ...call.wake || !Number.isFinite(waited)
          ? {}
          : { waited: Math.max(0, Math.round(waited)) },
        locked: Math.round(locked),
        late: Math.round(late()),
      }
    let outer = asker()
    let timed = <T>(work: () => T): T =>
      late
        ? asking({
          door: tool.name,
          locked: (ms) => {
            locked += ms
            outer?.locked?.(ms)
          },
        }, work)
        : work()
    // Writing the answer, where `keeps` says to. A rehearsal's answer is what
    // a write would have been, and is not written either.
    let land = async (
      made: Bundle[],
      state: string,
      keep = keeps(tool, state),
      code?: string,
    ): Promise<Bundle[]> => {
      // Words told to the caller alone go back with the answer, unwritten.
      let told = made.filter((b) => b.entity.eid == TOLD)
      made = made.filter((b) => b.entity.eid != TOLD)
      let words: Bundle[] = []
      let end = (said: Bundle[]) =>
        ending(call, started, state, words = said, undefined, times())
      let ended: Bundle[]
      ;[ended, made] = opts.onResult
        ? ridden(made, state, end)
        : [end(made), made]
      if (unrecorded) return [...told, ...made, ...ended]
      let bundles = [
        ...(keep ? made : []),
        ...ended,
        ...code ? [{ entity: { eid: id }, interrupted: { code } }] : [],
      ]
      // An answer that is written is worded as it was written, in the same
      // transaction: each alias under the eid it became, stamped, with no
      // request keys on it, as a caller reading the result later reads it. A
      // fault's words are already its own.
      let result = ended.find((b) => b.result)!.entity
      let receipt = keep && state == 'done' && words === made
        ? (applied: Bundle[]) => [{
          entity: result,
          content: { body: worded(answerOf(applied, id)) },
        }]
        : undefined
      // A retry reports the storage error separately from the call's failure,
      // which was reported at its catch boundary before recording the answer.
      // The exception's properties are stamped: only its catcher writes them.
      let trusted = made.some((b) => b.exception)
      let landed = await persist(
        () =>
          g.apply(bundles, {
            ...trusted ? { trusted } : {},
            ...receipt ? { receipt } : {},
          }),
        (e) => opts.report?.(e, call, tool.name),
        clock,
      )
      return keep ? [...told, ...landed] : [...told, ...made, ...landed]
    }
    let wrote: Bundle[] = []
    let answered: Bundle[]
    try {
      answered = await timed(() =>
        invoke(
          call,
          tool,
          g,
          opts,
          async (made, state, keep, code) => {
            let out = await land(made, state, keep, code)
            if (state == 'done' && keeps(tool, state) && keep !== false) {
              wrote = answerOf(out, id)
            }
            return out
          },
          !!defer,
          // A recorded call's tool runs on past the cut (`born`).
          unrecorded ? cut : undefined,
        )
      )
    } catch (error) {
      if (!defer || !(error instanceof Busy)) throw error
      deferred.set(id, started)
      await g.apply([{
        entity: { eid: id },
        execution: { by: null },
        $was: { execution: { by: token(owner) } },
      }])
      await defer(error.after, error.message)
      return []
    } finally {
      times()
      held.delete(id)
    }
    if (unrecorded || !direct || !opts.reply || cut?.aborted) return answered
    try {
      return [
        ...answered,
        ...await unless(
          opts.reply(call, answerOf(answered, id), wrote),
          cut,
          () => [],
        ),
      ]
    } catch (error) {
      await opts.report?.(error, call, tool.name)
      return answered
    }
  }

  let inside: Runner['inside'] = async (asked) => {
    let tool = toolOf(asked)
    if (!tool) throw new CallError('tool', 'no such tool')
    let id = asked.entity.eid
    let report = (e: unknown) => opts.report?.(e, asked, tool.name)
    let wrote: Bundle[] = []
    let answer = await carried(
      asked,
      tool,
      g,
      opts,
      async (made, state, keep = keeps(tool, state)) => {
        // Words about the call are its caller's to record, on its result.
        // Those for the caller alone come first, as a recorded call says them.
        let told = made.filter((b) => b.entity.eid == TOLD)
        let rest = made.filter((b) => b.entity.eid != TOLD)
        let rows = rest.filter((b) => !spoken(b, id))
        if (!keep || !rows.length) return [...told, ...rest]
        wrote = await persist(() => g.apply(rows), report, clock)
        let at = rest.indexOf(rows[0])
        return [
          ...told,
          ...rest.slice(0, at),
          ...wrote,
          ...rest.slice(at).filter((b) => !rows.includes(b)),
        ]
      },
    )
    if (!opts.reply) return answer
    try {
      return [...answer, ...await opts.reply(asked, answer, wrote)]
    } catch (error) {
      await report(error)
      return answer
    }
  }

  let run: Runner['run'] = (id, o = {}) =>
    inflight.get(id) ?? tracked(id, () => perform(id, o))

  let due = async (
    id: Eid,
    o: { redrive?: boolean; defer?: Defer } = {},
  ): Promise<Bundle[]> =>
    inflight.has(id)
      ? []
      : await tracked(id, () => perform(id, { ...o, due: true }))

  // Explicit recovery selects identities only. A due call is read in perform;
  // projecting it here would load its components and computed lifecycle twice.
  // Durable hosts instead recover their recorded effect rows, without drive.
  let queued = async (): Promise<Eid[]> => {
    let out = new Set<Eid>()
    for (let p of plans) {
      let { filter } = p.plan.patterns[0]
      for (let b of await g.rows(filter)) out.add(b.eid as Eid)
    }
    for (let b of claimed ? await g.rows(claimed) : []) out.add(b.eid as Eid)
    return [...out]
  }

  let abandoned = async (): Promise<Eid[]> => {
    let out: Eid[] = []
    for (let b of claimed ? await g.rows(claimed) : []) {
      let [call] = await g.get([b.eid as Eid])
      if (!call?.call || opts.takes && !opts.takes(call)) continue
      if (await whose(call) == 'lapsed') out.push(call.entity.eid)
    }
    return out
  }

  let drive = async (o: { redrive?: boolean } = {}): Promise<Bundle[]> => {
    let out: Bundle[] = []
    for (let id of await queued()) {
      try {
        out.push(...await due(id, o))
      } catch (error) {
        if (opts.report) {
          let [call] = await g.get([id])
          let to = String((call?.call as Comp | undefined)?.to)
          await opts.report(error, call, catalog().get(to)?.name)
        }
      }
    }
    return out
  }

  // What a call that was cut off is answered, signed as its answer would be.
  let cutOff = (call: Bundle, why: string): Bundle =>
    signed([{
      entity: { eid: '$fault' },
      content: { body: why },
      output: { source: call.entity.eid },
      ...(g.vocab.comp('notice') ? { notice: {} } : {}),
    }], who(call))[0]

  // End a call its holder left, which nobody may run again.
  let lost = async (call: Bundle): Promise<Bundle[]> => {
    let said = [cutOff(
      call,
      'This call was cut off before it answered. It may have run: check ' +
        'before asking again.',
    )]
    try {
      return await g.apply([
        ...said,
        ...ending(call, undefined, 'interrupted', said),
      ])
    } catch (error) {
      if (error instanceof Stale) return []
      throw error
    }
  }

  let interruptCall = async (
    id: Eid,
    why: string,
    answer?: Bundle[],
  ): Promise<Bundle[]> => {
    let [call] = await g.get([id])
    if (!call?.call) throw new CallError('call', 'Not a call: ' + id)
    let prior = await recalled(id)
    if (prior.length) return prior
    let execution = call.execution as Comp | undefined
    if (execution && (call.interrupted || execution.by != null)) {
      throw new UnfinishedCall(id)
    }
    deferred.delete(id)
    let fault = cutOff(call, why)
    let said = execution && answer ? signed(answer, who(call)) : [fault]
    let state = execution && answer ? 'done' : 'interrupted'
    let end = (said: Bundle[]) =>
      ending(call, undefined, state, said, execution ? 'running' : null)
    let ended: Bundle[]
    ;[ended, said] = opts.onResult
      ? ridden(said, state, end)
      : [end(said), said]
    try {
      return await g.apply([...said, ...ended])
    } catch (error) {
      if (error instanceof Stale) {
        let prior = await recalled(id)
        if (prior.length) return prior
        throw new UnfinishedCall(id)
      }
      throw error
    }
  }

  let ensure = (asked: NamedTool[]) => {
    let fresh = asked.filter((t) => !stood.has(t))
    if (fresh.length) {
      let bundles = registering.catch(() => []).then(() =>
        standing(fresh.map((t) => catalog().get(t.name) ?? t))
      ).catch((error) => {
        for (let t of fresh) {
          if (stood.get(t) === bundles) stood.delete(t)
        }
        throw error
      })
      registering = bundles
      for (let t of fresh) stood.set(t, bundles)
    }
    let batches = new Set(asked.map((t) => stood.get(t)!))
    return Promise.all(batches).then((all) => all.flat())
  }
  let read = async (
    asked: Bundle,
    tool = toolOf(asked),
    cut?: AbortSignal,
  ) => {
    if (!tool?.readOnly) {
      throw new CallError('read', 'a read needs a read-only tool')
    }
    return await execute(asked, tool, false, true, cut)
  }

  return {
    rules: plans,
    get registry() {
      return catalog()
    },
    admit: (asked) => {
      let tool = toolOf(asked)
      return tool && {
        tool,
        ensure: () => ensure([catalog().get(tool.name) ?? tool]),
        call: (o) => born(asked, tool, o?.cut),
        read: (o) => read(asked, tool, o?.cut),
      }
    },
    get tools() {
      return catalog().list()
    },
    // Once per tool per runner, however many callers ask, and only the rows
    // that are missing or say something else: a tool row is the same row
    // every time (its id is derived from the name), and writing it again would
    // move an `updated` stamp for nothing — on every process that opens the
    // graph. A caller that names the tool a call points at stands up that one
    // row, which is what a server building a runner per request needs.
    ensure: (names) =>
      ensure(catalog().list().filter((t) => !names || names.includes(t.name))),
    // A direct read has no stored lifecycle and owes no write reply.
    read: (asked) => read(asked),
    // Recorded work is written claimed before the tool runs.
    call: async (asked) => {
      if (!asked.call) throw new CallError('call', 'a call needs a call')
      return await born(asked)
    },
    inside,
    run,
    due,
    drive,
    abandoned,
    // One write per call: a call whose tool returned meanwhile has moved its
    // claim on, and its own answer stands.
    interrupt: async (why, holder) => {
      let out: Bundle[] = []
      let cut: { call: Bundle; started?: number }[] = holder == null
        ? [...held.values()]
        : (await g.read(line`.execution.by=${holder}&!results&.call&*`))
          // Its writer's effect takes it up again (./result.ts `HELD`).
          .filter((call) => !call.tool_async)
          .map((call) => ({ call }))
      for (let { call, started } of cut) {
        let fault = cutOff(call, why)
        try {
          out.push(
            ...await g.apply([
              fault,
              ...ending(call, started, 'interrupted', [fault]),
            ]),
          )
        } catch (error) {
          if (!(error instanceof Stale)) throw error
        }
      }
      return out
    },
    interruptCall,
  }
}

export {
  answerOf,
  faulted,
  HELD,
  MOST,
  OPEN,
  pending,
  READY,
  RULES,
  structured,
  texts,
  toolEid,
  toolRow,
  WOKEN,
  worded,
  WORDS,
} from './result.ts'
