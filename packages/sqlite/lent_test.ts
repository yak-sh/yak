// The versions a store with history lends: what each component held, and the
// transactions it held it between.
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import {
  as,
  col,
  fn,
  type History,
  NOW,
  select,
  table,
  type Version,
} from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { mem } from './testing.ts'
import { storage } from './mod.ts'

let vocab = loadVocab([{
  $defs: {
    page: {
      component: true,
      properties: {
        title: { type: 'string' },
        parent: { type: 'string', ref: 'page', death: 'detach' },
      },
    },
    lease: {
      component: true,
      journal: false,
      properties: { holder: { type: 'string' } },
    },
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

let d = mem()
d.query({
  t: 'create table',
  name: 'clock',
  cols: [{ name: 'id', type: 'integer', pk: true }, {
    name: 'at',
    type: 'text',
  }],
})
let store = storage(d, vocab, { history })
store.install()
let g = graph({ storage: store, vocab })
let page = (eid: string, page: Record<string, unknown>): Bundle => ({
  entity: { eid },
  page,
})
await g.apply([page('a', { title: 'Plan' }), {
  entity: { eid: 'a' },
  lease: { holder: 'x' },
}])
await g.apply([page('b', { title: 'Notes', parent: 'a' })])
await g.apply([page('a', { title: 'Retro' })])
await g.apply([{ entity: { eid: 'b' }, $delete: true }])
await g.apply([page('b', { title: 'Again' })])

// `page a 1..3 {"title":"Plan"}`; an open version ends at 0.
let said = (vs: Version[]) =>
  vs.map((v) =>
    `${v.comp} ${v.eid} ${v.from}..${v.to}` +
    (v.comp == 'page' ? ` ${JSON.stringify(v.value)}` : '')
  )
let of = store.statements.versions!.of
let seen = {
  a: said(of({ eids: ['a'] })),
  b: said(of({ eids: ['b'] })).sort(),
  pages: said(of({ comps: ['page'], since: 3, until: 3 })),
  text: said(of({ text: 'Not' })),
  nobody: of({ eids: ['nobody'] }),
  exempt: of({ comps: ['lease'] }),
}

test('an entity’s versions say what each component held, and when', () => {
  equal(seen.a, [
    'page a 1..3 {"title":"Plan"}',
    'page a 3..0 {"title":"Retro"}',
  ])
})

test('a deletion ends every version, and a return opens another', () => {
  equal(seen.b, [
    'page b 2..4 {"title":"Notes","parent":"a"}',
    'page b 5..0 {"title":"Again"}',
    'tombstone b 4..5',
  ])
})

test('versions are asked for by component, transaction and text', () => {
  equal(seen.pages, [
    'page a 1..3 {"title":"Plan"}',
    'page b 2..4 {"title":"Notes","parent":"a"}',
    'page a 3..0 {"title":"Retro"}',
  ])
  equal(seen.text, ['page b 2..4 {"title":"Notes","parent":"a"}'])
})

test('an unknown entity and an exempt component have no versions', () => {
  equal([seen.nobody, seen.exempt], [[], []])
})
