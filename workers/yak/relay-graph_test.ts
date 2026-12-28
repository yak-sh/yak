// A store's graph over its door answers a lookup as the store's own graph does.
import type { Comp } from '@yaks/graph'
import { and, eq } from '@yaks/query'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { equal, test } from '@yaks/testing'
import { appStore } from './directory.ts'
import { graphOver } from '@yaks/store/store-graph'
import { seeded, signedPlatform as platform } from './testing.ts'
import { meta } from './speaks.ts'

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

test("a handler's read over the door answers whole rows, as in the store", async () => {
  await using p = platform()
  let { space, app } = await seeded(p.env, 'private')
  let { apply, get, read, tx } = graphOver(
    metaOf(appStore(p.env.STORE, space, app, p.env), KERNEL),
  )
  let eid = crypto.randomUUID(), title = crypto.randomUUID()
  await apply([{ entity: { eid }, doc: { title }, comment: { target: eid } }])
  let [row] = await tx.read(`.doc.title=${title}` as never)
  equal((row.comment as Comp)?.target, eid)
  equal(!!row.created, true)
  let [cut] = await tx.read(`.doc.title=${title}` as never, undefined, ['doc'])
  equal([!!cut.doc, !!cut.comment], [true, false])
  equal(await tx.read('.doc' as never, { eids: [] }), [])
  // Read through the graph, options hold as they do in the store.
  equal(await read('.doc', { eids: [] }), [])
  equal((await read('.doc', { eids: [eid] })).map((r) => r.entity.eid), [eid])
  let none = { visibility: { entity: `.doc.title=${crypto.randomUUID()}` } }
  equal(await read(`.doc.title=${title}`, none), [])
  equal(await get([eid], undefined, none), [])
})

test("the directory's relayed reads answer whole rows too", async () => {
  await using p = platform()
  let { space } = await seeded(p.env, 'private')
  let { tx } = graphOver(meta(p.env))
  let [row] = await tx.read(`.space.slug=${space.slug}` as never)
  equal(row.entity.eid, space.eid)
  equal(!!row.doc, true)
})
