// An alternative a walk selects drives from the rows the walk reaches. Tested
// row by row, `(.entity.eid=A&.app)|(.space&.app.space[<=1]<-A)`, an app and
// the space it is in, read every space in the directory (bug 73244693).
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '../sqlite/mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    space: { component: true, properties: {} },
    app: {
      component: true,
      properties: { space: { type: 'string', ref: 'space', index: true } },
    },
    doc: { component: true, properties: { title: { type: 'string' } } },
  },
})

// `n` spaces with an app each, and the app `a0` and its space read.
let directory = async (n: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  g.apply(
    Array.from({ length: n }, (_, i) => [
      { entity: { eid: `s${i}` }, space: {}, doc: { title: 'space' } },
      {
        entity: { eid: `a${i}` },
        app: { space: `s${i}` },
        doc: { title: 'app' },
      },
    ]).flat(),
  )
  let before = steps()
  let rows = await g.read(
    '(.entity.eid=a0&.app&.doc)|(.space&.app.space[<=1]<-a0&.doc)',
  )
  return { eids: rows.map((r) => r.entity.eid).sort(), cost: steps() - before }
}

test('an alternative a walk selects reads the rows it reaches', async () => {
  let small = await directory(10), large = await directory(2_000)
  equal([small.eids, large.eids], [['a0', 's0'], ['a0', 's0']])
  ok(large.cost - small.cost < 1_000, `${small.cost} then ${large.cost} steps`)
})
