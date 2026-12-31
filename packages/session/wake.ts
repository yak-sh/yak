// Waking a parked transcript. A transcript is parked on a task when its run is
// over (a native transcript has settled; a managed one's process exited
// cleanly, nobody having stopped it) and the task it holds still waits on a
// dependency (@yaks/task `dependencies`). It is woken the way any transcript
// is asked for its next turn: an input carrying the `using` in force, which
// ./run.ts answers for a provider a host lent a model for and @yaks/spawn
// answers by running the command line again on the same thread. So one rule
// wakes both kinds: `session_wake` writes that input when a dependency
// finishes or its link goes away, and a managed run that ends calls
// {@link rouse} itself, for news that came while it ran.
//
// News is a dependency that finished after the claim was taken, by somebody
// other than the transcript, or the link to one that had not finished going
// away. A wake is named for the transcript, the task and what it tells of, so
// the same news is told once, and a wake that lands while a run is starting is
// refused rather than lost: it is written beside the precondition that the run
// is still over, and the run starting clears that first (@yaks/spawn).
//
// A wake records the task it woke the transcript for (`woken`), so a spawn on a
// task finds the run already on it even after its claim was let go
// ({@link carrying}), and gives that run the instruction.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { human } from '@yaks/id'
import { type Built, line, parse, sub } from '@yaks/query'
import { dependents, settled, statusOf as taskStatus } from '@yaks/task'
import { CLAIM, SESSION } from './comp.ts'
import { STOP_ENTRY } from './native.ts'
import { currentStatus } from './react.ts'
import { awaitedBy } from './awaits.ts'
import { type Problem, unattended } from './dependencies.ts'

/** Starts a session of its own on a ready step of a tree `parent` holds. */
export type Starter = (parent: Eid, task: Bundle) => Promise<void>
import { underway } from './task-session.ts'
import { enqueue } from '@yaks/effects'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let one = async (g: Graph, eid: Eid, names: string[]) =>
  (await g.get([eid], names.filter((n) => g.vocab.comp(n))))[0]

// Whether transcripts here can hold tasks at all.
let holds = (g: Graph) =>
  g.vocab.comps.includes('task') && g.vocab.comps.includes(CLAIM)

/** Whether a managed run is over and was let be: its process exited cleanly
 * and nobody asked it to stop. */
export let cleanEnd = (row: Bundle | undefined): boolean =>
  !!row?.process && comp(row, 'exit')?.code === 0 && !row[STOP_ENTRY]

// A wake's record of the task it woke its transcript for.
const WOKEN = 'woken'
// How a native transcript reads when it will take no next turn by itself.
let ENDED = ['stopped', 'failed']

// What says whether a transcript's run is over: a managed one's process, how
// it exited, and whether it was asked to stop; and the session, which names
// the harness's file a transcript run outside the graph is read from.
let SEEN = ['process', 'exit', STOP_ENTRY, SESSION]

/** Whether a transcript's run is over, so that a request starts its next: a
 * native transcript has settled, and a managed one ended cleanly
 * ({@link cleanEnd}) with its ending read in, every request it had answered;
 * one a harness runs from its file never is. `seen` is the session's row, where the caller has read it already. */
export let resting = async (
  g: Graph,
  session: Eid,
  seen?: Bundle,
): Promise<boolean> => {
  let row = seen ?? await one(g, session, SEEN)
  if (row?.process) return cleanEnd(row) && !await requested(g, session)
  // A harness runs a transcript read from its file (a Claude Code subagent
  // inside its parent's process): it reads its tasks itself and is never ours
  // to resume.
  if (comp(row, SESSION)?.transcript) return false
  return await currentStatus(g, session) == 'settled'
}

// Where what a transcript's last turn or run was given ends: the entry its
// newest ask read through, or its newest stop, whichever is later; 0 where it
// has neither.
let given = async (g: Graph, session: Eid): Promise<number> => {
  let hasAsk = g.vocab.prop('ask', 'through')
  let fields = hasAsk ? ['entry.seq', 'ask.through'] : ['entry.seq']
  let newest = (q: Built) =>
    g.read(
      line`.entry.session=${session}&${
        sub(q)
      }&.order=-entry.seq&.limit=1&.fields=${fields}`,
    )
  let [[ask], [stop], row] = await Promise.all([
    hasAsk ? newest(line`.ask`) : [],
    newest(line`.${STOP_ENTRY}`),
    g.vocab.comp('process') ? one(g, session, ['process']) : undefined,
  ])
  let through = comp(ask, 'ask')?.through
  // A managed stop acknowledges its own request, even when a newer input
  // arrived before the process finished and its receipt was written.
  let ended = comp(row, 'process')?.request && comp(stop, 'ask')?.through
  let refs = [
    ...new Set([through, ended].filter((id) => id != null).map(String)),
  ]
  let rows = refs.length ? await g.get(refs, ['entry']) : []
  return Math.max(
    0,
    ...[...rows, ended == null ? stop : undefined]
      .map((b) => Number(comp(b, 'entry')?.seq ?? 0)),
  )
}

/**
 * What a transcript was told that its last turn or run was not given: the
 * inputs written after the entry its newest ask read through, and after its
 * newest stop, in order. A managed run's next run is given these.
 *
 * ```ts
 * import { unanswered } from '@yaks/session'
 *
 * // let said = await unanswered(graph, session)
 * ```
 */
export let unanswered = async (g: Graph, session: Eid): Promise<Bundle[]> =>
  await g.read(line`${sub(await saidSince(g, session))}&.order=entry.seq&*`)

/**
 * Everything a transcript was told, in order: what a run that never began is
 * given when it does.
 *
 * ```ts
 * import { told } from '@yaks/session'
 *
 * // let said = await told(graph, session)
 * ```
 */
export let told = async (g: Graph, session: Eid): Promise<Bundle[]> =>
  await g.read(line`${sub(inputs(g, session))}&.order=entry.seq&*`)

// What a transcript is told: an input, not its own output, an ending, a notice,
// a line read from a file or the instructions a run was started with.
let inputs = (g: Graph, session: Eid): Built =>
  ['lines', 'prompt'].filter((c) => g.vocab.comp(c)).reduce<Built>(
    (q, c) => line`${sub(q)}&!${c}`,
    line`.entry.session=${session}&.content&!output&!${STOP_ENTRY}&!notice`,
  )

// The query for what a transcript was told that it was not given.
let saidSince = async (g: Graph, session: Eid): Promise<Built> =>
  line`${sub(inputs(g, session))}&.entry.seq>${await given(g, session)}`

/** Whether a request waits in a transcript for its next turn or run: an input
 * asking for one that its newest ask was not given. */
export let requested = async (g: Graph, session: Eid): Promise<boolean> =>
  (await g.read(line`${sub(await saidSince(g, session))}&.using&.limit=1`))
    .length > 0

let finished = (b: Bundle): Comp | undefined =>
  comp(b, 'cancelled') ?? comp(b, 'completed')

// A held task's dependencies, read once for all a wake says of them: how many
// are still open (one the graph does not hold counts, since it cannot be shown
// to have finished), and the news, those that finished since its claim was
// taken, by somebody other than its holder: what the holder has not been told.
// Where an instant is not known, a finished dependency counts.
type Deps = { left: number; news: Bundle[] }
let looked = async (g: Graph, task: Bundle): Promise<Deps> => {
  let ids = await awaitedBy(g, task.entity.eid)
  let over = (ids.length ? await g.get(ids) : [])
    .filter((b) => settled(taskStatus(g.vocab, b)))
  let claim = comp(task, CLAIM)
  let since = claim?.at == null ? '' : String(claim.at)
  let holder = claim?.session
  return {
    left: ids.length - over.length,
    news: over.filter((b) => {
      let mark = finished(b)
      return mark?.by != holder && mark?.via != holder &&
        (!since || mark?.at == null || String(mark.at) >= since)
    }),
  }
}

// What a wake tells of a held task: the dependencies that finished, and those
// whose link went away.
type Told = { done: Bundle[]; gone: Bundle[] }

// One wake per transcript, task and set of things told: a finished dependency
// by its eid, a link gone by `-` and the eid.
let named = (session: Eid, task: Eid, { done, gone }: Told) =>
  derivedEid(
    `session wake ${session} ${task} ${
      [
        ...done.map((b) => b.entity.eid),
        ...gone.map((b) => `-${b.entity.eid}`),
      ].toSorted().join(' ')
    }`,
  )

// The news a held task has that no wake told yet, with `gone`, the
// dependencies whose link the caller saw go away; or nothing.
let untold = async (
  g: Graph,
  task: Bundle,
  deps: Deps,
  gone: Bundle[] = [],
): Promise<Told | undefined> => {
  let told = { done: deps.news, gone }
  if (!told.done.length && !gone.length) return
  let session = String(comp(task, CLAIM)?.session)
  let [said] = await g.get([named(session, task.entity.eid, told)], ['entry'])
  return said?.entry ? undefined : told
}

/**
 * Whether a task a transcript holds waits on something the transcript is to be
 * woken for: the task is open, and a dependency of it is open or finished
 * without the transcript having been told. A managed run that ends keeps such
 * a claim: it is parked there.
 *
 * ```ts
 * import { waits } from '@yaks/session'
 *
 * // if (!await waits(graph, session, task)) release it
 * ```
 */
export let waits = async (
  g: Graph,
  session: Eid,
  task: Eid,
): Promise<boolean> => {
  let [row] = await g.get([task])
  if (!row?.task || comp(row, CLAIM)?.session != session) return false
  if (settled(taskStatus(g.vocab, row))) return false
  let deps = await looked(g, row)
  return deps.left > 0 || !!await untold(g, row, deps)
}

/**
 * Whether a transcript whose run is over is parked: a request waits for its
 * next run, or a task it holds {@link waits}.
 */
export let parked = async (g: Graph, session: Eid): Promise<boolean> =>
  await requested(g, session) || (await parkedOn(g, session)).length > 0

/** The tasks a transcript holds that {@link waits} says it is parked on. */
export let parkedOn = async (g: Graph, session: Eid): Promise<Bundle[]> => {
  let held = holds(g)
    ? await g.read(line`.task&.${CLAIM}.session=${session}&*`)
    : []
  let on: Bundle[] = []
  for (let b of held) {
    if (await waits(g, session, b.entity.eid)) on.push(b)
  }
  return on
}

/**
 * Where a transcript whose run is over stands, for a person: the tasks it is
 * parked on and what each still waits on, or that its next run is asked for.
 * Nothing where its run is not over or it is not parked.
 *
 * ```ts
 * import { parkedLine } from '@yaks/session'
 *
 * // await parkedLine(graph, session) // 'parked on T-2, waiting on T-1'
 * ```
 */
export let parkedLine = async (
  g: Graph,
  session: Eid,
  seen?: Bundle,
): Promise<string | undefined> => {
  let row = seen ?? await one(g, session, SEEN)
  let over = row?.process
    ? cleanEnd(row)
    : await currentStatus(g, session) == 'settled'
  if (!over) return
  let id = human(g.vocab)
  let lines = await Promise.all(
    (await parkedOn(g, session)).map(async (task) => {
      let ids = await awaitedBy(g, task.entity.eid)
      let open = (ids.length ? await g.get(ids) : [])
        .filter((b) => !settled(taskStatus(g.vocab, b)))
      return `parked on ${id(task)}` +
        (open.length ? `, waiting on ${open.map(id).join(', ')}` : '')
    }),
  )
  if (lines.length) return lines.join('; ')
  return await requested(g, session)
    ? 'parked, its next run asked for'
    : undefined
}

/** A task a transcript is parked on, and the open dependencies of it that
 * only a person can answer: those assigned to one. */
export type Asked = { task: Bundle; asks: Bundle[] }

/**
 * The tasks a transcript is parked on that wait on a person: each with its
 * open dependencies assigned to a person (`filed.assignee`), a sign-in or a
 * decision only they can give. Nobody else will finish those, so whoever
 * started the transcript is to hear of them at once.
 *
 * ```ts
 * import { parkedAsks } from '@yaks/session'
 *
 * // for (let { task, asks } of await parkedAsks(graph, session)) tell its starter
 * ```
 */
export let parkedAsks = async (g: Graph, session: Eid): Promise<Asked[]> => {
  if (!g.vocab.prop('filed', 'assignee') || !g.vocab.comp('person')) return []
  let asked: Asked[] = []
  for (let task of await parkedOn(g, session)) {
    let ids = await awaitedBy(g, task.entity.eid)
    let open = (ids.length ? await g.get(ids) : [])
      .filter((b) => !settled(taskStatus(g.vocab, b)))
    let to = [...new Set(open.map((b) => comp(b, 'filed')?.assignee))]
      .filter((v): v is string => typeof v == 'string')
    let people = new Set(
      (to.length ? await g.get(to, ['person']) : [])
        .filter((b) => b.person).map((b) => b.entity.eid),
    )
    let asks = open.filter((b) =>
      people.has(String(comp(b, 'filed')?.assignee))
    )
    if (asks.length) asked.push({ task, asks })
  }
  return asked
}

// Whether a transcript stands to carry on `task` without anyone starting a
// run: nobody stopped it and it did not fail, and it is parked there, a request
// waits for its next run or turn, or a wake for the task is what it is running.
let onward = async (g: Graph, session: Eid, task: Eid): Promise<boolean> => {
  let row = await one(g, session, SEEN)
  let managed = !!row?.process
  if (managed && (row?.[STOP_ENTRY] || (comp(row, 'exit') && !cleanEnd(row)))) {
    return false
  }
  if (await resting(g, session, row)) return await waits(g, session, task)
  if (!managed && ENDED.includes(await currentStatus(g, session))) return false
  if (await requested(g, session)) return true
  return (await g.read(
    line`.entry.session=${session}&.${WOKEN}.task=${task}&.limit=1`,
  )).length > 0
}

/**
 * The transcript already on `task`, where a new run would be a second writer:
 * its holder where that {@link onward stands to carry on}, or, its claim let
 * go, a transcript still running the wake it was given for the task, or one
 * started for the task and still at work ({@link underway}). Nothing
 * where it can be given no next turn, having asked for none.
 *
 * ```ts
 * import { carrying } from '@yaks/session'
 *
 * // let run = await carrying(graph, task) // give it the work, not a new run
 * ```
 */
export let carrying = async (g: Graph, task: Eid): Promise<Eid | undefined> => {
  if (!holds(g)) return
  let holder = comp(await one(g, task, [CLAIM]), CLAIM)?.session
  let them = holder ? [String(holder)] : [
    ...new Set(
      (await g.read(line`.${WOKEN}.task=${task}&*`))
        .map((b) => String(comp(b, 'entry')?.session)),
    ),
  ]
  for (let session of them) {
    if (await onward(g, session, task) && await inForce(g, session)) {
      return session
    }
  }
  if (holder) return
  let live = await underway(g, task)
  return live && await inForce(g, live) ? live : undefined
}

// The `using` a transcript's newest request carries.
/** A session's newest line that names its `using`: the input that last
 * started or woke it, and when. */
export let lastUsing = async (
  g: Graph,
  session: Eid,
): Promise<Bundle | undefined> =>
  (await g.read(
    line`.entry.session=${session}&.using&.order=-entry.seq&.limit=1&?created`,
  ))[0]

let inForce = async (g: Graph, session: Eid): Promise<Comp | undefined> =>
  comp(await lastUsing(g, session), 'using')

// A managed run's ending, as a precondition: the write is refused where a run
// started under it, which reads the news itself.
let underEnding = (session: Eid, row: Bundle | undefined): Bundle[] =>
  row?.exit
    ? [{
      entity: { eid: session },
      $was: { exit: { code: token(comp(row, 'exit')?.code) } },
    }]
    : []

/**
 * The writes that give a transcript {@link carrying} a task an instruction: an
 * input carrying the `using` in force, so its next run or turn goes on the
 * provider, model and account it ran on, the claim where it was let go, and,
 * while its run is over, the precondition that it still is. A run starting
 * under them refuses the write with `Stale`, and asking again answers. A
 * transcript no request ever named a `using` for cannot be carried on, and
 * gets none, nor does one a harness runs from its file. `eid` names the input, for a writer whose input is its receipt.
 *
 * ```ts
 * import { handing } from '@yaks/session'
 *
 * // await graph.apply(await handing(graph, session, task, 'also do this'))
 * ```
 */
export let handing = async (
  g: Graph,
  session: Eid,
  task: Eid,
  body: string,
  { eid }: { eid?: Eid } = {},
): Promise<Bundle[]> => {
  // A harness runs a transcript read from its file (an outside Claude Code
  // session): no input of ours starts its next turn, and a run started on it
  // would be a second process on its thread, ending it under its harness.
  let row = await one(g, session, SEEN)
  if (comp(row, SESSION)?.transcript && !row?.process) return []
  let using = await inForce(g, session)
  if (!using) return []
  let held = comp(await one(g, task, [CLAIM]), CLAIM)?.session
  return [
    {
      entity: { eid: eid ?? crypto.randomUUID() },
      ...eid ? { $was: { entry: { session: null } } } : {},
      entry: { session },
      content: { body },
      using,
    },
    ...held ? [] : [{ entity: { eid: task }, [CLAIM]: { session } }],
    ...underEnding(session, row),
  ]
}

// The line a wake says: what finished, what it waits on no more, and how many
// of its dependencies are left.
let telling = (g: Graph, task: Bundle, { done, gone }: Told, left: number) => {
  let id = human(g.vocab)
  let and = (them: string[]) =>
    them.length > 1
      ? `${them.slice(0, -1).join(', ')} and ${them.at(-1)}`
      : them[0]
  let them = done.map((b) => `${id(b)} (${taskStatus(g.vocab, b)})`)
  return [
    done.length && `${and(them)}, which ${id(task)} waits on, ` +
      `${done.length > 1 ? 'have' : 'has'} finished`,
    gone.length && `${id(task)} no longer waits on ${and(gone.map(id))}`,
    left
      ? `${left} of its dependencies still open`
      : 'nothing it waits on is open',
  ].filter(Boolean).join('; ') + '.'
}

// Whoever started a transcript is told of each task it cannot carry on, once
// for the same problems: a knock about that task, naming it.
let dependencyNotice = async (
  g: Graph,
  session: Eid,
  problems: Problem[],
): Promise<Bundle[]> => {
  if (!g.vocab.comp('knock')) return []
  let self = await one(g, session, ['session', 'spawned'])
  let source = comp(self, 'session')?.source
  let call = source
    ? await one(g, String(source), ['entry', 'created'])
    : undefined
  let parent = comp(self, 'spawned')?.parent ??
    comp(call, 'entry')?.session ?? comp(call, 'created')?.via
  let stuck = new Map(problems.map(({ task }) => [task.entity.eid, task]))
  let notices = [...stuck].map(([about, task]): Bundle => {
    let title = String(comp(task, 'doc')?.title ?? '').trim()
    let name = human(g.vocab)(task) + (title && ` (“${title}”)`)
    let why = problems.filter((p) => p.task.entity.eid == about)
      .map((p) => p.text).toSorted().join('\n')
    return {
      entity: {
        eid: derivedEid(`session dependency notice ${session} ${about} ${why}`),
      },
      content: { body: `${name} cannot progress.\n${why}` },
      knock: { target: String(parent ?? session), about },
    }
  })
  if (!notices.length) return []
  let sent = new Set(
    (await g.get(notices.map((b) => b.entity.eid), ['knock']))
      .filter((b) => b?.knock).map((b) => b.entity.eid),
  )
  return notices.filter((b) => !sent.has(b.entity.eid))
}

// Where a transcript's newest stop stands; 0 where it has none.
let lastStop = async (g: Graph, session: Eid): Promise<number> => {
  let [last] = await g.read(
    line`.entry.session=${session}&.${STOP_ENTRY}&.order=-entry.seq&.limit=1&.fields=entry.seq`,
  )
  return Number(comp(last, 'entry')?.seq ?? 0)
}

// The condition that no stop has landed since the one at `seq`. As data, so a
// worker over its store's door can send it.
let unstopped = (session: Eid, seq: number) => ({
  query: parse(
    String(line`.entry.session=${session}&.${STOP_ENTRY}&.entry.seq>${seq}`),
  ),
  count: 1,
})

/**
 * Wake a transcript for news of the tasks it holds: where its run is over,
 * append an input carrying the `using` in force for each held task with a
 * dependency finished that it was not told of, or one in `gone` (by held
 * task) whose link went away. Whoever answers that provider runs the turn. A
 * transcript still running is left alone; a managed run calls this as it ends.
 *
 * ```ts
 * import { rouse } from '@yaks/session'
 *
 * // await rouse(graph, session)
 * ```
 */
export let rouse = async (
  g: Graph,
  session: Eid,
  gone: Record<Eid, Bundle[]> = {},
  start?: Starter,
): Promise<void> => {
  if (!holds(g)) return
  let row = await one(g, session, SEEN)
  // A native holder's tree works itself: each ready step gets its own session.
  let starts = !!start && !row?.process && !comp(row, SESSION)?.transcript
  let stop = row?.process ? 0 : await lastStop(g, session)
  if (!await resting(g, session, row)) return
  let held = await g.read(line`.task&.${CLAIM}.session=${session}&*`)
  let open = held.filter((task) => !settled(taskStatus(g.vocab, task)))
  let work = await unattended(g, session, open, starts)
  let left = work.ended.map(({ text, decide }) => text + decide)
  for (let task of work.release) {
    if (g.vocab.comp('effect')) {
      await enqueue(g, 'session_release', task.entity.eid)
    } else {
      work.problems.push({
        task,
        text: `Dependency ${
          human(g.vocab)(task)
        } needs its terminal holder's claim released`,
      })
    }
  }
  let using = await inForce(g, session)
  if (!using) {
    if (work.tasks.length || work.problems.length || work.resume.size) {
      let message =
        `Session ${session} cannot resume unattended dependencies: no provider`
      await g.apply(
        await dependencyNotice(g, session, [{ task: open[0], text: message }]),
        { trusted: true },
      )
      throw new Error(message)
    }
    return
  }
  for (let task of work.start) await start!(session, task)
  let wakes: Bundle[] = []
  for (let [holder, tasks] of work.resume) {
    if (await requested(g, holder)) continue
    if (!await inForce(g, holder)) {
      work.problems.push({
        task: tasks[0],
        text: `Dependency worker ${holder} has no provider`,
      })
      continue
    }
    wakes.push(
      ...await handing(
        g,
        holder,
        tasks[0].entity.eid,
        `Continue the unfinished tasks you hold: ${
          tasks.map(human(g.vocab)).join(', ')
        }. Work them or give them a worker; do not park on unattended work.`,
      ),
    )
  }
  if (work.tasks.length || work.problems.length || work.ended.length) {
    let id = human(g.vocab)
    let body = [
      work.tasks.length &&
      `Work these unattended dependencies now: ${
        work.tasks.map(id).join(', ')
      }. Their claims are yours. Finish them or give them a worker before waiting on them.`,
      ...work.problems.map(({ text }) =>
        `${text}. Repair this dependency so the run can progress.`
      ),
      ...left.map((text) => `${text}.`),
    ].filter(Boolean).join('\n')
    // A problem is told once for this topology, rather than asking a model
    // forever about a dependency it cannot run. Runnable work is owed each run.
    let eid = work.tasks.length ? crypto.randomUUID() : derivedEid(
      `session dependency problem ${session} ${
        [...work.problems.map((p) => p.text), ...left].toSorted().join('\n')
      }`,
    )
    if (!(await g.get([eid], ['entry']))[0]?.entry) {
      wakes.push(...work.claims, {
        entity: { eid },
        entry: { session },
        content: { body },
        using,
        [WOKEN]: {
          task: open[0].entity.eid,
          // Handed again undone, work waits for its account's pace
          // (./react.ts); a problem to repair is news.
          ...work.tasks.length ? { work: true } : {},
        },
        $was: { entry: { session: null } },
      })
      if (work.problems.length) {
        wakes.push(
          ...await dependencyNotice(g, session, work.problems),
        )
      }
    } else if (work.ended.length) {
      // The holder was told and has settled since, with the step as it was: it
      // is stuck, and whoever started the holder hears. One nobody started has
      // been told already.
      let notices = await dependencyNotice(
        g,
        session,
        work.ended.map(({ task, text }) => ({
          task,
          text: `${text}\n${id(row ?? { entity: { eid: session } })}, ` +
            'which holds the work it is part of, was told and left it so.',
        })),
      )
      wakes.push(
        ...notices.filter((b) => comp(b, 'knock')?.target != session),
      )
    }
  }
  for (let task of held) {
    if (settled(taskStatus(g.vocab, task))) continue
    let deps = await looked(g, task)
    let told = await untold(g, task, deps, gone[task.entity.eid])
    if (!told) continue
    // A tree that works itself tells its holder once the last step is done,
    // not for each one.
    if (starts && deps.left > 0 && !told.gone.length) continue
    wakes.push({
      entity: { eid: named(session, task.entity.eid, told) },
      entry: { session },
      content: { body: telling(g, task, told, deps.left) },
      using,
      [WOKEN]: { task: task.entity.eid },
      $was: { entry: { session: null } },
    })
  }
  if (!wakes.length) return
  try {
    await g.apply([...wakes, ...underEnding(session, row)], {
      trusted: true,
      // Do not let a wake prepared before a native stop reopen it.
      ...row?.process ? {} : { below: unstopped(session, stop) },
    })
  } catch (err) {
    // Told already, or a run started under it, which reads the news itself
    // and is roused again as it ends.
    if (!(err instanceof Stale)) throw err
  }
}

/**
 * The code behind `session_wake`: a task finished, so every transcript
 * parked on a task that waits on it is {@link rouse}d.
 */
export let wake = async (
  g: Graph,
  task: Eid,
  start?: Starter,
): Promise<void> => {
  let [row] = await g.get([task], ['task'])
  if (!row?.task) return
  let ids = new Set<Eid>([task])
  let pending = [task]
  while (pending.length) {
    for (let parent of await dependents(g, pending.shift()!)) {
      if (ids.has(parent)) continue
      ids.add(parent)
      pending.push(parent)
    }
  }
  let waiting = await g.get([...ids], [CLAIM])
  let holders = new Set(
    waiting.map((b) => comp(b, CLAIM)?.session)
      .filter((s): s is string => typeof s == 'string'),
  )
  for (let session of holders) await rouse(g, session, {}, start)
}

/**
 * The code behind `session_wake` for a dependency link that went away: the
 * transcript parked on `task`, the end it led from, is {@link rouse}d and told
 * `task` waits on `dep` no more, where `dep` had not finished. A dependency
 * deleted with its link is told too, since whether it had finished went with
 * it.
 *
 * ```ts
 * import { unlinked } from '@yaks/session'
 *
 * // await unlinked(graph, 'y', 'x') // y requires x no more
 * ```
 */
export let unlinked = async (
  g: Graph,
  task: Eid,
  dep: Eid,
  start?: Starter,
): Promise<void> => {
  let session = comp(await one(g, task, [CLAIM]), CLAIM)?.session
  if (typeof session != 'string') return
  let [row] = await g.get([dep])
  if (row && settled(taskStatus(g.vocab, row))) return
  await rouse(
    g,
    session,
    { [task]: [row ?? { entity: { eid: dep } }] },
    start,
  )
}
