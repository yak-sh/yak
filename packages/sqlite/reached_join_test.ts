// The properties a projection reads of one component through a reference
// share a lookup of that component's row: a person's seats with their
// spaces' thirty-odd components read every property of every space with
// one lookup each (bug 73244693).
import { graph } from '@yaks/graph'
import { whole } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { equal, ok, test } from '@yaks/testing'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let PROPS = 'abcdefghijkl'.split('')
let vocab = loadVocab({
  $defs: {
    place: { component: true, properties: { slug: { type: 'string' } } },
    plan: {
      component: true,
      properties: Object.fromEntries(PROPS.map((p) => [p, { type: 'string' }])),
    },
    seat: {
      component: true,
      properties: { place: { type: 'string', ref: 'entity' } },
    },
  },
})

let { driver, steps } = stepping()
let store = storage(driver, vocab)
store.install()
let g = graph({ storage: store, vocab })
await g.apply(
  Array.from({ length: 40 }, (_, i) => [
    {
      entity: { eid: `p${i}` },
      place: { slug: `p${i}` },
      ...i % 2
        ? {}
        : { plan: Object.fromEntries(PROPS.map((p) => [p, `${p}${i}`])) },
    },
    { entity: { eid: `s${i}` }, seat: { place: `p${i}` } },
  ]).flat(),
)

let cost = async (props: string[]) => {
  let q = whole(
    `.seat&.fields=seat,seat.place.place.slug,` +
      props.map((p) => `seat.place.plan.${p}`).join(','),
  )
  let before = steps()
  let rows = await g.read(q)
  return { rows, steps: steps() - before }
}

test('properties of a component reached through a reference are read with one lookup', async () => {
  let one = await cost(['a']), all = await cost(PROPS)
  ok(all.steps < one.steps * 1.5, `${one.steps} -> ${all.steps} steps`)
})

test('a reached component reads each property, and nothing where it is absent', async () => {
  let { rows } = await cost(['a', 'l'])
  let at = (eid: string) => rows.find((r) => r.entity.eid == eid)
  equal(at('p2')?.plan, { a: 'a2', l: 'l2' })
  equal([at('p3')?.plan, at('p3')?.place], [undefined, { slug: 'p3' }])
  equal(at('s3')?.seat, { place: 'p3' })
})
