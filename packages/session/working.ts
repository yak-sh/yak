// The helpers a session started, and whether any of them is still at work.
import { line } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { dispatchStatus } from './admission.ts'
import { entryStatus } from './reach.ts'

/** Direct children, including forks created by the session tools; with
 * `since`, only those created at or after it, so a session that has started
 * thousands over its life is asked about one run's. */
export let children = (
  g: Graph,
  session: Eid,
  since?: string,
): Promise<Bundle[]> =>
  Promise.resolve(
    g.vocab.comp('spawned')
      ? g.read(
        since == null
          ? line`.spawned.parent=${session}&*`
          : line`.spawned.parent=${session}&.created.at>=${since}&*`,
      )
      : [],
  )

/** Whether a helper of `session` is still working, or a helper of one; with
 * `repliesOnly`, only those whose reply the session is owed. */
export let workingChildren = async (
  g: Graph,
  session: Eid,
  repliesOnly = false,
): Promise<boolean> => {
  for (let c of await children(g, session)) {
    if (repliesOnly && (c.spawned as Comp | undefined)?.notice) continue
    let place = dispatchStatus(c)
    if (place != null && place != 'settled') return true
    let status = await entryStatus(g, c.entity.eid)
    if (!['settled', 'failed', 'stopped'].includes(status)) return true
    if (status == 'settled' && await workingChildren(g, c.entity.eid)) {
      return true
    }
  }
  return false
}
