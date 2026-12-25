// What a task waits on, as the sessions working it see it.
import type { Eid, Graph } from '@yaks/graph'
import {
  dependencies,
  REQUIRES,
  settled,
  statusComps,
  statusOf,
} from '@yaks/task'

/** What `task` waits on: its dependencies, but not the sessions it contains.
 * Those are conversations kept on the task, which never settle, and one of
 * them may be the session holding it. */
export let awaitedBy = async (g: Graph, task: Eid): Promise<Eid[]> => {
  let ids = await dependencies(g, task)
  if (!ids.length) return ids
  let kept = new Set(
    (await g.storage.get(ids, ['session', 'task']))
      .filter((b) => b?.session && !b.task).map((b) => b.entity.eid),
  )
  if (!kept.size) return ids
  let required = await dependencies(g, task, { relations: [REQUIRES] })
  return ids.filter((id) => !kept.has(id) || required.includes(id))
}

/** Whether `task` has settled, and all it waits on ({@link awaitedBy}) too. */
export let done = async (g: Graph, task: Eid): Promise<boolean> => {
  let marks = statusComps(g.vocab)
  let [row] = await g.storage.get([task], marks)
  if (!row || !settled(statusOf(g.vocab, row))) return false
  let ids = await awaitedBy(g, task)
  if (!ids.length) return true
  let over = (await g.storage.get(ids, marks))
    .filter((b) => b && settled(statusOf(g.vocab, b)))
  return over.length == ids.length
}
