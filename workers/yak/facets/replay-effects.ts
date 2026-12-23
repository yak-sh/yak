// Page views recorded for replay (@yaks/replay), forgotten with their clicks
// and their events' blobs 90 days after they began, when the daily
// `yak-replays` wake fires: a batch at a time, until none that old is left.
import type { Comp } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import { forget, type Rows } from '@yaks/replay'
import type { Options } from './store.ts'
import { r2RawObjects } from '@yaks/platform/bucket'

export let effects = (_host: unknown, options: Options): Handlers => {
  let at = options.store
  if (!at.meta) return {}
  return {
    forget_replays: async (event, tx) => {
      let [row] = await tx.get([event.entity.eid])
      let fired = (row?.fired as Comp | undefined)?.at
      if (!fired || !at.env.BLOBS) return
      let rows: Rows = {
        query: (q) => at.graph.read(q),
        apply: (bundles) => at.graph.apply(bundles),
      }
      let objects = r2RawObjects(at.env.BLOBS)
      while (await forget({ rows, objects }, new Date(String(fired))) > 0);
    },
  }
}
