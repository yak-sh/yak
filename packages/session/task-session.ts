// The assignment a native task session started with, independent of its claim.
import type { Below, Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { addressed, argsOf } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { human } from '@yaks/id'
import type { Item } from '@yaks/model'
import { and, eq, gt, line, or, parse, present } from '@yaks/query'
import { settled, statusComps, statusOf } from '@yaks/task'
import { done } from './awaits.ts'
import { CLAIM } from './comp.ts'
import { entryStatus } from './reach.ts'
import { UNFINISHED } from './state.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

export let assignment = async (
  g: Graph,
  session: Eid,
): Promise<Eid | undefined> => {
  // A host may speak sessions and tasks without running native task sessions:
  // an app's store on yaks.app declares no `native`, so it has no assignments.
  if (
    !g.vocab.prop('session', 'task') || !g.vocab.comp('task') ||
    !g.vocab.comp('native')
  ) return
  let [row] = await g.read(
    line`.entity.eid=${session}&.native&.fields=session.task,session.source,session.operator,session.standing`,
  )
  let s = comp(row, 'session')
  if (!row || s?.operator || s?.standing) return
  if (typeof s?.task == 'string') return s.task
  // Older session_spawn rows already name their assignment on the source call.
  if (typeof s?.source != 'string' || s.operator !== false) return
  let [call] = await g.get([s.source], ['call'])
  let task = call?.call && argsOf(call).task
  if (typeof task != 'string' || !task) return
  try {
    return (await addressed(g, [task], 'task'))[0]
  } catch (error) {
    if (!(error instanceof Refused)) throw error
  }
}

/** A session started for `task` that is still at work or about to be, whether
 * or not it kept its claim: a new run beside it would be a second writer. */
export let underway = async (
  g: Graph,
  task: Eid,
  but?: Eid,
): Promise<Eid | undefined> => {
  if (!g.vocab.prop('session', 'task') || !g.vocab.comp('native')) return
  let rows = await g.read(
    line`.session.task=${task}&.native&!session.ended&.fields=entity.eid`,
  )
  for (let { entity: { eid } } of rows) {
    if (eid != but && UNFINISHED.includes(await entryStatus(g, eid))) return eid
  }
}

// A session resumed after its task passed to another leaves it there.
let yielding = async (
  g: Graph,
  session: Eid,
  task: Bundle | undefined,
): Promise<Item[]> => {
  let holder = comp(task, CLAIM)?.session
  if (!task || typeof holder != 'string' || holder == session) return []
  let id = human(g.vocab)
  let [other] = await g.get([holder], ['session'])
  return [{
    kind: 'instruction',
    text: `Your assigned task ${id(task)} is now held by session ` +
      `${other ? id(other) : holder}, which works on it instead of you. ` +
      'Change nothing more for it. Send that session what it needs from you, ' +
      'such as where your unlanded changes are, then give your final report.',
  }]
}

// The open tasks a session holds besides the one it was started for: a bug its
// landing raised, or a task it took up on the way.
let alsoHeld = async (
  g: Graph,
  session: Eid,
  task: Eid,
): Promise<Bundle[]> =>
  await g.read(
    line`.task&.claim.session=${session}&!completed&!cancelled&!blocked&.entity.eid!=${task}&.fields=entity`,
  )

/** Where the task a session was started for stands, sent beside each request
 * and never kept as an entry. It arrives again with every request, so it says
 * so, and it states what is so rather than ordering an end: read as an order,
 * it had sessions drop the bug they had just been sent (T-10668). */
export let taskContext = async (g: Graph, session: Eid): Promise<Item[]> => {
  let task = await assignment(g, session)
  if (!task) return []
  let [row] = await g.get([task], statusComps(g.vocab))
  let status = row && statusOf(g.vocab, row)
  if (!settled(status)) return await yielding(g, session, row)
  let id = human(g.vocab)
  let ready = status == 'cancelled' || await done(g, task)
  let held = (await alsoHeld(g, session, task)).map(id)
  return [{
    kind: 'instruction',
    text: 'Task status, repeated with every request and not a new message: ' +
      `your assigned task ${id(row)} is ${status}. ` +
      (ready ? '' : 'It still has open dependencies to finish or report. ') +
      (held.length
        ? `You also hold ${
          held.join(', ')
        }, still open: carry on with that work. `
        : '') +
      'This does not ask you to stop: work a later message gave you is still yours to finish. ' +
      'Once nothing is left, give your final report, and the session closes by itself.',
  }]
}

export let readyToEnd = async (g: Graph, task: Eid): Promise<boolean> => {
  let [row] = await g.get([task], statusComps(g.vocab))
  return !!row && (statusOf(g.vocab, row) == 'cancelled' || await done(g, task))
}

/** The seq of the session's newest entry, 0 where it has none. */
export let tailOf = async (
  g: Pick<Graph, 'read'>,
  session: Eid,
): Promise<number> => {
  let [last] = await g.read(
    line`.entry.session=${session}&.order=-entry.seq&.limit=1&.fields=entry.seq`,
  )
  return Number((last?.entry as Comp | undefined)?.seq ?? 0)
}

/** The condition that nothing has landed in the session since `tail`
 * ({@link tailOf}), for a write that must not overtake it. */
export let quietSince = (session: Eid, tail: number): Below => ({
  query: parse(String(line`.entry.session=${session}&.entry.seq>${tail}`)),
  count: 1,
})

/** The condition that a call made by the ask at `seq` is still the session's
 * to wait on: no newer ask, and no result of it, has landed since. */
export let awaitedSince = (session: Eid, seq: number, call: Eid): Below => ({
  query: and(
    eq('entry.session', session),
    gt('entry.seq', seq),
    or(present('ask'), eq('result.call', call)),
  ),
  count: 1,
})
