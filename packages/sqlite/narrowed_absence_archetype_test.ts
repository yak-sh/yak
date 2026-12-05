// A selection a stored value narrows tests an absent component by key,
// however many archetypes the store holds: a space's apps out of the trash,
// `.app.space=S&!trashed`, bound every archetype that wears no `trashed`, 700
// of them in the directory, to answer for its seven apps (bug 73244693).
import { graph } from '@yaks/graph'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { loadVocab } from '@yaks/vocab'
import { whole } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

// Each optional component an app may wear doubles its shapes.
let EXTRA = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
let vocab = loadVocab([archetypeDoc, {
  $defs: Object.fromEntries([
    ['space', {
      component: true,
      properties: { slug: { type: 'string', index: true } },
    }],
    ['app', {
      component: true,
      properties: { space: { type: 'string', ref: 'space', index: true } },
    }],
    ['trashed', { component: true, type: 'object' }],
    ...EXTRA.map((c) => [c, { component: true, type: 'object' }]),
  ]),
}])

// 64 spaces of eight apps, every other one in the trash, in `shapes` shapes,
// and what a query's second read costs.
let directory = (shapes: number) => {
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
      ...i % 8 ? [] : [{ entity: { eid: `s${i}` }, space: { slug: `s${i}` } }],
      {
        entity: { eid: `a${i}` },
        app: { space: `s${i - i % 8}` },
        ...i % 2 ? { trashed: {} } : {},
        ...worn(i),
      },
    ]).flat(),
  )
  return async (q: string) => {
    await g.read(whole(q))
    let before = steps()
    let rows = await g.read(whole(q))
    return {
      eids: rows.map((r) => r.entity.eid).sort(),
      cost: steps() - before,
    }
  }
}

for (
  let q of [
    '.app.space=s8&!trashed',
    '(.app.space.space.slug=s8&!trashed)|(.space.slug=s8)',
  ]
) {
  test(`a narrowed absence is tested by key, not by every shape: ${q}`, async () => {
    let one = await directory(32)(q)
    let many = await directory(512)(q)
    let live = ['a10', 'a12', 'a14', 'a8']
    let want = q.includes('|') ? [...live, 's8'] : live
    equal([one.eids, many.eids], [want, want])
    ok(many.cost < one.cost * 1.5, `${one.cost} then ${many.cost} steps`)
  })
}
