// Who hears a task change. A task's watchers are the session that filed it,
// the session holding it (its claim, which a run spawned on it takes), and
// each actor whose @yaks/notify `subscription` watches it, which is how a
// session asks to watch; an actor muting it hears nothing.
// A person who commented on it watches it too: they spoke to that work.
// When the task is completed, cancelled, answered or reopened, or someone
// comments on it, `session_watch` knocks each of them once (./listen.ts says
// the knock).
//
// A session whose own words named the task watches it by mention
// (./mention.ts), and hears its state, not its traffic: the task completed,
// cancelled, answered or reopened, and a person's own comment on it. An
// agent's comment knocks it nowhere. Once a task session ends, its mention
// notices reach its operator or project instead.
//
// An agent's comment is for whoever is at work on the task and whomever it
// addresses. While a live session holds the task, the one that filed it is not
// knocked for what agents say there, and so neither is the operator standing in
// for a filer that is over. A comment addresses the sessions it names, those
// holding the tasks it names, the writer of the comment it answers, and the
// filer or the project's operator where it says their name (`addressees`). A
// run's receipt is its task's ending, so it reaches every watcher.
//
// A task blocked is news to the same watchers as one completed, but not to a
// session that only named it, or to a person's assistant.
//
// A run that finished (its last turn settled, no task held, no helper at work)
// hears nothing of a task it only filed or named, but the answer to a question
// it asked: it has reported, and each knock would open another turn.
//
// A knock goes to the watcher's session while it can hear, and once that
// session is over, to its project's operator: the session a person opened for
// that project (`session.operator`) that spoke last and is not over, else the
// project itself, held for whoever works for it next. A watcher that is a
// persona or a project is that project's from the start.
//
// A person hears through their assistant: the session standing here for the
// conversation they hold with it in another store (`session.person`,
// ./who.ts `standIn`), which whoever keeps that door passes on (@yaks/tunnel).
// Their comment carries no session, since a comment written through one is an
// agent's, so the watcher is the person and the session is found from them. A
// person with no such conversation is knocked nowhere, and nobody is told of
// their own act. A task assigned to a person knocks that same session, and
// nobody else: an assignment is news to the one it names. It is also written
// to them as a @yaks/notify `notification` about the task, in their inbox
// whether or not a session stands for them ({@link notices}).
//
// A person's assistant hears news, not traffic: work they spoke to finishing
// (completed, cancelled or answered), work newly assigned to them, and a
// comment that answers one of their own (`comment.reply_to`). Any other
// comment knocks no session standing for a person, however it watches.
//
// Each change knocks a target once, named for the target and the change, so
// two watchers routed to one session make one knock and a run that is tried
// again knocks nobody twice. A person's comment already reaches the session
// that filed the task and the one holding it (./listen.ts), so those two are
// not knocked for it.
//
// Nobody is knocked about their own write, and a session's subagents write
// for it: a subagent runs inside its parent's process and hands what it did
// back as the result of the parent's own call, so a knock about its comment
// would tell the parent what it just read (`writers`). A helper writes in its
// operator's place (./help.ts), so its operator, and the project it helps, are
// not knocked about what it wrote: that knock would be routine and start the
// next helper on the same work (`standing`).
//
// A person's answer to a decision also asks one session to carry it out
// (./carry.ts): its knock says so, and it is knocked whoever wrote the answer.
// A fork working on words said in a conversation is that conversation: what it
// files is the conversation's to hear about, and what it writes is the
// conversation's own.
//
// A host says what differs there ({@link Telling}): whether a session bus says
// the knocks, who stands for a person, and whether it tells an asker itself.
//
// A mark that keeps a tracker's time (`completed.resolved`,
// `cancelled.archived`) records an act in another store: @yaks/heal closes a
// bug's task when the tracker resolves or archives the bug. That store tells of
// the act, so the mark knocks nobody, and neither does one that names nobody who
// made it, no `by` and no `via`.
//
// One event is one knock. A managed run that ends leaves its whole report as
// a comment on its task that knocks whoever started it (`reported`, which
// @yaks/spawn's completion writes by). That receipt is the knock for
// the run's work on the task: the session it knocks is not knocked for the
// comment a second time, and nobody it reaches, that session or a watcher
// knocked about the comment, is knocked a little earlier for the run marking
// the task completed or cancelled. Each would be a second helper's batch for
// one report (./help.ts). Whoever started the run, up the line of runs still
// at work, is knocked for no other task it completes or cancels either: its
// report counts them (./closings.ts), so a sweep that closes sixty tasks is one
// knock. Any other watcher of those tasks hears of each. Only a person's
// assistant, which hears no such comment, hears of the mark.

import { line, sub } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { addressed, argsOf } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { human, mentions } from '@yaks/id'
import { eids } from '@yaks/markdown/structural'
import { answered as personal, carrier, carrying } from './carry.ts'
import { CLAIM, SESSION } from './comp.ts'
import {
  above,
  ended,
  operatorOf,
  projects,
  standingOperatorOf,
  taken,
} from './listen.ts'
export { operatorOf } from './listen.ts'
import { taskSession } from './intake.ts'
import { HELPING } from './routine.ts'
import { entryStatus } from './reach.ts'
import { workingChildren } from './working.ts'

type G = Pick<Graph, 'vocab' | 'read' | 'get' | 'apply'>
// A reader that also resolves the ids a call was given (`T-12`) to eids.
type Addressing = G & Pick<Graph, 'address'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let fold = (text: string, max = 200): string => {
  let line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** The session holding `task`: the one that claimed it, or the run
 * spawned on it, which claims it as it starts. */
let holder = (task: Bundle): Eid => str(comp(task, CLAIM).session)

/** The actors whose subscription to `task` is in `mode`. */
let subscribed = async (g: G, task: Eid, mode: string): Promise<Eid[]> =>
  g.vocab.prop('subscription', 'mode')
    ? (await g.read(
      line`.subscription.target=${task}&.subscription.mode=${mode}&.fields=subscription.actor`,
    )).map((b) => str(comp(b, 'subscription').actor)).filter(Boolean)
    : []

// A person's own words: by a person and through no session, as
// `session_start` reads a person's comment.
let OWN = line`.created.by.person&!created.via.${SESSION}`

/** The people who commented on `task` themselves. */
let spoke = async (g: G, task: Eid): Promise<Eid[]> =>
  g.vocab.comp('person') && g.vocab.comp('comment')
    ? (await g.read(
      line`.comment.target=${task}&${sub(OWN)}&.fields=created.by&.limit=500`,
    )).map((b) => str(comp(b, 'created').by)).filter(Boolean)
    : []

/** The person whose own comment `row` answers, if it answers one. */
let answered = async (g: G, row: Bundle): Promise<Eid> => {
  let to = str(comp(row, 'comment').reply_to)
  if (!to || !g.vocab.comp('person')) return ''
  let [own] = await g.read(
    line`.entity.eid=${to}&${sub(OWN)}&.fields=created.by`,
  )
  return str(comp(own, 'created').by)
}

/** The session standing here for the conversation `person` holds with their
 * assistant in another store (./who.ts `standIn`): the newest one said to
 * be theirs. */
export let standingFor = async (
  g: G,
  person: Eid,
): Promise<Eid | undefined> =>
  g.vocab.prop(SESSION, 'person')
    ? (await g.read(
      line`.${SESSION}.person=${person}&.${SESSION}.door&.order=-created.at&.limit=1&.fields=entity.eid`,
    ))[0]?.entity.eid
    : undefined

/** What a host lends `session_watch`. */
export type Telling = {
  /** false where no session bus (./bus.ts) runs: each knock is then said by
   * `session_knock` (./start.ts), and a person's comment on work nobody takes
   * up is knocked to its filer, which a bus would have told */
  bus?: boolean
  /** the session that stands for a person hearing of `task`, where it is not
   * one standing at a door ({@link standingFor}); none where they hear of it
   * another way */
  stands?: (
    person: Eid,
    task: Bundle,
  ) => Eid | undefined | Promise<Eid | undefined>
  /** who hears for a watcher that can't, a session that is over or an actor
   * that is no session, in place of its project's operator; none tells
   * nobody */
  heir?: (watcher: Eid) => Eid | undefined | Promise<Eid | undefined>
  /** whether effects of the host's own tell of what happens to `task`, which
   * then knocks nobody */
  apart?: (task: Bundle) => boolean
  /** what an actor is called, where the host knows it and this graph may
   * not; none leaves it to the actor's row here */
  called?: (actor: Eid) => string | undefined | Promise<string | undefined>
  /** a person answered `decision`: tell whoever asked, who is then not
   * knocked. Told again when a run is tried again, so what it does is
   * idempotent */
  answered?: (decision: Bundle) => Promise<void>
}

/** The conversation a fork answers words of, up its line; any other session,
 * and any other entity, is itself. */
export let conversationOf = async (g: G, eid: Eid): Promise<Eid> => {
  let names = ['fork', 'spawned'].filter((c) => g.vocab.comp(c))
  if (names.length < 2) return eid
  for (let seen = new Set<Eid>(); !seen.has(eid) && seen.size < DEPTH;) {
    seen.add(eid)
    let [row] = await g.get([eid], names)
    let parent = str(comp(row, 'spawned').parent)
    if (!comp(row, 'fork').request || !parent) break
    eid = parent
  }
  return eid
}

let conversations = async (g: G, eids: Eid[]): Promise<Eid[]> => [
  ...new Set(await Promise.all(eids.map((eid) => conversationOf(g, eid)))),
]

// Whether a session is a run that has finished: its end is reported
// (`reports`), its last turn settled, and it holds no task and has no helper
// at work.
let atRest = async (g: Addressing, eid: Eid): Promise<boolean> => {
  if (!await reports(g, eid)) return false
  if (await entryStatus(g as Graph, eid) != 'settled') return false
  let held = await g.read(line`.${CLAIM}.session=${eid}&.limit=1`)
  return !held.length && !await workingChildren(g as Graph, eid)
}

// Whether `eid` is a session that can still hear.
let live = async (g: G, eid: Eid): Promise<boolean> => {
  let [s] = eid ? await g.get([eid], [SESSION]) : []
  return !!s?.[SESSION] && !(await ended(g, [s])).has(eid)
}

/** Everyone watching `task`, as sessions or actors, those muting it, and
 * the sessions watching it by mention (./mention.ts). For agents' `talk` on a
 * task a live session holds, its filer is not among them. */
export let watchers = async (
  g: Addressing,
  task: Bundle,
  talk = false,
): Promise<{ watching: Eid[]; muting: Set<Eid>; mentioning: Eid[] }> => {
  let made = comp(task, 'created')
  let filer = str(made.via)
  // The answer to a question a finished run asked is still its to hear.
  let rests = !!filer && !task.decision && await atRest(g, filer)
  let apart = rests || talk && await live(g, holder(task))
  return {
    watching: [
      ...new Set([
        apart ? '' : filer || str(made.by),
        holder(task),
        ...await spoke(g, task.entity.eid),
        ...await subscribed(g, task.entity.eid, 'watch'),
      ].filter(Boolean)),
    ],
    muting: new Set(await subscribed(g, task.entity.eid, 'mute')),
    mentioning: await subscribed(g, task.entity.eid, 'mention'),
  }
}

// The project a watcher answers to: a session's persona's home, a persona's
// home, or the project itself. None for anyone else.
let projectOf = (rows: Map<Eid, Bundle>, eid: Eid): Eid => {
  let b = rows.get(eid)
  if (b?.project) return eid
  let persona = b?.[SESSION] ? str(comp(b, SESSION).persona) : eid
  return str(comp(rows.get(str(comp(b, SESSION).task)), 'filed').project) ||
    str(comp(rows.get(persona), 'persona').home)
}

/** Where each watcher's knock goes: its session while that can hear, else
 * its project's operator, else the project. A person's goes to the session
 * standing for their conversation with their assistant ({@link standingFor}),
 * unless the act is their own (`by`); `stands` finds that session. Anyone
 * muting the task is left out, and with `relay` false, so is a session that is
 * over. A host's `heir` stands in for the operator and the project. */
export let targets = async (
  g: G,
  watching: Eid[],
  muting: Set<Eid>,
  relay = true,
  by?: Eid,
  stands: (person: Eid) => Promise<Eid | undefined> = (person) =>
    standingFor(g, person),
  heir?: Telling['heir'],
): Promise<Eid[]> => {
  let rows = new Map(
    (watching.length
      ? await g.get(
        watching,
        [SESSION, 'persona', 'project', 'person'].filter((c) =>
          g.vocab.comp(c)
        ),
      )
      : [])
      .map((b) => [b.entity.eid, b]),
  )
  let homes = [
    ...new Set(
      [...rows.values()].map((b) => str(comp(b, SESSION).persona))
        .filter(Boolean),
    ),
  ]
  let personas = homes.length && g.vocab.comp('persona')
    ? await g.get(homes, ['persona'])
    : []
  for (let b of personas) {
    rows.set(b.entity.eid, b)
  }
  let sessions = [...rows.values()].filter((b) => b[SESSION])
  let assignments = [
    ...new Set(sessions.flatMap((b) => {
      let task = str(comp(b, SESSION).task)
      return task && comp(b, SESSION).ended ? [task] : []
    })),
  ]
  if (assignments.length && g.vocab.comp('filed')) {
    for (let b of await g.get(assignments, ['filed'])) rows.set(b.entity.eid, b)
  }
  let gone = await ended(g, sessions)
  let operators = new Map<Eid, Eid | undefined>()
  let out = new Set<Eid>()
  for (let w of watching) {
    let project = projectOf(rows, w)
    if (muting.has(w) || (project && muting.has(project))) continue
    if (rows.get(w)?.[SESSION]) {
      if (!gone.has(w)) out.add(w)
      if (
        !gone.has(w) ||
        !relay &&
          !(comp(rows.get(w), SESSION).task && comp(rows.get(w), SESSION).ended)
      ) continue
    }
    if (rows.get(w)?.person) {
      let heard = w == by ? undefined : await stands(w)
      if (heard) out.add(heard)
      continue
    }
    if (heir) {
      let next = await heir(w)
      if (next) out.add(next)
      continue
    }
    if (!project) continue
    if (!operators.has(project)) {
      operators.set(project, await operatorOf(g, project))
    }
    out.add(operators.get(project) ?? project)
  }
  return [...out]
}

/** Whom an agent's comment `row` on `task` addresses: each live session it
 * names or that holds a task it names, the writer of the comment it answers
 * (for a helper, the project it helps), and the task's filer or its project's
 * operator, or whoever hears for them, where it says their name. */
let addressees = async (
  g: Addressing,
  row: Bundle,
  task: Bundle,
  heir?: Telling['heir'],
): Promise<Eid[]> => {
  let body = str(comp(row, 'doc').body)
  let ids = eids(body)
  let to = str(comp(row, 'comment').reply_to)
  let [[answers], rows] = await Promise.all([
    to ? g.get([to], ['created']) : [],
    ids.length ? g.get(ids, [SESSION, CLAIM]) : [],
  ])
  let sessions = [
    ...new Set([
      str(comp(answers, 'created').via),
      ...rows.map((b) => b[SESSION] ? b.entity.eid : holder(b)),
    ].filter(Boolean)),
  ]
  let helps = new Map(
    (sessions.length && g.vocab.comp(HELPING)
      ? await g.get(sessions, [HELPING])
      : []).map((b) => [b.entity.eid, str(comp(b, HELPING).project)]),
  )
  let hearing = await Promise.all(
    sessions.map(async (s) =>
      !helps.get(s) && await live(g, s) && !await atRest(g, s)
    ),
  )
  let helped = helps.get(str(comp(answers, 'created').via))

  let made = comp(task, 'created')
  let heads = await targets(
    g,
    [
      ...new Set([
        str(made.via) || str(made.by),
        str(comp(task, 'filed').project),
      ].filter(Boolean)),
    ],
    new Set(),
    true,
    undefined,
    () => Promise.resolve(undefined),
    heir,
  )
  let called = await Promise.all(
    heads.map(async (h) => {
      if (!g.vocab.comp('persona')) return false
      let [s] = await g.get([h], [SESSION])
      let worn = str(comp(s, SESSION).persona)
      let personas = s?.[SESSION]
        ? worn ? await g.get([worn], ['doc']) : []
        : await g.read(line`.persona.home=${h}&.fields=doc.title`)
      return personas.some((b) => {
        let name = str(comp(b, 'doc').title)
        return ids.includes(b.entity.eid) || !!name && mentions(body, name)
      })
    }),
  )
  return [
    ...sessions.filter((_, i) => hearing[i]),
    ...heads.filter((_, i) => called[i]),
    ...helped ? [helped] : [],
  ]
}

// How far a line of sessions is followed up before it stops: a longer one is
// a cycle someone wrote.
let DEPTH = 8

// What places a session in its line, read alone: the rest of `session` (its
// computed status above all) is derived from its whole log.
let placed = async (g: G, eid: Eid): Promise<Bundle | undefined> =>
  (await g.read(
    line`.entity.eid=${eid}&.${SESSION}&.fields=${
      [
        `${SESSION}.source`,
        `${SESSION}.ended`,
        `${SESSION}.transcript`,
        `${SESSION}.operator`,
        `${SESSION}.persona`,
      ]
        .concat(g.vocab.prop(SESSION, 'task') ? [`${SESSION}.task`] : [])
        .concat(g.vocab.comp('spawned') ? ['spawned.parent'] : [])
        .concat(g.vocab.comp('helping') ? ['helping.project'] : [])
        .concat(g.vocab.comp('created') ? ['created.via'] : [])
    }`,
  ))[0]

let managed = async (g: G, eid: Eid): Promise<Bundle | undefined> =>
  g.vocab.comp('process')
    ? (await g.get([eid], ['process', 'exit']))[0]
    : undefined

/** The sessions a write through `via` is the own write of: that session, and
 * while it is a subagent (a transcript its harness keeps in a file and runs
 * inside its parent's process, as a Claude Code subagent is), each session up
 * its line; and for a fork, the conversation it answers. A managed run or any
 * other native child is a line of work of its own. */
export let writers = async (g: G, via: Eid): Promise<Set<Eid>> => {
  let own = new Set<Eid>()
  for (let at = via; at && !own.has(at) && own.size < DEPTH;) {
    own.add(at)
    let s = await placed(g, at)
    let parent = str(comp(s, 'spawned').parent)
    let asked = await conversationOf(g, at)
    if (asked != at) {
      at = asked
      continue
    }
    at = parent && comp(s, SESSION).transcript &&
        !(await managed(g, at))?.process
      ? parent
      : ''
  }
  return own
}

/** Whom a write through `via` is the own write of because `via` helps them
 * (./help.ts): a helper takes its operator's routine in its place, so what it
 * writes is that operator's own. The project it helps, each project filed
 * under it, and that project's operator hear nothing of it; a knock to any of
 * them would be routine, and start the next helper on the first one's work. */
let standing = async (g: G, via: Eid): Promise<(target: Eid) => boolean> => {
  let [s] = via && g.vocab.comp(HELPING) ? await g.get([via], [HELPING]) : []
  let helped = str(comp(s, HELPING).project)
  if (!helped) return () => false
  let tree = await projects(g)
  let operator = await operatorOf(g, helped)
  return (t) => t == operator || above(tree, t).includes(helped)
}

// The task an id a call was given names, or none where it names nothing now.
let named = async (g: Addressing, id: string): Promise<Eid | ''> => {
  if (!id) return ''
  try {
    return (await addressed(g, [id], 'task'))[0]
  } catch (error) {
    if (error instanceof Refused) return ''
    throw error
  }
}

// The call that started a run (`session.source`), where one did.
let sourceOf = async (g: Addressing, row: Bundle | undefined) => {
  let source = str(comp(row, SESSION).source)
  return source
    ? (await g.get([source], ['call', 'entry', 'created']))[0]
    : undefined
}

// The session that started a run: its parent, or the session its call came
// through, which wrote the run where the call itself is not kept.
let starter = (row: Bundle | undefined, call: Bundle | undefined) =>
  str(comp(row, 'spawned').parent) ||
  str(comp(call, 'entry').session) || str(comp(call, 'created').via) ||
  (comp(row, SESSION).source ? str(comp(row, 'created').via) : '')

/**
 * The session that started a run, its parent or the one its starting call
 * came through, whether or not it is over; none for a run nobody started.
 *
 * ```ts
 * import { startedBy } from '@yaks/session'
 *
 * // if (await startedBy(graph, run) == caller) …
 * ```
 */
export let startedBy = async (
  g: Addressing,
  run: Eid,
): Promise<Eid | undefined> => {
  let row = await placed(g, run)
  return starter(row, await sourceOf(g, row)) || undefined
}

/**
 * Where a managed run's ending is reported: the task its spawn call names,
 * else the tasks it holds, and the session to knock, which is the one that
 * started it or, that one being over, the nearest up its own line that can
 * still hear. If that line has ended, a former operator's standing
 * successor hears the report. @yaks/spawn's completion uses this route,
 * and {@link knocks} leaves that receipt to be the one knock. A helper's own
 * ending (./help.ts) knocks nobody: what it did is in the graph, and what
 * needs its operator it handed up itself.
 *
 * ```ts
 * import { reported } from '@yaks/session'
 *
 * // let { tasks, to } = await reported(graph, run)
 * ```
 */
export let reported = async (
  g: Addressing,
  run: Eid,
): Promise<{ tasks: Eid[]; to?: Eid }> => {
  let row = await placed(g, run)
  let call = await sourceOf(g, row)
  // Claims may already have been released by the terminal-entry effect, or
  // by the agent itself. The originating spawn call still names its task, as
  // its caller wrote it (`T-12`), and a call that filed its task has the run
  // name it.
  let task = (call?.call ? await named(g, str(argsOf(call).task)) : '') ||
    str(comp(row, SESSION).task)
  let tasks = task
    ? [task]
    : g.vocab.comp('task')
    ? (await g.read(line`.task&.${CLAIM}.session=${run}`)).map((b) =>
      b.entity.eid
    )
    : []
  if (row?.helping) return { tasks }
  let seen = new Set<Eid>([run])
  let at = starter(row, call)
  let former = ''
  while (at && !seen.has(at) && seen.size < DEPTH) {
    seen.add(at)
    let s = await placed(g, at)
    if (!s) break
    if (!(await ended(g, [s])).has(at)) return { tasks, to: at }
    if (comp(s, SESSION).operator == true) {
      former = str(comp(s, SESSION).persona)
    }
    at = str(comp(s, 'spawned').parent)
  }
  let [persona] = former ? await g.get([former], ['persona']) : []
  let home = str(comp(persona, 'persona').home)
  let to = home ? await standingOperatorOf(g, home) : undefined
  return to ? { tasks, to } : { tasks }
}

// Whether a session's end is told to whoever started it, as a managed run's
// receipt is (./finished.ts): a helper, whose report is kept on its task and
// told to its parent (`kept`), or a native run a call started (`finished`). A
// subagent's transcript is a harness's file, and it reports nothing so.
let reports = async (g: Addressing, eid: Eid): Promise<boolean> => {
  let row = await placed(g, eid)
  if (!row || comp(row, SESSION).transcript) return false
  let [run] = await g.get(
    [eid],
    ['native', 'fork', 'fixer'].filter((c) => g.vocab.comp(c)),
  )
  if (str(comp(row, 'spawned').parent)) {
    return !!str(comp(row, SESSION).task) && !run?.fork
  }
  if (!run?.native || row.helping || run.fixer) return false
  return !!(await sourceOf(g, row))?.call
}

// Whether a session at work will tell whoever started it what it closed: a
// run's receipt (./finished.ts) or a child's (./children.ts `deliverChild`). A
// passive chat's closing notice counts nothing, and a project's helper and a
// fixer report to nobody.
let counts = async (g: Addressing, eid: Eid): Promise<boolean> => {
  let [run] = await g.get(
    [eid],
    ['spawned', 'native', 'fixer', HELPING, 'process', 'exit']
      .filter((c) => g.vocab.comp(c)),
  )
  if (!run || run[HELPING] || run.fixer) return false
  if (run.process) return !run.exit
  let link = comp(run, 'spawned')
  if (link.parent) {
    return link.quiet == null && !(link.notice && link.report == null)
  }
  return !!run.native && !!(await sourceOf(g, await placed(g, eid)))?.call
}

// Everyone up the line of runs above `via` whose own run's report will count
// what `via` closed.
let starters = async (g: Addressing, via: Eid): Promise<Set<Eid>> => {
  let out = new Set<Eid>()
  let seen = new Set<Eid>()
  for (let at = via; at && !seen.has(at) && seen.size < DEPTH;) {
    seen.add(at)
    if (!await counts(g, at)) break
    let { to } = await reported(g, at)
    if (!to) break
    out.add(to).add(await conversationOf(g, to))
    at = to
  }
  return out
}

// Whether `task` keeps a conversation, which it opens and closes with
// (./conversation-task.ts): the conversation's own notices tell that.
let keeps = async (g: G, task: Eid): Promise<boolean> =>
  !!g.vocab.comp('contains') && !!g.vocab.comp('edge') &&
  !!await taskSession(g, task)

// Who hears a change another way, so is not knocked for it. A comment: the
// session it knocks itself. A mark a managed run made while still at work on
// the task: everyone its receipt reaches, which is the session the receipt
// knocks and every watcher the receipt, a comment, knocks in turn. Where the
// mark closed any other task (`closes`), whoever started the run, whose report
// counts it. A person's assistant hears no comment that does not answer them,
// so for it the mark is the news.
let told = async (
  g: Addressing,
  row: Bundle,
  task: Eid,
  via: Eid,
  closes: boolean,
): Promise<(target: Eid, person: Eid) => boolean> => {
  if (row.comment) {
    let to = str(comp(row, 'knock').target)
    let asked = to && await conversationOf(g, to)
    return (t) => t == to || t == asked
  }
  let above = closes && via ? await starters(g, via) : new Set<Eid>()
  let none = (t: Eid) => above.has(t)
  let run = via ? await managed(g, via) : undefined
  let child = via && !run?.process && await reports(g, via)
  if (!child && (!run?.process || run.exit)) return none
  let { tasks, to } = await reported(g, via)
  if (!tasks.includes(task)) return none
  let starter = to && await conversationOf(g, to)
  return (t, person) => none(t) || t == to || t == starter || !person
}

/** A change worth telling: what happened, what it says (the task's title, or
 * the comment's words), who did it and through what. `title` and `done` say
 * it to a person, who reads the work by its name and never an id: what was
 * done to it, and to whom (`to`, who reads it as `yours`). */
type Change = {
  key: string
  what: string
  text: string
  by: Eid
  via: Eid
  title: string
  done: string
  to?: Eid
  yours?: string
  decision?: boolean
}

// A task's newest mark: answered, completed or cancelled.
let marked = (g: G, task: Bundle): Change | undefined => {
  let id = human(g.vocab)(task)
  let decided = comp(task, 'decided')
  let mark = task.decided && task.completed
    ? { name: 'decided', done: `answered "${str(decided.choice)}"` }
    : task.cancelled
    ? { name: 'cancelled', done: 'cancelled' }
    : task.completed
    ? { name: 'completed', done: 'completed' }
    : undefined
  if (!mark) return
  let c = comp(task, mark.name)
  // A mark keeping the tracker's time is @yaks/heal closing a bug's task for
  // its resolution or archival. That store tells it, so it knocks nobody here,
  // as a mark naming nobody who made it does.
  if (mark.name == 'completed' && c.resolved) return
  if (mark.name == 'cancelled' && c.archived) return
  if (!str(c.by) && !str(c.via)) return
  let reason = mark.name == 'cancelled' && str(c.reason)
    ? ` (${fold(str(c.reason))})`
    : ''
  return {
    key: `${task.entity.eid} ${mark.name} ${str(c.at)}`,
    what: `${id} ${mark.done}${reason}`,
    text: str(comp(task, 'doc').title),
    title: str(comp(task, 'doc').title),
    done: `${mark.done}${reason}`,
    by: str(c.by),
    via: str(c.via),
    decision: mark.name == 'decided',
  }
}

// Who wrote a change: its commit's actor whole, else the row's own stamp. A
// session is never borrowed from one for the other.
let actorOf = (actor: Moved['actor'], stamp: Comp): { by: Eid; via: Eid } => {
  let who = actor?.by || actor?.via ? actor : stamp
  return { by: str(who.by), via: str(who.via) }
}

// A task a mark was taken off, open again, by whoever took it off. Like a
// mark, one taken off by nobody named is another store's act, and its own.
let reopened = (g: G, task: Bundle, moved: Moved): Change | undefined => {
  if (task.completed || task.cancelled) return
  let touched = comp(task, 'updated')
  let { by, via } = actorOf(moved.actor, touched)
  if (!by && !via) return
  return {
    key: `${task.entity.eid} reopened ${moved.at ?? str(touched.at)}`,
    what: `${human(g.vocab)(task)} reopened`,
    text: str(comp(task, 'doc').title),
    title: str(comp(task, 'doc').title),
    done: 'reopened',
    by,
    via,
  }
}

// An open task something outside is in the way of, by whoever said so. The mark
// names nobody itself, so its commit's actor does. A comment written in the same
// commit (a fixer's handoff) says why, and is the one knock for both where no
// live session holds the task, since it then reaches every watcher.
let stuck = async (
  g: G,
  task: Bundle,
  moved: Moved,
): Promise<Change | undefined> => {
  if (!task.blocked || task.completed || task.cancelled) return
  let touched = comp(task, 'updated')
  let { by, via } = actorOf(moved.actor, touched)
  if (!by && !via) return
  let { on, since } = comp(task, 'blocked')
  // The pool dates a run by its own clock, so the commit's time is the task's.
  let at = str(touched.at)
  if (via && at && g.vocab.comp('comment') && !await live(g, holder(task))) {
    let [beside] = await g.read(
      line`.comment.target=${task.entity.eid}&.created.via=${via}&.created.at=${at}&.limit=1&.fields=entity.eid`,
    )
    if (beside) return
  }
  let title = str(comp(task, 'doc').title)
  return {
    key: `${task.entity.eid} blocked ${str(since) || (moved.at ?? at)}`,
    what: `${human(g.vocab)(task)} blocked`,
    text: str(on) ? `${title}. Waiting on: ${str(on)}` : title,
    title,
    done: 'blocked',
    by,
    via,
  }
}

// An open task's assignment to a person, as it stands: to whom, and by its
// last writer. `at` is when the commit that assigned it owed its run, or the
// task's last write where no pool keeps runs, so each assignment is a change of
// its own and a run tried again is the same one.
let assigned = async (
  g: G,
  task: Bundle,
  { at, actor }: Moved = {},
): Promise<Change & { to: Eid } | undefined> => {
  let to = str(comp(task, 'filed').assignee)
  if (!to || task.completed || task.cancelled) return
  let [who] = await g.get(
    [to],
    ['doc', 'person'].filter((c) => g.vocab.comp(c)),
  )
  if (!who?.person) return
  let wrote = comp(task, comp(task, 'updated').by ? 'updated' : 'created')
  // Carried here with its assignment already told (operator-kernel-door): the
  // stamp that wrote it is the one the carry recorded, so it is not news.
  if (str(comp(task, 'notified').at) && comp(task, 'notified').at == wrote.at) {
    return
  }
  let done = `assigned to ${str(comp(who, 'doc').title) || human(g.vocab)(who)}`
  return {
    to,
    key: `${task.entity.eid} assigned ${to} ${at ?? str(wrote.at)}`,
    what: `${human(g.vocab)(task)} ${done}`,
    text: str(comp(task, 'doc').title),
    title: str(comp(task, 'doc').title),
    done,
    yours: 'assigned to you',
    ...actorOf(actor, wrote),
  }
}

/** The change a run of `session_watch` is for: the component that moved
 * (`filed` for an assignment), how (`removed` for a mark taken off), when its
 * commit owed the run, and who wrote that commit. */
export type Moved = {
  name?: string
  kind?: string
  at?: string
  actor?: { by?: Eid; via?: Eid }
}

let MARKS = ['completed', 'cancelled']

/**
 * The knocks a change to a task owes its watchers: the task itself (a mark,
 * or a mark taken off) or a comment on it. None where `eid` is neither, the
 * change is not one a watcher hears, or every watcher wrote it or was told
 * already. Where what `moved` is the task's `filed`, the change is its
 * assignment, owed to the person it names alone.
 *
 * ```ts
 * import { knocks } from '@yaks/session'
 *
 * // await graph.apply(await knocks(graph, task), { trusted: true })
 * ```
 */
export let knocks = async (
  g: Addressing,
  eid: Eid,
  moved: Moved = {},
  telling: Telling = {},
): Promise<Bundle[]> => {
  if (!g.vocab.comp('knock')) return []
  let [row] = await g.get([eid])
  let on = row?.comment ? str(comp(row, 'comment').target) : eid
  let [task] = on != eid ? await g.get([on]) : [row]
  if (!task?.task || telling.apart?.(task)) return []
  let made = comp(row, 'created')
  let given = moved.name == 'filed' ? await assigned(g, task, moved) : undefined
  let change: Change | undefined = moved.name == 'filed'
    ? given
    : row.comment
    ? {
      key: `${eid} comment`,
      what: `${human(g.vocab)(row)} on ${human(g.vocab)(task)}`,
      text: str(comp(row, 'doc').body),
      title: str(comp(task, 'doc').title),
      done: 'commented on',
      by: str(made.by),
      via: str(made.via),
    }
    : moved.kind == 'removed' && MARKS.includes(moved.name ?? '')
    ? reopened(g, task, moved)
    : moved.name == 'blocked'
    ? await stuck(g, task, moved)
    : marked(g, task)
  if (!change) return []
  if (!row.comment && !given && await keeps(g, task.entity.eid)) return []
  let [writer] = change.via ? await g.get([change.via], [SESSION]) : []
  // What an agent says on a task, but for a run's receipt.
  let talk = !!row.comment && !row.knock && !!writer?.[SESSION]
  let found = await watchers(g, task, talk)
  let [watching, mentioning] = await Promise.all([
    conversations(g, found.watching),
    conversations(g, found.mentioning),
  ])
  // Words about work a fork holds are for that fork, which is at it.
  let held = holder(task)
  let asked = held && await conversationOf(g, held)
  if (row.comment && held != asked) {
    watching = [...watching.filter((w) => w != asked), held]
  }
  let { muting } = found
  if (given) watching = [given.to]
  if (talk) {
    let named = await addressees(g, row, task, telling.heir)
    watching = [...new Set([...watching, ...named])]
  }
  let replied = row.comment ? await answered(g, row) : ''
  let [author] = row.comment && !writer?.[SESSION] && change.by &&
      g.vocab.comp('person')
    ? await g.get([change.by], ['person'])
    : []
  // Who watches by mention alone hears the task's state and a person's own
  // words, never an assignment or an agent's comment.
  let blocks = !row.comment && moved.name == 'blocked'
  let heard = given || blocks || (row.comment && !author?.person)
    ? []
    : mentioning.filter((w) => !watching.includes(w))
  let worked = !!row.comment && (await taken(g, [eid])).has(eid)
  let filer = await conversationOf(g, str(comp(task, 'created').via))
  // A person's comment reaches the session that filed the task, and the one
  // holding it, through ./listen.ts already. With no bus only the holder is
  // told so, and whoever takes the comment up.
  if (row.comment && !writer?.[SESSION]) {
    let told = [
      telling.bus == false && !worked ? '' : filer,
      held,
      asked,
    ]
    watching = watching.filter((w) => !told.includes(w))
    heard = heard.filter((w) => !told.includes(w))
  }
  // A chat that closed is not opened again for work it only named.
  if (heard.length && g.vocab.comp('completed')) {
    let closed = new Set(
      (await g.get(heard, ['completed'])).filter((b) => b.completed)
        .map((b) => b.entity.eid),
    )
    heard = heard.filter((w) => !closed.has(w))
  }
  // Nor is a run that finished, but by the answer to a decision.
  if (!task.decision) {
    let rests = await Promise.all(heard.map((w) => atRest(g, w)))
    heard = heard.filter((_, i) => !rests[i])
  }
  let own = change.via ? await writers(g, change.via) : new Set<Eid>()
  let closes = !given && !!(task.completed || task.cancelled)
  let knows = await told(g, row, task.entity.eid, change.via, closes)
  watching = watching.filter((w) => !own.has(w))
  heard = heard.filter((w) => !own.has(w))
  // The host tells the asker of a person's answer.
  let handed = !!change.decision && !!telling.answered &&
    await personal(g, task)
  if (handed) {
    watching = watching.filter((w) => w != filer)
    heard = heard.filter((w) => w != filer)
  }
  let stands = await standing(g, change.via)
  // Whom a session the host names stands for, where it watches for nobody else.
  let lent = new Map<Eid, Eid>()
  let standsFor = async (person: Eid) => {
    if (!telling.stands) return await standingFor(g, person)
    let at = await telling.stands(person, task)
    if (!at || handed && at == filer) return
    if (!watching.includes(at) && !heard.includes(at)) lent.set(at, person)
    return at
  }
  let to = [
    ...new Set([
      ...await targets(
        g,
        watching,
        muting,
        !worked,
        change.by,
        standsFor,
        telling.heir,
      ),
      ...heard.length
        ? await targets(
          g,
          heard,
          muting,
          false,
          change.by,
          standsFor,
          telling.heir,
        )
        : [],
    ]),
  ].filter((t) => !own.has(t) && !stands(t))
  // The person each target stands for, if it stands for one.
  let stood = new Map(
    (to.length ? await g.get(to, [SESSION]) : []).map((b) => [
      b.entity.eid,
      str(comp(b, SESSION).person) || lent.get(b.entity.eid) || '',
    ]),
  )
  to = to.filter((t) => !knows(t, stood.get(t) ?? ''))
  // A comment reaches a person's assistant only when it answers them.
  if (row.comment) {
    to = to.filter((t) => [replied, ''].includes(stood.get(t) ?? ''))
  }
  if (blocks) to = to.filter((t) => !stood.get(t))
  let carries = change.decision && !handed
    ? await carrier(g, task, muting)
    : undefined
  if (carries && !to.includes(carries)) to.push(carries)
  if (!to.length) return []
  let { who, name } = await writerOf(g, change.by, telling)
  let prefix = change.decision && (who?.persona || who?.project)
    ? 'Agent decision: '
    : ''
  // The words whole: a knock cut short costs its reader a second command,
  // and with it a second read of its whole context.
  let text = fold(change.text, Infinity)
  let body = `${prefix}${change.what}${name ? ` by ${name}` : ''}` +
    (text ? `: ${text}` : '')
  // A person's conversation hears the work by its title, and themselves as
  // "you": what it is told may be shown to them as it is (T-7994).
  let title = change.title && `“${fold(change.title, Infinity)}”`
  let toPerson = (person: Eid) =>
    !title
      ? body
      : row.comment
      ? `${name || 'Someone'} commented on ${title}` + (text ? `: ${text}` : '')
      : `${prefix}${title} ${
        change.to == person && change.yours ? change.yours : change.done
      }${name ? ` by ${name}` : ''}`
  let ask = carries ? await carrying(g, task) : ''
  let named = to.map((target) => ({
    target,
    eid: derivedEid(`session watch ${target} ${change.key}`),
    body: target == carries
      ? `${body} ${ask}`
      : stood.get(target)
      ? toPerson(stood.get(target)!)
      : body,
  }))
  let had = new Set(
    (await g.get(named.map((n) => n.eid), ['knock']))
      .filter((b) => b.knock).map((b) => b.entity.eid),
  )
  return named.filter((n) => !had.has(n.eid)).map((n) => ({
    entity: { eid: n.eid },
    knock: {
      target: n.target,
      // What it tells of: the comment, or the task a mark or an assignment
      // moved, so a reader tells a task's change from talk about it.
      about: row.comment ? eid : task.entity.eid,
      ...change.by ? { from: change.by } : {},
      ...change.via ? { via: change.via } : {},
    },
    doc: { body: n.body },
  }))
}

// Who wrote a change: their row here, and what they are called.
let writerOf = async (g: G, by: Eid, telling: Telling) => {
  let [who] = by
    ? await g.get(
      [by],
      ['doc', 'persona', 'project'].filter((c) => g.vocab.comp(c)),
    )
    : []
  let name = by && await telling.called?.(by) ||
    (who ? await actorName(g, who) : '')
  return { who, name }
}

/** The notification a task's assignment owes the person it names: about the
 * task, so it opens there, and one for each assignment. None for their own
 * act, a task they mute, one the host's effects tell of, or a decision, which
 * is in their inbox as the question it asks. It is quiet: it waits in the
 * inbox and goes out by no other channel. */
export let notices = async (
  g: G,
  eid: Eid,
  moved: Moved = {},
  telling: Telling = {},
): Promise<Bundle[]> => {
  if (moved.name != 'filed' || !g.vocab.comp('notification')) return []
  let [task] = await g.get([eid])
  if (!task?.task || task.decision || telling.apart?.(task)) return []
  let given = await assigned(g, task, moved)
  if (!given || given.by == given.to) return []
  let note = derivedEid(`session notice ${given.key}`)
  let [muting, [had]] = await Promise.all([
    subscribed(g, eid, 'mute'),
    g.get([note], ['notification']),
  ])
  if (had?.notification || muting.includes(given.to)) return []
  let { name } = await writerOf(g, given.by, telling)
  let { by, via } = given
  return [{
    entity: { eid: note },
    notification: { to: given.to, about: eid, quiet: true },
    doc: {
      title: given.title || human(g.vocab)(task),
      body: `Assigned to you${name ? ` by ${name}` : ''}.`,
    },
    ...by || via
      ? { $actor: { ...by ? { by } : {}, ...via ? { via } : {} } }
      : {},
  }]
}

/** What an actor is called: its title, or for a project's common persona
 * (the one the project `contains` and is home to), the project's, since that
 * persona is the project at work. */
let actorName = async (g: G, who: Bundle): Promise<string> => {
  let own = str(comp(who, 'doc').title) || human(g.vocab)(who)
  let home = str(comp(who, 'persona').home)
  if (!home || !g.vocab.comp('contains') || !g.vocab.comp('edge')) return own
  let [held] = await g.read(
    line`.contains&.edge.from=${home}&.edge.to=${who.entity.eid}&.limit=1&.fields=edge.from`,
  )
  if (!held) return own
  let [project] = await g.get([home], ['doc'])
  return str(comp(project, 'doc').title) || own
}

/** The code behind `session_watch`: knock the watchers of the task `eid` is,
 * or that the comment `eid` is on, for what `moved`, and notify the person an
 * assignment names, as the host's `telling` has it. */
export let watch = async (
  g: Addressing,
  eid: Eid,
  moved?: Moved,
  telling: Telling = {},
): Promise<void> => {
  if (telling.answered && moved?.name == 'decided') {
    let [task] = await g.get([eid])
    if (task && await personal(g, task)) await telling.answered(task)
  }
  let owed = [
    ...await notices(g, eid, moved, telling),
    ...await knocks(g, eid, moved, telling),
  ]
  if (owed.length) await g.apply(owed, { trusted: true })
}
