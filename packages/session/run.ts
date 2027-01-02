import { anySignal } from '@yaks/fp'
import { line, sub } from '@yaks/query'
import { derivedEid } from '@yaks/graph/identity'
// Hosted transcripts advance through independently owed effects: session_run
// owns one model/context step and session_tool owns one call. Committed inputs,
// completed requests, context checkpoints and final tool results owe the next
// step. The session lease covers one step, and the tool runner claims each call.
// A standalone consumer without a durable pool can explicitly settle a turn.

import type { Attempt, Event, Handlers } from '@yaks/effects'
import {
  effectInvocation,
  enqueue,
  held as lease,
  HOLD,
  holding,
} from '@yaks/effects'
import type { Bundle, Comp, Eid, Graph, ReadTx } from '@yaks/graph'
import { guarded, token } from '@yaks/graph/guard'
import { effectsIn } from '@yaks/vocab'
import { Interrupted } from '@yaks/tools/errors'
import { actionable, exceptionOf } from '@yaks/tools/fault'
import { OPEN } from '@yaks/tools/result'
import {
  dependents,
  settled,
  statusComps,
  statusOf as taskStatus,
} from '@yaks/task'
import {
  active,
  activeChildren,
  admitNext,
  dispatchStatus,
  queue,
  swap,
  tail,
} from './admission.ts'
import { type ChildLimits, deliverChild, spawnChild } from './children.ts'
import { Bounced } from './bounce.ts'
import { workingChildren } from './working.ts'
import { answered, finished } from './finished.ts'
import { occurred } from './occurred.ts'
import { briefTask } from './opening.ts'
import { assignment, quietSince, readyToEnd, tailOf } from './task-session.ts'
import { CLAIM } from './comp.ts'
import { takers } from './lease.ts'
import { ASK, STOP_ENTRY } from './native.ts'
import {
  currentStatus,
  type Deps,
  moved,
  ownNewest,
  react,
  type Reading,
  reading,
  retryingStep,
  type Step,
} from './react.ts'
import { hasAsk, openOf, receiptOf, usingOf } from './reach.ts'
import { answers, outside } from './providers.ts'
import {
  kindOf,
  openCalls,
  seqOf,
  statusOf,
  type TranscriptStatus,
} from './state.ts'
import { UnknownSession } from './unknown.ts'
import { type Naming, replies, said } from './answer.ts'
import {
  cleanEnd,
  requested,
  rouse,
  type Starter,
  unlinked,
  waits,
  wake,
} from './wake.ts'
import { type Telling, watch } from './watch.ts'
import { text } from './texted.ts'
import { failedBrief, knock } from './woken.ts'
import { checkSpend, claimedWork, stopAtSpendLimit } from './spend-check.ts'
import { help } from './help.ts'
import { HELPING } from './routine.ts'
import { completeCompact } from './compact_ask.ts'
import { attemptState } from './attempt.ts'
import { leave } from './queue.ts'
import { WAITS } from './waits.ts'
import { draining } from './draining.ts'

/** What a host lends the runner: how a step is taken (./react.ts `Deps`), the
 * bound on children, and who is running it. */
export type Runner = Deps & ChildLimits & {
  /** the process running it: what a transcript's lease names as its holder,
   * so it must be an entity in the graph */
  holder: Eid
  /** whether this host answers a transcript asking with this `using`
   * (./providers.ts `answers`); one it does not is left to whoever does */
  answers?: (
    using: Comp | undefined,
    session?: Eid,
  ) => boolean | Promise<boolean>
  /** how long a transcript this host does not answer yet waits before
   * `answers` is asked again (ms, a second where absent) */
  waiting?: number
  /** each step, as it lands */
  each?: (step: Step, session?: string) => void | Promise<void>
  /** Reconcile a settled reply before terminal delivery. True when it
   * queued another turn. Replayed along with terminal delivery. */
  recoverSettled?: (session: Eid) => Promise<boolean>
  /** a transcript that ended (settled, failed or stopped), however it did: a
   * step's end, or a stop written while it rested. Told again on a later pass
   * that finds it ended, so what it does is idempotent (./answer.ts
   * `answerOf` reads its answer). */
  ended?: (session: Eid) => Promise<void>
  /** who a failed turn's words name, where its answer is kept on a task
   * (./finished.ts `answered`) */
  naming?: Naming
  /** say in each report the model that did the work and what it cost at list
   * price (./cost-line.ts). Off unless asked: a report is also what a hosted
   * conversation shows its person, who does not pay by the request. */
  costs?: boolean
  /** a reply said while newer words wait, so the turn carries on to them:
   * what the reply answers goes back now, read as `ended`'s is (./answer.ts
   * `answerOf`), and the newer words are the next reply's */
  replied?: (session: Eid) => Promise<void>
  /** a session that is over (ended, stopped or failed), or gone from the
   * graph: end what it left running. Told by `session_release`, again on each
   * later event of that session, so what it does is idempotent. */
  over?: (session: Eid) => Promise<void>
  /** reconcile borrowed resources after this pass releases its lease */
  idle?: (session: Eid) => Promise<void>
  /** told once a step holds its transcript's lease and before it reads any of
   * it: where each read is a round trip, a host fetches here what the step will
   * read ({@link stepReads}) in one */
  leased?: (session: Eid) => Promise<void>
  /** how long a transcript's lease stands between renewals (ms) */
  hold?: number
  /** whether a holder of a transcript's lease is known to have ended without
   * letting go, so its run is had now (@yaks/effects `HoldOpts.gone`) */
  gone?: (holder: Eid) => boolean | Promise<boolean>
  /** how long the step in flight may go on once `stopping` aborts (ms, ten
   * seconds where absent) before it is handed to the next worker */
  grace?: number
  /** how often a running step looks for a withdrawal of its request (ms) */
  look?: number
}

/** What a transcript's lease is named under: `@yaks/session/run/<eid>`. */
export let RUN = '@yaks/session/run'

let ENDED: TranscriptStatus[] = ['settled', 'failed', 'stopped']

// A background call some runner claimed and nothing has answered. The marks of
// a call that ended come first, so a start reads the calls still open rather
// than every background call the store ever ran.
let HELD = line`${sub(OPEN)}&.tool_async&.entry&.call&!results`

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let one = async (
  g: Graph,
  eid: Eid,
  names: string[],
): Promise<Bundle | undefined> =>
  (await g.get([eid], names.filter((name) => g.vocab.comp(name))))[0]

// Routing needs presence, not a session's computed status and transcript cost.
let isSession = async (g: Graph, eid: Eid): Promise<boolean> =>
  Number((await g.rows(line`.entity.eid=${eid}&.session&.count`))[0]?.n ?? 0) >
    0

let admission = ['spawned', 'dispatch', 'admitted', 'waiting', WAITS]

type Seen = { seq: number; waiting?: Step['waiting'] }

// The newest entry's seq, with the receipt checked by a hosted pending step:
// receipt mutations leave entry positions unchanged.
let newest = async (g: Graph, session: Eid): Promise<Seen> => {
  let [last] = await g.read(
    line`.entry.session=${session}&.order=-entry.seq&.limit=1`,
  )
  return { seq: last ? seqOf(last) : 0 }
}

// Whether transcripts here can hold tasks at all: a graph that has tasks and
// no claims (an app's store) has no task a transcript could be holding.
let holds = (g: Graph) =>
  g.vocab.comps.includes('task') && g.vocab.comps.includes(CLAIM)

// Keep the final reply and every child receipt before closing. A new input
// arriving during these reads belongs to another turn, not to this closure.
let closeTask = async (g: Graph, session: Eid, task: Eid, tail: number) => {
  if (!await readyToEnd(g, task) || await workingChildren(g, session)) return
  await g.apply(
    [{ entity: { eid: session }, session: { ended: true, task } }],
    {
      trusted: true,
      stamp: false,
      below: quietSince(session, tail),
    },
  )
}

// How a tree its holder was started on works itself: a ready step nobody holds
// gets a helper of the holder's, on the tier the step names (`using{grade}`)
// or else the holder's own model, through the admission every helper takes. It
// is named for the step, so a tree starts each step once: one that ends
// unfinished is its holder's to decide (./dependencies.ts). Its first words
// are marked as handed work, which waits for its account's pace (./react.ts).
let stepping = (g: Graph, r: Runner | Promise<Runner>): Starter =>
async (
  parent,
  task,
) => {
  let { eid } = task.entity
  let grade = comp(task, 'using')?.grade
  try {
    await spawnChild(
      g,
      parent,
      {
        task: eid,
        report: 'record',
        handed: true,
        ...grade ? { model: grade } : {},
      },
      await r,
      derivedEid(`tree step ${eid}`),
    )
  } catch (error) {
    // Somebody took it meanwhile.
    if (!(error instanceof Bounced)) throw error
  }
}

// A transcript that has ended: its parent told, its dispatch settled, and its
// place among the children given to the next. The parent is told first, so a
// run cut short between the two leaves the child still `active`, which the
// queued recovery can run again, and telling is idempotent.
let ended = async (g: Graph, session: Eid, r: Runner) => {
  await rouse(g, session, {}, stepping(g, r))
  let task = holds(g) ? await assignment(g, session) : undefined
  let tail = task ? await tailOf(g, session) : undefined
  let status = await currentStatus(g, session)
  if (!ENDED.includes(status)) return
  // A task made from a caller's words is done with its helper's report, before
  // a host asks after work left open: nobody told the helper to close it.
  if (status == 'settled' && task == briefTask(session)) {
    await finished(g, session, r.costs)
  }
  if (status == 'settled' && r.recoverSettled) {
    if (g.vocab.comp('spend_alert') && await claimedWork(g, session)) {
      await stopAtSpendLimit(g, session)
      status = await currentStatus(g, session)
      if (!ENDED.includes(status)) return
    }
    if (status == 'settled' && await r.recoverSettled(session)) {
      // A stop that overtook recovery still needs terminal delivery: its
      // wake may have joined this pass rather than starting another one.
      status = await currentStatus(g, session)
      if (status != 'stopped' && status != 'failed') return
    }
  }
  await r.ended?.(session)
  await occurred(g, session, status)
  // A native helper's ending is what a managed one's exit is to it.
  if (
    declared(g, 'session_help') && (await one(g, session, [HELPING]))?.[HELPING]
  ) {
    await help(g, session)
  }
  // A native run a spawn started tells whoever started it, as an outside
  // run's exit does (./finished.ts).
  if (task && tail) await closeTask(g, session, task, tail)
  await finished(g, session, r.costs)
  await answered(g, session, r.naming)
  if (g.vocab.comp('provisional')) {
    let owed = await g.read(
      line`.entry.session=${session}&.ask&.provisional`,
    )
    if (owed.length) {
      await g.apply(
        owed.map((b) => ({
          entity: b.entity,
          provisional: null,
        })),
        { trusted: true },
      )
    }
  }
  let self = await one(g, session, admission)
  let d = comp(self, 'dispatch')
  if (self?.[WAITS]) await leave(g, session)
  let parent = comp(self, 'spawned')?.parent as Eid | undefined
  if (parent) await deliverChild(g, session, undefined, r.costs)
  if (!d || dispatchStatus(self) == 'settled') return
  let recheck = parent && g.vocab.comp('effect') && await assignment(g, parent)
    ? [effectInvocation('session_run', parent)]
    : []
  await swap(g, session, dispatchStatus(self), { state: 'settled' }, recheck)
  // A parent that settled while this child worked held its own report.
  if (parent) {
    if ((await one(g, parent, ['spawned']))?.spawned) {
      await deliverChild(g, parent, undefined, r.costs)
    }
  }
  await admitNext(g, r)
}

// Whether a child may run now. One without `spawned` is a root and always
// may; a queued one runs once it is among the oldest the bound leaves room
// for; a settled one given more to do rejoins the tail. A child's preparation
// (a checkout of its own, say) is done once, by the run that admits it.
let admitted = async (g: Graph, session: Eid, r: Runner) => {
  let self = await one(g, session, admission)
  let d = comp(self, 'dispatch')
  if (!self?.spawned) return true
  if (!d) {
    // Imports can have spawned{parent,call}. The pool's canonical native input
    // identifies a returning child by convention, not as a security boundary.
    let input = await one(g, `${session}:input`, [
      'entry',
      'content',
      'using',
      'lines',
      'output',
      'call',
      'result',
    ])
    if (
      comp(input, 'entry')?.session != session || !input?.using ||
      !input.content || input.lines || input.output || input.call ||
      input.result
    ) return true
    let queued = await guarded(g, [{
      entity: { eid: session },
      // Expansion writers retain legacy state until the explicit cutover.
      dispatch: { state: 'queued', order: await tail(g) },
      $was: {
        dispatch: { state: null, args: null, order: null },
        spawned: {
          parent: token(comp(self, 'spawned')?.parent),
          call: token(comp(self, 'spawned')?.call),
        },
      },
    }, {
      entity: input.entity,
      $was: Object.fromEntries(
        ['entry', 'content', 'using', 'lines', 'output', 'call', 'result']
          .filter((name) => g.vocab.comps.includes(name))
          .map((name) => [
            name,
            Object.fromEntries(
              g.vocab.props(name)
                .filter((prop) => !g.vocab.prop(name, prop)?.computed)
                .map((prop) => [prop, token(comp(input, name)?.[prop])]),
            ),
          ]),
      ),
    }], { trusted: true })
    if (!queued) return false
    self = await one(g, session, admission)
    d = comp(self, 'dispatch')
  }
  if (dispatchStatus(self) == 'settled') {
    let order = await tail(g)
    if (!await swap(g, session, 'settled', { state: 'queued', order })) {
      return false
    }
    self = await one(g, session, admission)
  }
  // A live wait owns this lease. Recovery has lost its reacquisition closure,
  // so requeue then attempt bounded admission in this same pass (no lost wake).
  if (dispatchStatus(self) == 'waiting') {
    if (!await swap(g, session, 'waiting', { state: 'queued' })) return false
    self = await one(g, session, admission)
  }
  if (dispatchStatus(self) == 'queued') {
    let free = (r.maxChildren ?? 32) - await active(g)
    let ahead = (await queue(g)).findIndex((b) => b.entity.eid == session)
    if (ahead < 0 || ahead >= free) return false
    if (!await swap(g, session, 'queued', { state: 'active' })) return false
  }
  if (typeof d?.args != 'string') return true
  try {
    let prepared = await r.prepareChild?.({
      parent: String(comp(self, 'spawned')?.parent),
      child: session,
      args: JSON.parse(d.args),
    }) ?? {}
    await g.apply([{
      entity: { eid: session },
      ...prepared,
      dispatch: { args: null },
    }], { trusted: true })
    return true
  } catch (err) {
    let retry = retryingStep(r, err, session, 'prepare')
    if (retry) throw retry
    if (actionable(String(exceptionOf(err).value))) {
      r.report?.(err, session, 'prepare')
    }
    await g.apply([{
      entity: { eid: session },
      dispatch: { args: null },
    }, {
      entity: { eid: derivedEid(`${session}:preparation-error`) },
      entry: { session },
      exception: exceptionOf(err),
      content: { body: String(err) },
    }, {
      entity: { eid: derivedEid(`${session}:preparation-stop`) },
      entry: { session },
      [STOP_ENTRY]: {},
    }], { trusted: true })
    await ended(g, session, r)
    return false
  }
}

// Whether a stop was written to a transcript since `since`: the person
// watching pressed Stop. A graceful one lets what is in flight finish.
let halted = async (
  g: Graph,
  session: Eid,
  since: number,
): Promise<boolean> =>
  (await g.read(
    line`.entry.session=${session}&.${STOP_ENTRY}&.entry.seq>${since}&*`,
  )).some((b) => !comp(b, STOP_ENTRY)?.graceful)

// Whether the step in flight has been withdrawn: a stop written since it
// began, or a `cancel` entry naming an attempt that is still in flight.
let withdrawn = async (
  g: Graph,
  session: Eid,
  since: number,
): Promise<boolean> => {
  if (await halted(g, session, since)) return true
  let said = await g.read(line`.entry.session=${session}&.cancel&*`)
  if (!said.length) return false
  let targets = said.map((b) => String(comp(b, 'cancel')?.target))
  let found = await g.get(targets)
  return found.some((b) => comp(b, 'attempt')?.state == 'inflight')
}

// How each step and background call in flight here looks for a withdrawal, by
// transcript. A stop or cancel written to a transcript owes it a run, and a run
// owed where one is going looks at once (`answer`), so a withdrawal written in
// this process lands now; one written elsewhere is seen on the next tick.
let looks = new WeakMap<Graph, Map<Eid, Set<() => void>>>()
let looking = (g: Graph) => {
  let here = looks.get(g)
  if (!here) looks.set(g, here = new Map())
  return here
}
let lookNow = (g: Graph, session: Eid) => {
  for (let look of looking(g).get(session) ?? []) look()
}

// Abort `stop` once `gone` says what it stands for was withdrawn. Answers how
// to stop looking.
let watching = (
  g: Graph,
  session: Eid,
  r: Runner,
  stop: AbortController,
  gone: () => Promise<boolean>,
): () => void => {
  // A store that stops answering fails every look, one a second from each step
  // in flight. That is one failure, told once until a look is answered.
  let told = false
  let look = () =>
    void gone().then(
      (yes) => {
        told = false
        if (!yes) return
        stop.abort(
          new Interrupted(
            'Stopped before this tool finished. What it had already started ' +
              'may have completed.',
            'withdrawn',
          ),
        )
      },
      (err) => {
        if (told) return
        told = true
        r.report?.(err, session, 'withdrawal')
      },
    )
  let here = looking(g)
  let all = here.get(session)
  if (!all) here.set(session, all = new Set())
  all.add(look)
  let tick = setInterval(look, r.look ?? 1000)
  return () => {
    clearInterval(tick)
    all.delete(look)
    if (!all.size && here.get(session) == all) here.delete(session)
  }
}

// One step, aborted if it is withdrawn while it runs: its model request and
// its tool calls alike.
let step = async (
  g: Graph,
  session: Eid,
  r: Runner,
  read?: Reading,
): Promise<Step> => {
  let stop = new AbortController()
  let signal = r.signal ? anySignal([r.signal, stop.signal]) : stop.signal
  let since = (await newest(g, session)).seq
  let unwatch = watching(
    g,
    session,
    r,
    stop,
    () => withdrawn(g, session, since),
  )
  let drained = draining(r.stopping, stop, r.clock, r.grace)
  try {
    return await react(
      g,
      session,
      { ...r, owner: r.owner ?? r.holder, signal },
      read,
    )
  } finally {
    drained()
    unwatch()
  }
}

// Whether a task the transcript holds was cancelled.
let dropped = async (g: Graph, session: Eid): Promise<boolean> => {
  if (!holds(g)) return false
  if (
    (await g.read(
      line`.task&.claim.session=${session}&.cancelled&.fields=entity.eid`,
    )).length
  ) return true
  // The cancellation may have already released the claim. A transcript
  // still waiting to start must not take a turn on its cancelled assignment.
  if (!g.vocab.comp(WAITS) || !(await one(g, session, [WAITS]))?.[WAITS]) {
    return false
  }
  let task = await assignment(g, session)
  return !!task && !!(await one(g, task, ['cancelled']))?.cancelled
}

// A cancelled task withdraws the work its transcript was doing: it stops the
// transcript, unless the status it was read in is stopped already. Answers
// whether it did.
let cancelled = async (
  g: Graph,
  session: Eid,
  status: TranscriptStatus,
): Promise<boolean> => {
  if (status == 'stopped' || !await dropped(g, session)) return false
  let waits = g.vocab.comp(WAITS)
  await g.apply([
    {
      entity: { eid: derivedEid(`${session}:cancelled`) },
      entry: { session },
      [STOP_ENTRY]: {},
    },
    ...waits ? [{ entity: { eid: session }, [WAITS]: null }] : [],
    // The steps of its tree still waiting to start go with it.
    ...(await unstarted(g, session)).flatMap((child) => [
      {
        entity: { eid: derivedEid(`${child}:cancelled`) },
        entry: { session: child },
        [STOP_ENTRY]: {},
        content: {
          body: 'Not run: the task this was started under was cancelled.',
        },
      },
      ...waits ? [{ entity: { eid: child }, [WAITS]: null }] : [],
    ]),
  ], { trusted: true })
  return true
}

// The helpers a session started that have asked their model nothing yet and
// were not stopped: queued for a place or for capacity, their work unbegun.
let unstarted = async (g: Graph, session: Eid): Promise<Eid[]> => {
  if (!g.vocab.prop('spawned', 'parent') || !g.vocab.comp(ASK)) return []
  let children = await g.read(
    line`.spawned.parent=${session}&.fields=entity.eid`,
  )
  let idle: Eid[] = []
  for (let { entity: { eid } } of children) {
    let begun = await g.read(
      line`.entry.session=${eid}&(.${ASK}|.${STOP_ENTRY})&.limit=1&.fields=entity.eid`,
    )
    if (!begun.length) idle.push(eid)
  }
  return idle
}

// The status a pass that takes no step from it starts in.
let prepared = async (g: Graph, session: Eid) => {
  let status = await currentStatus(g, session)
  return await cancelled(g, session, status)
    ? await currentStatus(g, session)
    : status
}

// What a tool call's pass reads of its transcript, once (./react.ts
// `reading`), and the status the call starts in: every check before the call
// judges the reading the call then acts on.
let readied = async (
  g: Graph,
  session: Eid,
  deps: Deps,
): Promise<{ read: Reading; status: TranscriptStatus }> => {
  let said = (read: Reading) =>
    read.status ?? statusOf(read.entries, { ended: read.ended })
  let [read, drop] = await Promise.all([
    reading(g, session, deps),
    dropped(g, session),
  ])
  if (drop && await cancelled(g, session, said(read))) {
    read = await reading(g, session, deps)
  }
  return { read, status: said(read) }
}

// A step that said a reply while newer words wait: its turn carries on, and
// what the reply answers goes back now (`Runner.replied`). Prose said beside
// a call is no reply: the turn is pending on its call, and its reply is yet
// to come (./answer.ts `replies`). A call the model streamed was written as
// it spoke, before the step's own lines, so it is read where it stands.
let carried = async (g: Graph, session: Eid, s: Step, r: Runner) => {
  if (s.status != 'pending') return
  let words = s.added.filter(said)
  if (!words.length) return
  let asks = [
    ...new Set(words.flatMap((b) => {
      let source = comp(b, 'output')?.source
      return source ? [String(source)] : []
    })),
  ]
  let calls = asks.length
    ? await g.read(line`.call.source=${asks}&.fields=call`)
    : []
  if (!words.some(replies([...calls, ...s.added]))) return
  await r.replied?.(session)
  await answered(g, session, r.naming, true)
}

// The steps a held transcript takes: until one does nothing, or it ends.
// Answers the newest seq it saw.
let turns = async (g: Graph, session: Eid, r: Runner): Promise<Seen> => {
  // A terminal transcript owes no model step. Use the already-derived fact
  // before loading all entry marks; old unresolved calls still keep settled
  // transcripts runnable and are queried explicitly when that matters.
  let status = await prepared(g, session)
  let older = status == 'settled' &&
    (await openOf(g, session)).some((b) => comp(b, 'entry')?.session == session)
  if (ENDED.includes(status) && !older) {
    await ended(g, session, r)
    if (await currentStatus(g, session) != 'pending') return newest(g, session)
  }
  if (!await admitted(g, session, r)) return newest(g, session)
  while (!r.stopping?.aborted) {
    // A renewal timer notices a lost lease eventually; this read closes the
    // gap between one completed step and the next.
    let owner = await lease(g, `${RUN}/${session}`)
    if (owner && owner.holder != r.holder) break
    let s = await step(g, session, r)
    await r.each?.(s, String(session))
    if (s.did != 'nothing') await r.attempt?.progressed()
    if (ENDED.includes(s.status)) {
      await ended(g, session, r)
      if (await currentStatus(g, session) == 'pending') continue
      break
    }
    await carried(g, session, s, r)
    if (s.did == 'nothing') {
      return { ...await newest(g, session), waiting: s.waiting }
    }
  }
  return newest(g, session)
}

// The transcript's lease, taken for one run and renewed while it goes; a
// lease another process takes from it stops the run between steps, as leaving
// does. Answers the newest seq the run saw, or `null` where somebody else
// holds it.
let held = async (
  g: Graph,
  session: Eid,
  r: Runner,
): Promise<Seen | null> => {
  let seen = await holding(g, `${RUN}/${session}`, {
    holder: r.holder,
    hold: r.hold ?? HOLD,
    gone: r.gone,
    signal: r.stopping ?? new AbortController().signal,
    wait: false,
    report: (err) => r.report?.(err, session, 'lease'),
  }, (stopping) => turns(g, session, { ...r, stopping }))
  return seen ?? null
}

// Whether an entry or hosted receipt changed since the pass last checked it.
let owed = async (g: Graph, session: Eid, seen: Seen) => {
  let changed = (await newest(g, session)).seq > seen.seq
  if (!changed && seen.waiting) {
    let [ask] = await g.get([seen.waiting.call], ['inference', 'attempt'])
    let receipt = comp(ask, 'inference')?.receipt
    changed = comp(ask, 'attempt')?.by != null && !!receipt &&
      receipt != seen.waiting.receipt
  }
  if (!changed) return false
  let status = await currentStatus(g, session)
  return status == 'pending' || status == 'running'
}

type Pass = { again: boolean; done: Promise<void> }
let passes = new WeakMap<Graph, Map<Eid, Pass>>()
let going = (g: Graph) => {
  let here = passes.get(g)
  if (!here) passes.set(g, here = new Map())
  return here
}

/**
 * Run a transcript until it has nothing more to do: every step it is owed,
 * under its lease. Where this process is already running it, the pass going
 * looks again when it is done, and this answers when that pass does; where
 * another process holds it, this answers at once.
 *
 * ```ts
 * import { settle } from '@yaks/session'
 *
 * // await settle(graph, session, { holder: me, model, tools })
 * ```
 */
export let settle = (g: Graph, session: Eid, r: Runner): Promise<void> => {
  let here = going(g)
  let pass = here.get(session)
  if (pass) {
    pass.again = true
    return pass.done
  }
  let p: Pass = { again: true, done: Promise.resolve() }
  here.set(session, p)
  // Two passes here over one transcript, a settle and an advance, go one after
  // the other, the later waiting on the earlier: the lease, held under this
  // process's one holder, does not keep them apart.
  let first = advancing(g).get(session)?.done
  p.done = (async () => {
    try {
      await first?.catch(() => {})
      while (p.again && !r.stopping?.aborted) {
        p.again = false
        let seen = await held(g, session, r)
        if (seen == null) return
        if (await owed(g, session, seen)) p.again = true
      }
    } finally {
      here.delete(session)
      // A replacement may have polled before the old worker drained.
      if (r.stopping?.aborted && g.vocab.comp('effect')) {
        let status = await currentStatus(g, session)
        if (['pending', 'running', 'queued'].includes(status)) {
          await enqueue(g, 'session_run', session)
        }
      }
      await r.idle?.(session)
    }
  })()
  return p.done
}

/** Whether a transcript is being run by this process right now. */
export let runningHere = (g: Graph, session: Eid): boolean =>
  going(g).has(session) || advancing(g).has(session)

/** Whether a native pass still owns work, here or in another process. */
export let runningAt = async (g: Graph, session: Eid): Promise<boolean> => {
  if (runningHere(g, session)) return true
  let held = await lease(g, `${RUN}/${session}`)
  return !!held?.holder && Date.parse(String(held.until)) > Date.now()
}

/** The pass this process is running over a transcript, to wait on, if any. */
export let passing = (g: Graph, session: Eid): Promise<void> | undefined =>
  going(g).get(session)?.done ?? advancing(g).get(session)?.done

// Each owed effect owns one step. Waiting effects retain their durable pool
// claim; a crash leaves it available to the next worker. Duplicate wakes join
// that obligation without holding pool slots, including while this worker
// waits on another worker's session lease. One durable followup preserves them,
// unless the step taken wrote every change that joined it and left its
// transcript owing no turn: a step's own reply wakes its transcript, and a
// followup would find only the step already taken. A pass a stop cut short
// owes one too while its transcript owes a turn or the telling of its end.
type Advance = { done: Promise<void>; joined: Eid[]; took?: Step; told?: true }
let steps = new WeakMap<Graph, Map<Eid, Advance>>()
let advancing = (g: Graph) => {
  let here = steps.get(g)
  if (!here) steps.set(g, here = new Map())
  return here
}

// Whether the step a pass took already answers every wake that joined it.
let covered = ({ joined, took }: Advance) =>
  !!took && took.status != 'pending' &&
  joined.every((eid) => took.added.some((b) => b.entity.eid == eid))

let selectedTurn = async (g: Graph, session: Eid) => {
  let using = await usingOf(g, session)
  // An imported transcript may have asks without a provider selection.
  return using || await hasAsk(g, session) ? { using } : undefined
}

let canAnswer = (r: Runner, session: Eid, turn?: { using?: Comp }) =>
  !!turn && (r.answers?.(turn.using, session) ?? true)

/** One step owed to a transcript by a change to `cause`. */
let advance = (
  g: Graph,
  session: Eid,
  r: Runner,
  cause: Eid,
): Promise<void> => {
  lookNow(g, session)
  let here = advancing(g)
  let previous = here.get(session)
  if (previous) {
    previous.joined.push(cause)
    return Promise.resolve()
  }
  let pass: Advance = { done: Promise.resolve(), joined: [] }
  here.set(session, pass)
  // A settle going here goes first, as one waits on an advance (`settle`).
  let first = going(g).get(session)?.done
  let end = async () => {
    await ended(g, session, r)
    pass.told = true
  }
  let done = Promise.resolve().then(async () => {
    await first?.catch(() => {})
    let turn = await selectedTurn(g, session)
    if (!await canAnswer(r, session, turn)) {
      let status = await prepared(g, session)
      if (ENDED.includes(status)) {
        await end()
        return
      }
      // A host that can answer it may yet join; a command line other than
      // ours takes its turns itself, so nothing will, and nothing waits.
      if (turn && !await outside(g, session, turn.using)) {
        await r.attempt?.defer?.(r.waiting ?? 1000, 'Waiting for a provider')
      }
      return
    }
    await holding(g, `${RUN}/${session}`, {
      holder: r.holder,
      hold: r.hold ?? HOLD,
      gone: r.gone,
      signal: r.stopping ?? new AbortController().signal,
      wait: true,
      poll: 100,
      report: (error) => r.report?.(error, session, 'lease'),
    }, async (stopping) => {
      if (stopping.aborted) return
      await r.leased?.(session)
      // The transcript's own status, never its turn reading's: a reading can
      // hold a call without its answer, and an ended transcript read as
      // running would be admitted again and never settle its place.
      if (ENDED.includes(await prepared(g, session))) {
        await end()
        return
      }
      let read = await reading(g, session, r)
      if (!await admitted(g, session, r)) return
      let s = pass.took = await step(g, session, { ...r, stopping }, read)
      await r.each?.(s, session)
      if (ENDED.includes(s.status)) await end()
      else await carried(g, session, s, r)
    })
  }).finally(async () => {
    if (here.get(session) == pass) here.delete(session)
    let cut = r.stopping?.aborted
    if ((pass.joined.length && !covered(pass)) || cut) {
      let status = await currentStatus(g, session)
      if (
        ['pending', 'running', 'queued'].includes(status) ||
        ENDED.includes(status) && !pass.told
      ) {
        await enqueue(g, 'session_run', session)
      }
    }
    await r.idle?.(session)
  })
  pass.done = done
  return done
}

// Each committed input, result, completed request or context checkpoint owes
// its transcript a step. Admission names the transcript directly;
// a task or dependency change also wakes the transcripts holding that work.
// A removed dependency is read with the ends it had before the commit.
let about = async (g: Graph, e: Event): Promise<Eid[]> => {
  let b = e.name == 'content'
    ? (await g.get([e.entity.eid]))[0]
    : await one(g, e.entity.eid, [
      'entry',
      'ask',
      'task',
      'edge',
      'provisional',
      'attempt',
    ])
  if (b?.entry) {
    if (e.name == 'content' && (b.notice || kindOf(b) != 'input')) return []
    let session = String(comp(b, 'entry')?.session)
    if (e.name == 'content' && !await usingOf(g, session)) return []
    if (
      b.ask && !(
        e.name == 'inference' && e.comp?.receipt ||
        e.name == 'attempt' && comp(b, 'attempt')?.by == null && !b.provisional
      )
    ) return []
    return [session]
  }
  if (b && await isSession(g, b.entity.eid)) return [b.entity.eid]
  if (!holds(g)) return []
  let tasks = new Set<Eid>()
  if (b?.task) tasks.add(b.entity.eid)
  let edge = comp(b, 'edge') ?? comp(e.before, 'edge')
  for (let end of [edge?.from, edge?.to]) if (end) tasks.add(String(end))
  for (let t of [...tasks]) {
    for (let from of await dependents(g, t)) tasks.add(from)
  }
  // A helper that took the work still reports on it after its claim is gone
  // (`release`), so a change wakes it as well as whoever holds the work.
  let rows = await g.get([...tasks], [CLAIM])
  let helpers = await g.get(await takers(g, [...tasks]), ['spawned', 'native'])
  return [
    ...new Set([
      ...rows.map((t) => comp(t, 'claim')?.session)
        .filter((s): s is string => typeof s == 'string'),
      ...(await Promise.all(
        helpers.map(async (b) =>
          b.spawned ||
            b.native && tasks.has(await assignment(g, b.entity.eid) ?? '')
            ? b.entity.eid
            : undefined
        ),
      )).filter((s): s is Eid => !!s),
    ]),
  ]
}

/** The reads a step's run makes before it takes its transcript's lease, made
 * and thrown away: a store records them for a host that runs the step over its
 * door (@yaks/effects/ahead). Writes nothing. Answers the transcripts. */
export let runReads = async (g: Graph, e: Event): Promise<Eid[]> => {
  let sessions = await about(g, e)
  for (let session of sessions) {
    let turn = await selectedTurn(g, session)
    if (turn) await answers(g, {})(turn.using, session)
  }
  return sessions
}

/** The same for what it reads once it holds the lease ({@link Runner.leased}),
 * up to where it asks its host for the request's context. */
export let stepReads = async (
  g: Graph,
  session: Eid,
  deps: Deps,
): Promise<void> => {
  let status = await currentStatus(g, session)
  if (status != 'stopped') await dropped(g, session)
  if (ENDED.includes(status)) return
  let read = await reading(g, session, deps)
  await one(g, session, admission)
  await newest(g, session)
  await moved(g, session, ownNewest(read.entries, session))
}

/** Whether this runner answers a transcript: it asked for turns (a `using` or
 * an `ask` on an entry), and its `using` in force names a provider the runner
 * was lent a model for. */
export let answering = async (
  g: Graph,
  session: Eid,
  r: Runner,
): Promise<boolean> => canAnswer(r, session, await selectedTurn(g, session))

/** Answer a transcript's request for a turn here, where this host answers the
 * provider it asks for: {@link settle} it, or, where this process is already
 * running it, have that pass look again (without waiting on it, since the
 * pass may be what is asking; whoever started the pass hears how it ends). */
export let answer = async (
  g: Graph,
  session: Eid,
  r: Runner,
): Promise<void> => {
  if (g.vocab.comp('effect')) {
    lookNow(g, session)
    await enqueue(g, 'session_run', session)
    return
  }
  if (runningHere(g, session)) {
    lookNow(g, session)
    return void settle(g, session, r).catch(() => {})
  }
  if (await answering(g, session, r)) await settle(g, session, r)
}

// Let go of what `session` holds on `eid`. The guard protects a claim that
// another writer handed to a different session after this read.
let unclaim = async (g: Graph, eid: Eid, session: Eid): Promise<void> => {
  await guarded(g, [{
    entity: { eid },
    [CLAIM]: null,
    $was: { [CLAIM]: { session: token(session) } },
  }], { trusted: true })
}

// A terminal entry or a held task finishing identifies the transcript whose
// locks may be due for release. A task that is done or cancelled lets go of
// its claim whoever holds it, since nobody is working on it. A managed run
// that ended cleanly keeps the others it is parked on (./wake.ts): its next
// run is owed, or waits on a dependency. A swept claim can also name a holder
// the graph no longer has.
let release = async (
  g: Graph,
  e: Event,
  tx: ReadTx,
  over?: Runner['over'],
): Promise<void> => {
  let b = await one(g, e.entity.eid, ['entry', CLAIM, ...statusComps(g.vocab)])
  let session = b && await isSession(g, b.entity.eid)
    ? b.entity.eid
    : comp(b, 'entry')?.session ?? comp(b, CLAIM)?.session
  if (typeof session != 'string') return
  if (b?.task && b[CLAIM] && settled(taskStatus(g.vocab, b))) {
    await unclaim(g, b.entity.eid, session)
  }
  let present = async () =>
    (await tx.read(
      line`.entity.eid=${session}&.session&.fields=entity.eid`,
    )).length > 0
  let live = await present()
  // A hidden holder is not a missing holder. Effects receive an authoritative
  // reader, while the graph still controls which claims this run can touch.
  if (live && !await isSession(g, session)) return
  let row = await one(g, session, ['process', 'exit', STOP_ENTRY])
  if (live && row?.process && !row.exit) return
  let [mark] = live
    ? await g.rows(line`.entity.eid=${session}&.fields=session.ended`)
    : []
  if (live && mark?.['session.ended'] !== true) {
    let status: TranscriptStatus | undefined
    try {
      status = await currentStatus(g, session)
    } catch (error) {
      if (!(error instanceof UnknownSession) || error.session != session) {
        throw error
      }
      if (await present()) return
      live = false
    }
    if (live && status != 'stopped' && status != 'failed') return
  }
  await letGo(g, session, live ? row : undefined)
  await over?.(session)
}

/**
 * Let go of the claims a transcript whose run is over holds, except those a
 * managed run is parked on: a task still waiting on a dependency after a
 * clean ending, or every one while a request waits for its next run or the
 * process's ending is still being imported. What `session_release` does once a transcript
 * stops, for a host that runs no effects of this package's (@yaks/spawn
 * ./machines.ts, ending a run a developer's machine handed back).
 *
 * ```ts
 * import { letGo } from '@yaks/session'
 *
 * // await letGo(graph, session, row)
 * ```
 */
export let letGo = async (
  g: Graph,
  session: Eid,
  row?: Bundle,
): Promise<void> => {
  let parked = cleanEnd(row)
  let request = comp(row, 'process')?.request
  if (
    (parked || typeof request == 'string') && !row?.[STOP_ENTRY] && (
      await requested(g, session) ||
      typeof request == 'string' && !await receiptOf(g, session, request)
    )
  ) return
  for (
    let held of await g.read(
      line`.${CLAIM}.session=${session}&.fields=entity.eid`,
    )
  ) {
    if (parked && await waits(g, session, held.entity.eid)) {
      continue
    }
    await unclaim(g, held.entity.eid, session)
  }
}

/**
 * The code behind `session_run`, for a host's `./effects` facet: every
 * transcript write owes one leased step, where this host answers its provider.
 * The runner may still be on its way (a harness loading the providers its
 * config names); each run waits for it. `scope` gives the runner one
 * transcript is answered with, for its steps, its background calls and its
 * results alike (the harness's isolation of sessions outside words started).
 * Without a durable pool, a standalone consumer uses {@link settle}.
 *
 * ```ts
 * import { answers, running } from '@yaks/session'
 *
 * // export let effects = (host) => running(host.graph, { holder: host.me, … })
 * ```
 */
export let running = (
  g: Graph,
  runner: Runner | Promise<Runner>,
  scope: (session: Eid, runner: Runner) => Runner | Promise<Runner> = (
    _session,
    runner,
  ) => runner,
  telling?: Telling,
): Handlers => {
  let pooled = !!g.vocab.comp('effect')
  let asyncTools = pooled && !!g.vocab.comp('tool_async')
  let ready = Promise.resolve(runner).then((r) => ({ ...r, asyncTools }))
  // A runner that never came fails each run that awaits it, and nothing else.
  ready.catch(() => {})
  let run: Handlers[string] = async (e, _tx, _write, attempt) => {
    // Every transcript the event names is answered; a failure in one, a
    // request to ask again among them, is thrown once the others are.
    let thrown: unknown
    for (let session of await about(g, e)) {
      let r = await scope(session, await ready)
      await (pooled
        ? advance(g, session, { ...r, attempt }, e.entity.eid)
        : answer(g, session, { ...r, attempt })).catch((err) => {
          thrown ??= err
        })
    }
    if (thrown) throw thrown
  }
  // One background call, run by the tools runner's claim rather than the
  // session's lease.
  let tool = async (eid: string, attempt?: Attempt) => {
    let began = Date.now()
    let [call] = await g.get([eid])
    let session = (call?.entry as Comp | undefined)?.session
    if (!call?.tool_async || !session) return
    let r = await scope(String(session), await ready)
    if (!r.asyncTools) return
    // The tool runner's claim, not the session's lease, serializes this call.
    // A restarted effect inspects uncertain execution instead of replaying it.
    let deps = {
      ...r,
      owner: r.owner ?? r.holder,
      asyncTools: false,
      runCall: call.entity.eid,
      toolStartedAt: r.clock?.now() ?? began,
      attempt,
    }
    // A stop landing between these two reads is seen just before the tool
    // starts (./react.ts), so neither waits on the other.
    let [{ read, status }, { seq: since }] = await Promise.all([
      readied(g, String(session), deps),
      newest(g, String(session)),
    ])
    // A session that failed or stopped is still owed what its calls answer: a
    // call may have put its claim down to wait (`defer`), and left open it reads
    // as running once new words reopen the session. A stopped session starts
    // nothing, so a call it never started is answered as not run (./react.ts),
    // which any host can say.
    let unrun = status == 'stopped' && !call.execution
    // A call a result answers is done.
    let open = openCalls(read.entries)
    if (!open.some((b) => b.entity.eid == call.entity.eid)) return
    const source = (call.call as Comp | undefined)?.source
    const asked = read.entries.find((b) => b.entity.eid == source)
    if (
      !unrun && r.answers &&
      !await r.answers(asked?.using as Comp | undefined)
    ) {
      await attempt?.defer?.(1000)
      return
    }
    // Another process still has the call, as one shutting down does after its
    // claim on this run lapsed. Ending here would leave nobody owing the
    // answer, so this run waits for that process to answer or be gone.
    let by = (call.execution as Comp | undefined)?.by as Eid | undefined
    if (by != null && by != deps.owner && attempt?.defer) {
      let [holder] = await g.get([by], ['exit'])
      if (!holder?.exit && !await r.gone?.(by)) {
        await attempt.defer(1000)
        return
      }
    }
    // A stop written while the call runs withdraws it, as it does a step.
    let stop = new AbortController()
    let unwatch = watching(
      g,
      String(session),
      r,
      stop,
      () => halted(g, String(session), since),
    )
    // A tool that does not hear its worker leave is let go as a step is, so
    // it cannot hold the worker past its shutdown.
    let drained = draining(r.stopping, stop, r.clock, r.grace)
    let signal = r.signal ? anySignal([r.signal, stop.signal]) : stop.signal
    let s = await react(g, String(session), { ...deps, signal }, read)
      .finally(() => {
        drained()
        unwatch()
      })
    await r.each?.(s, String(session))
  }
  // Resume terminal children that still hold a place, and background calls
  // claimed by a holder that exited or that the host says is gone. Each call is
  // owed a run of its own, so one that is slow holds back neither the others
  // nor this one.
  let recover = async () => {
    let r = await ready
    if (pooled) {
      for (let child of await activeChildren(g)) {
        let session = child.entity.eid
        if (ENDED.includes(await currentStatus(g, session))) {
          await enqueue(g, 'session_run', session)
        }
      }
    }
    if (!r.asyncTools) return
    for (let call of await g.read(HELD)) {
      let by = (call.execution as Comp | undefined)?.by
      if (by == null || by == r.holder) continue
      let [holder] = await g.get([String(by)], ['exit'])
      if (holder?.exit || await r.gone?.(String(by) as Eid)) {
        await enqueue(g, 'session_tool', call.entity.eid)
      }
    }
  }
  return {
    ...declared(g, 'session_input') ? { session_input: run } : {},
    ...declared(g, 'session_tool')
      ? {
        session_tool: (e: Event, _tx, _write, attempt) =>
          tool(e.entity.eid, attempt),
      }
      : {},
    ...declared(g, 'session_recover') ? { session_recover: recover } : {},
    session_run: run,
    ...declared(g, 'session_resume') ? { session_resume: run } : {},
    ...declared(g, 'session_result')
      ? {
        session_result: async (e: Event, _tx, _write, attempt) => {
          let [ask] = await g.get([e.entity.eid])
          if (!ask?.ask || attemptState(ask) != 'inflight') return
          let session = String(comp(ask, 'entry')?.session)
          let r = await scope(session, await ready)
          if (ask.notice) {
            let result = await r.model.result?.(ask.entity.eid)
            if (result) await completeCompact(g, ask, result)
            return
          }
          let s = await react(g, session, {
            ...r,
            attempt,
            resultCall: ask.entity.eid,
          })
          await r.each?.(s, session)
        },
      }
      : {},
    ...declared(g, 'session_release')
      ? {
        // Claims go first: they need no runner, which may never come.
        session_release: (e: Event, tx: ReadTx) =>
          release(g, e, tx, async (session) => {
            await (await ready).over?.(session)
          }),
      }
      : {},
    ...declared(g, 'session_wake')
      ? { session_wake: (e: Event) => woken(g, e, stepping(g, ready)) }
      : {},
    ...declared(g, 'session_watch')
      ? {
        session_watch: (e: Event) => watch(g, e.entity.eid, e, telling),
      }
      : {},
    ...declared(g, 'session_texted')
      ? { session_texted: (e: Event) => text(g, e.entity.eid) }
      : {},
    ...declared(g, 'session_woken')
      ? { session_woken: (e: Event) => knock(g, e.entity.eid) }
      : {},
    ...declared(g, 'session_brief_failed')
      ? { session_brief_failed: (e: Event) => failedBrief(g, e.entity.eid) }
      : {},
    ...declared(g, 'session_help')
      ? {
        session_help: (e: Event, _tx, _write, attempt) =>
          help(g, e.entity.eid, { later: attempt?.defer }),
      }
      : {},
    ...declared(g, 'spend_check')
      ? {
        spend_check: (e: Event, _tx, _write, attempt) =>
          checkSpend(g, e.entity.eid, {
            running: (s) => runningAt(g, s),
            ...attempt?.defer
              ? {
                later: (ms: number) =>
                  attempt.defer!(ms, 'A session is finishing its step'),
              }
              : {},
          }),
      }
      : {},
  }
}

// A task finished, or a dependency link went away: read as the commit found
// it, since a deleted edge no longer says which ends it had.
let woken = async (g: Graph, e: Event, start: Starter): Promise<void> => {
  let edge = comp(e.before, 'edge') ??
    comp(await one(g, e.entity.eid, ['edge']), 'edge')
  if (!edge) return await wake(g, e.entity.eid, start)
  if (e.kind == 'removed') {
    await unlinked(g, String(edge.from), String(edge.to), start)
  }
  await wake(g, String(edge.from), start)
}

let declared = (g: Graph, name: string) =>
  effectsIn(g.vocab.docs).some((e) => e.name == name)
