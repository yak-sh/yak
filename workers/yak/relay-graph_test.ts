// A store's graph over its door answers a lookup as the store's own graph does.
import type { Comp } from '@yaks/graph'
import { and, eq } from '@yaks/query'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { equal, test } from '@yaks/testing'
import { appStore } from './directory.ts'
import { graphOver } from './relay-graph.ts'
import { platform, seeded } from './serving-probe.ts'

test('a lookup over the door takes many eids and answers the deleted', async () => {
  await using p = platform()
  let { space, app } = await seeded(p.env, 'private')
  let g = graphOver(metaOf(appStore(p.env.STORE, space, app, p.env), KERNEL))
  let eids = Array.from({ length: 250 }, () => crypto.randomUUID())
  await g.apply(eids.map((eid) => ({ entity: { eid }, doc: { title: eid } })))
  await g.apply([{ entity: { eid: eids[0] }, $delete: true }])
  for (let comps of [undefined, ['doc']]) {
    let rows = await g.get(eids, comps)
    equal(rows.map((r) => r.entity.eid).sort(), [...eids].sort())
    equal(
      rows.filter((r) => r.tombstone).map((r) => r.entity.eid),
      [eids[0]],
    )
    equal(rows.filter((r) => (r.doc as Comp)?.title).length, 249)
  }
  equal(await g.get([]), [])
  // An empty eid names nothing, alone or among others.
  equal(await g.get(['']), [])
  equal((await g.get(['', eids[1]])).map((r) => r.entity.eid), [eids[1]])
  // A query built as a tree reads as its line does.
  let [row] = await g.read(and(eq('doc.title', eids[1])))
  equal(row.entity.eid, eids[1])
})
