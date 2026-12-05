// An alternative that names its row, or reaches it by a walk, tests that row
// by key, however many archetypes the store holds: an app and the space it is
// in, `(.entity.eid=A&.app)|(.space&.app.space[<=1]<-A)`, read the directory's
// 1,154 archetype ids of apps and spaces to answer two rows (bug 73244693).
import { graph } from '@yaks/graph'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { loadVocab } from '@yaks/vocab'
import { equal, ok, test } from '@yaks/testing'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

// Each optional component an app or space may wear doubles their shapes.
let EXTRA = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
let vocab = loadVocab([archetypeDoc, {
  $defs: Object.fromEntries([
    ['space', { component: true, type: 'object' }],
    ['app', {
      component: true,
      properties: { space: { type: 'string', ref: 'space', index: true } },
    }],
    ...EXTRA.map((c) => [c, { component: true, type: 'object' }]),
  ]),
}])

// `shapes` shapes each of space and app, 512 of them, and what reading the
// app `a0` and its space costs.
let directory = async (shapes: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  let worn = (i: number) =>
    Object.fromEntries(
      EXTRA.filter((_, b) => (i % shapes >> b) & 1).map((c) => [c, {}]),
    )
  g.apply(
    Array.from({ length: 512 }, (_, i) => [
      { entity: { eid: `s${i}` }, space: {}, ...worn(i) },
      { entity: { eid: `a${i}` }, app: { space: `s${i}` }, ...worn(i) },
    ]).flat(),
  )
  const q = '(.entity.eid=a0&.app)|(.space&.app.space[<=1]<-a0)'
  await g.read(q)
  let before = steps()
  let rows = await g.read(q)
  return { eids: rows.map((r) => r.entity.eid).sort(), cost: steps() - before }
}

test('a named alternative tests its row by key, not by every shape', async () => {
  let one = await directory(1), many = await directory(512)
  equal([one.eids, many.eids], [['a0', 's0'], ['a0', 's0']])
  ok(many.cost < one.cost * 1.5, `${one.cost} then ${many.cost} steps`)
})
