// The assignment a native task session started with, independent of its claim.
import type { Bundle, Comp, Eid, Graph, ReadTx } from '@yaks/graph'
import { addressed, argsOf } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { human } from '@yaks/id'
import type { Item } from '@yaks/model'
import { line } from '@yaks/query'
import { done, settled, statusComps, statusOf } from '@yaks/task'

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

export let taskContext = async (g: Graph, session: Eid): Promise<Item[]> => {
  let task = await assignment(g, session)
  if (!task) return []
  let [row] = await g.get([task], statusComps(g.vocab))
  let status = row && statusOf(g.vocab, row)
  if (!settled(status)) return []
  let ready = status == 'cancelled' || await done(g, task)
  return [{
    kind: 'instruction',
    text: `Your assigned task ${human(g.vocab)(row)} is ${status}. ` +
      (ready
        ? 'Finish any outstanding child reports, give your final report, and end this task session.'
        : 'It still has open dependencies. Finish or report those before closing this session.'),
  }]
}

export let readyToEnd = async (g: Graph, task: Eid): Promise<boolean> => {
  let [row] = await g.get([task], statusComps(g.vocab))
  return !!row && (statusOf(g.vocab, row) == 'cancelled' || await done(g, task))
}

export let tailOf = async (
  tx: Pick<ReadTx, 'read'>,
  session: Eid,
): Promise<Eid | undefined> =>
  (await tx.read(
    line`.entry.session=${session}&.order=-entry.seq&.limit=1&.fields=entity.eid`,
  ))[0]?.entity.eid
