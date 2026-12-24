// The `@yaks/replay/effects` facet: page views forgotten with their clicks and
// their events' blobs 90 days after they began, when the daily wake the
// `replays` sweep tags fires: a batch at a time, until none that old is left.
import type { Comp, Graph } from '@yaks/graph'
import type { Objects } from '@yaks/blob'
import type { Handlers } from '@yaks/effects'
import { forget } from './mod.ts'

/** What a host lends: the bucket the recorded events are kept in. */
export type Lent = {
  store?: { graph?: Graph }
  objects?: Pick<Objects, 'list' | 'delete'>
}

export let effects = (
  host: { graph: Graph },
  { store, objects }: Lent = {},
): Handlers =>
  objects
    ? {
      forget_replays: async (event, tx) => {
        let [row] = await tx.get([event.entity.eid])
        let fired = (row?.fired as Comp | undefined)?.at
        if (!fired) return
        let graph = store?.graph ?? host.graph
        let rows = {
          query: (q: Parameters<Graph['read']>[0]) => graph.read(q),
          apply: (bundles: Parameters<Graph['apply']>[0]) =>
            graph.apply(bundles),
        }
        while (await forget({ rows, objects }, new Date(String(fired))) > 0);
      },
    }
    : {}
