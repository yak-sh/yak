// What stands beside a backlink read costs its referrers, not the store: each
// target is looked up once, not once a reference column, and an absence is
// tested on each referrer by key, not against every archetype without it. A
// yaks.app directory read its 5 targets 279 times over, and bound 2,200
// archetype ids to answer 13 rows (T-4077).
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { parse } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let names = Array.from({ length: 24 }, (_, i) => `link${i}`)
let vocab = loadVocab([{
  $defs: {
    entity: { component: true, properties: { eid: { type: 'string' } } },
    mark: { component: true, properties: {} },
    seen: { component: true, properties: {} },
    ...Object.fromEntries(names.map((name) => [name, {
      component: true,
      properties: { to: { type: 'string', ref: 'entity' } },
    }])),
  },
}, archetypeDoc])
let { driver, steps } = stepping()
let store = storage({ ...driver, stable: true }, vocab)
store.install()
let g = graph({ storage: store, vocab, plugins: [archetypes()] })
let targets = ['a', 'b', 'c']
// One row pointing at each target, among 500 other shapes wearing neither
// absent component.
await g.apply([
  ...targets.map((eid) => ({ entity: { eid }, link1: {} })),
  ...targets.map((to) => ({ entity: { eid: `to-${to}` }, link0: { to } })),
  ...Array.from({ length: 500 }, (_, i) => ({
    entity: { eid: `shape-${i}` },
    ...Object.fromEntries(
      names.filter((_, bit) => (i + 1) >> bit & 1).map((name) => [name, {}]),
    ),
  })),
], { trusted: true })
let cost = (line: string) => {
  let before = steps()
  let eids = store.rows(parse(line)).map((r) => r.eid).sort()
  return { eids, steps: steps() - before }
}
let line = targets.map((eid) => `.refs=${eid}`).join('|')
cost(`(${line})&!mark&!seen`)
let one = cost('.refs=a'),
  three = cost(line),
  unmarked = cost(`(${line})&!mark&!seen`)

test('each backlink target is looked up once, however many columns', () => {
  equal(three.eids, ['to-a', 'to-b', 'to-c'])
  ok(one.steps < 150, `${one.steps} VM steps for one target`)
  ok(three.steps < 500, `${three.steps} VM steps for three`)
})

test('an absence beside a backlink read is tested on its rows alone', () => {
  equal(unmarked.eids, ['to-a', 'to-b', 'to-c'])
  ok(
    unmarked.steps < three.steps + 200,
    `${unmarked.steps} VM steps, ${three.steps} without the absence`,
  )
})
