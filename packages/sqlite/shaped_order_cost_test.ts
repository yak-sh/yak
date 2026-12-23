// A page of a component's owners in another component's order, whose tests
// archetypes answer, reads the owners passing them and not every owner.
import { archetypeDoc } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { col, eq, lit } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { labelStored, loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

let vocab = labelStored(loadVocab([archetypeDoc, {
  $defs: {
    entity: { component: true, properties: { num: { type: 'number' } } },
    created: {
      component: true,
      properties: { at: { type: 'number', index: true } },
    },
    job: { component: true },
    finished: { component: true },
    other: { component: true },
  },
}]))

// 60 open jobs, older than `finished` finished ones, in a store whose entity
// ids run into the millions, so the census reads its jobs as few.
let page = async (finished: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab, { number: true, counts: 'lazy' })
  store.install()
  seed(store, [
    { entity: { eid: 'far', num: 1_000_000 } },
    ...Array.from({ length: 60 }, (_, i) => ({
      entity: { eid: `open-${i}`, num: i + 1 },
      job: {},
      created: { at: i },
    })),
    ...Array.from({ length: finished }, (_, i) => ({
      entity: { eid: `done-${i}`, num: i + 61 },
      job: {},
      finished: {},
      created: { at: i + 60 },
    })),
    ...Array.from({ length: 6_000 }, (_, i) => ({
      entity: { eid: `other-${i}`, num: i + 61 + finished },
      other: {},
      created: { at: i + 60 + finished },
    })),
  ])
  driver.query({
    t: 'update',
    table: 'entity',
    set: { id: lit(5_000_000) },
    where: eq(col('eid'), lit('far')),
  })
  let g = graph({ vocab, storage: store })
  let query = line`.job !finished * .order=-created.at .limit=3`
  await g.read(query)
  let from = steps()
  let rows = await g.read(query)
  return { names: rows.map((r) => r.entity.eid), steps: steps() - from }
}

let few = await page(20), many = await page(2_000)

test('a page of open jobs is the newest of them', () => {
  equal(few.names, ['open-59', 'open-58', 'open-57'])
  equal(many.names, few.names)
})

test('a page of open jobs does not read the finished ones', () => {
  ok(many.steps < few.steps * 1.2, `${few.steps} then ${many.steps} steps`)
})
