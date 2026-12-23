// A marker beside an indexed reference is probed on the walked row's key,
// before the row's entity is read: a session's 127,823 entries each read their
// entity to find that none was `droppable` (bug 8276600f).
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { stepping } from '../sqlite/testing.ts'

let vocab = loadVocab([archetypeDoc, {
  $defs: {
    room: { component: true, properties: {} },
    line: {
      component: true,
      properties: { room: { type: 'string', ref: 'room', index: true } },
    },
    marked: { component: true, properties: {} },
  },
}])
let meter = stepping(), store = storage(meter.driver, vocab)
let g = graph({ storage: store, vocab, plugins: [archetypes()] })
await g.install()
let N = 2000
await g.apply([
  { entity: { eid: 'r' }, room: {} },
  { entity: { eid: 'other' }, room: {} },
  ...Array.from({ length: N }, (_, i) => ({
    entity: { eid: `l${i}` },
    line: { room: 'r' },
    ...i == 7 || i == 8 ? { marked: {} } : {},
  })),
  // Enough marked elsewhere that the reference drives, not the marker, and
  // still fewer than the lines.
  ...Array.from({ length: 400 }, (_, i) => ({
    entity: { eid: `far${i}` },
    line: { room: 'other' },
    marked: {},
  })),
])
let q = '.line.room=r .marked'
store.rows(q)

test('a marker beside an indexed reference is probed before the entity is read', () => {
  let start = meter.steps()
  equal(store.rows(q).length, 2)
  let steps = meter.steps() - start
  // Read after its entity, each line cost 20 steps; before, 10.
  ok(steps < 14 * N, `${steps} VM steps`)
})
