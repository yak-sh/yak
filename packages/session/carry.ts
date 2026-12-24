// Who carries out a person's answer to a decision. Every watcher hears the
// answer as news (./watch.ts), and news asks nothing of anyone, so one session
// is also asked to file and start the work the answer calls for: the session
// that asked while it can hear, else the operator of the project the decision
// is filed in, else that project, where the next session working for it hears.
//
// The carrier is asked even when the answer was written through it: a session
// recording what a person told it has the same work to file. A decision
// recorded already answered (decision_record) asked nobody, so it has none.
// Neither has an answer that cites the message it was given in (@yaks/task
// `answerAs`): the turn that read that message is at work on it.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import { settled, statusOf } from '@yaks/task'
import { SESSION } from './comp.ts'
import { ended, operatorOf } from './listen.ts'

type G = Pick<Graph, 'vocab' | 'read' | 'get'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''

// Whether a person gave the answer: it is by them, or it came through the
// conversation they hold with their assistant in another store, whose door
// signs as the assistant (./who.ts `attributing`). Whom it was assigned to is
// one unless the graph knows them for an agent: a store may ask someone it
// keeps no `person` row of yet.
let personal = async (g: G, task: Bundle): Promise<boolean> => {
  let { by, via } = comp(task, 'decided')
  let ids = [str(by), str(via)].filter(Boolean)
  if (!ids.length || !g.vocab.comp('person')) return false
  let agents = ['persona', 'project'].filter((c) => g.vocab.comp(c))
  let rows = await g.get(ids, ['person', SESSION, ...agents])
  let who = rows.find((b) => b.entity.eid == by)
  return !!who?.person ||
    !!by && by == comp(task, 'filed').assignee &&
      ![SESSION, ...agents].some((c) => who?.[c]) ||
    rows.some((b) => b.entity.eid == via && !!comp(b, SESSION).person)
}

// Whether the answer cites the message it was given in, in the write that
// recorded it. A message the question itself cites is not its answer's.
let quoted = async (g: G, task: Bundle): Promise<boolean> => {
  if (!['edge', 'cites', 'entry'].every((c) => g.vocab.comp(c))) return false
  let { at, via } = comp(task, 'decided')
  return (await g.read(
    line`.cites&.edge.from=${task.entity.eid}&.edge.to.entry&*`,
  )).some((b) => comp(b, 'created').at == at && comp(b, 'created').via == via)
}

// Whether one write both recorded the decision and answered it, which stamps
// one moment and one writer on both. The moment alone is not enough: an answer
// can land in the same millisecond as its question.
let recorded = (task: Bundle): boolean =>
  ['at', 'by', 'via'].every((p) =>
    comp(task, 'created')[p] == comp(task, 'decided')[p]
  )

/** Whether `task` is a decision a person answered whose asker is yet to hear. */
export let answered = async (g: G, task: Bundle): Promise<boolean> =>
  !!task.decision && !!comp(task, 'decided').choice && !recorded(task) &&
  await personal(g, task) && !await quoted(g, task)

/** The session or project asked to carry out a person's answer to `task`;
 * none where no person answered it, or `muting` holds everyone it could be. */
export let carrier = async (
  g: G,
  task: Bundle,
  muting: Set<Eid>,
): Promise<Eid | undefined> => {
  if (!await answered(g, task)) return
  let asker = str(comp(task, 'created').via)
  let [session] = asker ? await g.get([asker], [SESSION]) : []
  // A session behind a door is a person's conversation, which does no work here.
  if (
    session?.[SESSION] && !comp(session, SESSION).door && !muting.has(asker) &&
    !(await ended(g, [session])).has(asker)
  ) return asker
  let project = str(comp(task, 'filed').project)
  if (!project || muting.has(project)) return
  return await operatorOf(g, project) ?? project
}

// The unfinished work already requiring `task`, by the ids a person types.
let released = async (g: G, task: Eid): Promise<string[]> => {
  if (!g.vocab.comp('edge') || !g.vocab.comp('requires')) return []
  let from = (await g.read(
    line`.requires&.edge.to=${task}&.fields=edge.from`,
  )).map((b) => str(comp(b, 'edge').from)).filter(Boolean)
  return (from.length ? await g.get(from) : [])
    .filter((b) => b.task && !settled(statusOf(g.vocab, b)))
    .map(human(g.vocab))
}

/** What the carrier of an answer is asked to do with it. */
export let carrying = async (g: G, task: Bundle): Promise<string> => {
  let id = human(g.vocab)(task)
  let work = await released(g, task.entity.eid)
  return work.length
    ? `This answer is yours to carry out: ${work.join(', ')} already ` +
      `requires ${id}, so see that it is started, and file and start any ` +
      `other work the answer calls for as a task that requires ${id}.`
    : `This answer is yours to carry out: file the work it calls for as a ` +
      `task that requires ${id}, and start it. If it calls for none, ` +
      `nothing more is owed.`
}
