// What a catalog says of each model's window, kept on the graph's model rows.

import type { Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Listed } from './mod.ts'
import { MODEL } from './vocab.ts'

/** Give each listed model's row the window its catalog says, where the row
 * has none of its own: a window set by hand stands. Answers each listed
 * model with the window its row now has. */
export let windows = async (
  graph: Pick<Graph, 'get' | 'apply'>,
  models: Listed[],
): Promise<Listed[]> => {
  let eids = models.map((m) => identityEid(MODEL, [m.name]))
  let rows = new Map(
    (await graph.get(eids, [MODEL])).map((b) => [b.entity.eid, b[MODEL]]),
  )
  let own = (i: number) =>
    Number((rows.get(eids[i]) as Comp | undefined)?.context) || undefined
  let filled = models.flatMap((m, i) =>
    rows.get(eids[i]) && !own(i) && m.context
      ? [{ entity: { eid: eids[i] }, [MODEL]: { context: m.context } }]
      : []
  )
  if (filled.length) await graph.apply(filled, { trusted: true })
  return models.map((m, i) => ({ name: m.name, context: own(i) ?? m.context }))
}
