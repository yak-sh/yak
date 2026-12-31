// The first row a new entity takes of a component has no version to end, so
// its versions cost one statement. Any other row's last version is ended.
import { type Bundle, graph } from '@yaks/graph'
import { idDoc } from '@yaks/id'
import { as, col, fn, type History, NOW, select, table } from '@yaks/sql'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { open } from './db.ts'
import { storage } from './mod.ts'

let vocab = loadVocab([idDoc, {
  $defs: {
    entity: { component: true, properties: {} },
    page: { component: true, properties: { title: { type: 'string' } } },
    job: { component: true, properties: {} },
  },
}])
let history: History = {
  clock: {
    t: 'insert',
    into: 'clock',
    cols: ['at'],
    rows: [[NOW]],
    returning: [col('id')],
  },
  tip: select({ cols: [as(fn('max', col('id')), 'id')], from: table('clock') }),
}
let made = () => {
  let d = open(':memory:')
  d.query({
    t: 'create table',
    name: 'clock',
    cols: [{ name: 'id', type: 'integer', pk: true }, {
      name: 'at',
      type: 'text',
    }],
  })
  let ended = 0
  let query = d.query
  d.query = (s) => {
    if (s.t == 'update' && s.table == 'page$versions') ended++
    return query(s)
  }
  let store = storage(d, vocab, { history, number: { job: 'J' } })
  store.install()
  let g = graph({ storage: store, vocab })
  return {
    apply: (b: Bundle[]) => g.apply(b),
    patch: (b: Bundle[]) => store.tx((tx) => void tx.patch(b)),
    ended: () => ended,
    num: (eid: string) => store.get([eid])[0].entity.num,
    titles: (eid: string) =>
      store.statements.versions!.of({ eids: [eid], comps: ['page'] })
        .map((v) => [v.value.title, !v.to]),
  }
}

test('a new entity’s first row ends no version, and its next one does', async () => {
  let s = made()
  await s.apply([{ entity: { eid: 'a' }, page: { title: 'one' } }])
  equal(s.ended(), 0)
  await s.apply([{ entity: { eid: 'a' }, page: { title: 'two' } }])
  equal(s.titles('a').sort(), [['one', false], ['two', true]])
})

test('an entity numbered by a later write keeps the version that write ends', async () => {
  let s = made()
  await s.apply([{ entity: { eid: 'a' }, page: { title: 'one' } }])
  await s.apply([{ entity: { eid: 'a' }, job: {}, page: { title: 'two' } }])
  equal(s.num('a'), 1)
  equal(s.titles('a').sort(), [['one', false], ['two', true]])
})

test('a component a new entity is given twice in one patch keeps the last', async () => {
  let s = made()
  await s.patch([
    { entity: { eid: 'a' }, page: { title: 'one' } },
    { entity: { eid: 'a' }, page: { title: 'two' } },
  ])
  equal(s.titles('a'), [['two', true]])
})
