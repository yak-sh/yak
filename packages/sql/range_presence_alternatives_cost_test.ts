// A range beside alternatives that each name a component reads the
// alternatives' own owners and tests the range on each: carried into every
// arm, the range was sought once and every row it held tested against each
// alternative, so `.created.at<…` beside `(.decision .decided | .design)` read
// every creation stamp the box ever wrote, 2,783 ms for 615 rows, where
// either half alone took under 200 ms (T-7674).
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { stepping } from '../sqlite/testing.ts'

let vocab = loadVocab([archetypeDoc, {
  $defs: {
    created: {
      component: true,
      properties: { at: { type: 'string', format: 'date-time', index: true } },
    },
    decision: { component: true, properties: {} },
    decided: { component: true, properties: {} },
    design: { component: true, properties: {} },
    note: { component: true, properties: {} },
  },
}])
let meter = stepping(), store = storage(meter.driver, vocab)
let g = graph({ storage: store, vocab, plugins: [archetypes()] })
await g.install()
let N = 4000
let at = (i: number) =>
  new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()
await g.apply([
  ...Array.from({ length: N }, (_, i) => ({
    entity: { eid: `n${i}` },
    note: {},
    created: { at: at(i) },
  })),
  ...Array.from({ length: 20 }, (_, i) => ({
    entity: { eid: `d${i}` },
    decision: {},
    ...i % 2 ? { decided: {} } : {},
    created: { at: at(i * 200) },
  })),
  ...Array.from({ length: 10 }, (_, i) => ({
    entity: { eid: `g${i}` },
    design: {},
    created: { at: at(i * 400) },
  })),
])

let before = at(N)
let q = `(.created.at<${before}) (.decision .decided | .design)`

test('a range beside presence alternatives reads their owners', () => {
  store.read(q)
  let start = meter.steps()
  equal(store.read(q).length, 20)
  let steps = meter.steps() - start
  ok(steps < N, `${steps} VM steps`)
})
