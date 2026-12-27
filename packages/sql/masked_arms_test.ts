// Under a scope that also hides some components' rows, each alternative of an
// OR picks ids from the unscreened entities, and the read they are joined to
// screens them: no hidden entity is answered, counted or followed to.
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { preparedDriver, snapshot } from '../sqlite/testing.ts'
import { storage } from '../sqlite/mod.ts'

let text = { type: 'string' as const }
let vocab = loadVocab({
  $defs: {
    paper: {
      component: true,
      properties: { team: text, on: { ...text, ref: 'entity' } },
    },
    note: { component: true, properties: { team: text } },
    secret: { component: true, properties: { team: text } },
    hidden: { component: true },
  },
})
let store = storage(preparedDriver(snapshot(vocab, {})), vocab, {
  schemaReady: () => true,
})
let g = graph({ storage: store, vocab })
await g.apply([
  { entity: { eid: 'a' }, paper: { team: 'x' }, secret: { team: 's' } },
  { entity: { eid: 'b' }, note: { team: 'x' } },
  { entity: { eid: 'c' }, paper: { team: 'x' }, hidden: {} },
  { entity: { eid: 'd' }, note: { team: 'x' }, hidden: {} },
  { entity: { eid: 'e' }, paper: { team: 'y', on: 'c' } },
  { entity: { eid: 'f' }, paper: { team: 'y', on: 'a' } },
  { entity: { eid: 'g' }, note: { team: 'x' } },
])
await g.apply([{ entity: { eid: 'g' }, $delete: true }])

let visibility = {
  entity: '!hidden',
  components: { secret: '.entity.eid=none' },
}
let cases: [string, string[]][] = [
  ['.paper.team=x|.note.team=x', ['a', 'b']],
  ['(.paper.team=x|.note.team=x)&!secret', ['a', 'b']],
  ['.entity.eid=c|.entity.eid=d|.entity.eid=b', ['b']],
  ['.paper|(.note.team=x|.hidden)', ['a', 'b', 'e', 'f']],
  ['.secret.team=s|.note.team=x', ['b']],
  ['.secret|.note', ['b']],
  ['.paper.on.paper.team=x|.note.team=zz', ['f']],
  ['.paper.team=y&(.paper.on.paper.team=x|.note.team=x)', ['f']],
]
for (let [q, want] of cases) {
  test(`a masked scope answers only what it admits: ${q}`, () => {
    let rows = store.read(q as '.paper', { visibility }) as Bundle[]
    equal(rows.map((b) => b.entity.eid).sort(), want)
  })
}
