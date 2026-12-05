// A piece of an id is the start of the eid it was copied from (@yaks/query
// `idFragment`), so finding one seeks the eid index. An app store kept
// 208,204 rows of one kind and read every one of them to answer a kind's
// `.entity.eid~=` with nothing (bug 39c7d564).
import { graph, mint } from '@yaks/graph'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { kernelDoc } from '@yaks/kernel'
import { loadVocab } from '@yaks/vocab'
import { equal, ok, test } from '@yaks/testing'
import { matcher } from '@yaks/match'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let vocab = loadVocab([kernelDoc, archetypeDoc, {
  $defs: {
    video: { component: true, properties: { title: { type: 'string' } } },
    hidden: { component: true },
  },
}])
let meter = stepping()
let store = storage(meter.driver, vocab)
store.install()
let g = graph({ storage: store, vocab, plugins: [archetypes()] })
let eids = Array.from({ length: 2_000 }, () => mint())
g.apply(eids.map((eid, i) => ({
  entity: { eid },
  video: { title: `video ${i}` },
  ...i % 7 ? {} : { hidden: {} },
})))
let sha = 'c0ffee' + '0'.repeat(34)
g.apply([{ entity: { eid: sha }, video: { title: 'by its content' } }])
let wanted = eids[1]
let handle = wanted.replaceAll('-', '').slice(0, 10)
let scoped = { visibility: { entity: '!hidden' } }

let cases: [string, string, string[]][] = [
  ['a handle copied without its #', `.video .entity.eid~=${handle}`, [wanted]],
  ['the first group', `.video .eid~=${wanted.slice(0, 8)}`, [wanted]],
  ['groups with their dashes', `.video .eid~=${wanted.slice(0, 13)}`, [
    wanted,
  ]],
  ['a short SHA', '.video .entity.eid~=C0FFEE', [sha]],
  ['hex no eid starts with', '.video .entity.eid~=abcdef0123', []],
]
for (let [name, line, rows] of cases) {
  store.rows(line, scoped)
  test(`${name} seeks the eid index`, () => {
    let steps = meter.steps(), scanned = meter.scanned()
    equal(store.rows(line, scoped).map((r) => r.eid), rows)
    equal(meter.scanned() - scanned, 0)
    let spent = meter.steps() - steps
    ok(spent < 1_000, `${spent} VM steps`)
  })
}

test('a fragment of a hidden entity names nothing to a reader it is hidden from', () =>
  equal(store.rows(`.video .eid~=${eids[0].slice(0, 8)}`, scoped), []))

test('hex from inside an id is no fragment of it', () =>
  equal(store.rows(`.video .entity.eid~=${wanted.slice(9, 18)}`), []))

test('a live match reads a fragment as the store does', () => {
  let rows = [...eids.slice(1), sha].map((eid) => ({
    entity: { eid },
    video: {},
  }))
  for (let [, line, found] of cases) {
    equal(matcher(line, vocab)(rows).map((b) => b.entity.eid), found)
  }
})
