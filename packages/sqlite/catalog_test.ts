// Catalog snapshots must not reread persistent rows while their connection's
// catalog is unchanged; changes and rolled-back identities still become visible.
import { equal, test } from '@yaks/testing'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { catalog } from './catalog.ts'
import { assert, assertThrows } from '@std/assert'
import { Unpointed } from './error.ts'
import { storage } from './mod.ts'
import { mem, shop, spy, stepping } from './testing.ts'

let vocab = loadVocab([...shop.docs, archetypeDoc])
test('a warm catalog costs no storage calls until its rows change', () => {
  let calls = 0
  let driver = spy(mem(), () => {
    calls++
  })
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  g.apply([{ entity: { eid: 'one' }, doc: { title: 'One' } }])
  let match = () => catalog(driver)({ all: ['doc'], none: [] })
  let first = match()
  calls = 0
  for (let n = 0; n < 100; n++) equal(match(), first)
  equal(calls, 0)
  g.apply([{ entity: { eid: 'one' }, doc: { title: 'Changed' } }])
  first = match()
  calls = 0
  for (let n = 0; n < 100; n++) equal(match(), first)
  equal(calls, 0)
  g.apply([{ entity: { eid: 'two' }, doc: {}, product: {} }])
  first = match()
  equal(store.read('.doc').map((b) => b.entity.eid), ['one', 'two'])
  calls = 0
  for (let n = 0; n < 100; n++) equal(match(), first)
  equal(calls, 0)
})

test('pointer-only changes reuse descriptors and report corrupt owners', () => {
  let scans = 0,
    d = spy(mem(), (s) => {
      if (
        s == 'select "entity", "tables" from "archetype"'
      ) scans++
    })
  let store = storage(d, vocab)
  store.install()
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  g.apply([{ entity: { eid: 'one' }, doc: { title: 'One' } }])
  let match = () => catalog(d)({ all: ['doc'], none: [] })
  let before = match()
  scans = 0
  g.apply([{ entity: { eid: 'two' }, doc: { title: 'Two' } }])
  equal(match(), before)
  equal(scans, 0)
  equal(store.read('.doc').map((b) => b.entity.eid), ['one', 'two'])
  d.query({
    t: 'insert',
    into: 'entity',
    cols: ['eid'],
    rows: [[{ t: 'val', v: 'unclassified' }]],
  })
  assertThrows(match, Unpointed)
  // The write reads the owner first, which reports it and classifies it as
  // the entity holding nothing it is: one new descriptor, read once.
  g.apply([{ entity: { eid: 'unclassified' }, doc: { title: 'Classified' } }])
  equal(match(), before)
  equal(scans, 1)
})

// Erasing a run its writer kept (@yaks/graph `book`), raising a component's
// table and seeding counts move no descriptor, so the next plan reads none,
// however many the store holds: a Durable Object's directory read its 1,670
// again after every run an alarm erased (T-5737). A store in memory keeps no
// table clock, as a Durable Object keeps none.
let tags = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']
let worn = loadVocab([archetypeDoc, {
  $defs: Object.fromEntries(
    ['entity', 'run', 'note', ...tags].map((c) => [c, {
      component: true,
      type: 'object',
    }]),
  ),
}])
let planned = (shapes: number) => {
  let meter = stepping(), store = storage(meter.driver, worn)
  store.install()
  let g = graph({ storage: store, vocab: worn, plugins: [archetypes()] })
  g.apply([{ entity: { eid: 'run' }, run: {} }])
  g.apply(Array.from({ length: shapes }, (_, i) => ({
    entity: { eid: `e${i}` },
    ...Object.fromEntries(tags.map((t, b) => [t, i >> b & 1 ? {} : null])),
  })))
  let plan = () => store.rows('.note&!t0')
  // The first plan reads the descriptors. One of `note` would read none: no
  // entity wears it yet (@yaks/sql `empty`).
  store.rows('.run&!t0')
  g.book([{ entity: { eid: 'run' }, $delete: true }])
  g.apply([{ entity: { eid: 'e1' }, note: {} }])
  store.rows('.count')
  let at = meter.steps()
  plan()
  return meter.steps() - at
}
test('a plan reads no descriptor after an erasure, a raised table or a count', () => {
  let few = planned(2), many = planned(250)
  assert(many < few + 40, `${few} steps beside 2 shapes, ${many} beside 250`)
})

// A start whose schema moved looks for owners no descriptor describes truly
// (./maintenance.ts `prepare`), and reads them as its first plan does: once.
test('a start looking for strays reads the descriptors its first plan reads', () => {
  let scans = 0
  let d = spy(mem(), (s) => {
    if (s == 'select "entity", "tables" from "archetype"') scans++
  })
  let opened = (words: typeof vocab) => {
    let store = storage(d, words, { deferred: true })
    store.install()
    return store
  }
  graph({ storage: opened(vocab), vocab, plugins: [archetypes()] }).apply([
    { entity: { eid: 'one' }, doc: { title: 'One' } },
    { entity: { eid: 'two' }, doc: {}, product: {} },
  ])
  let moved = loadVocab([...vocab.docs, {
    $defs: { extra: { component: true, type: 'object' } },
  }])
  scans = 0
  equal(opened(moved).read('.doc&!product').map((b) => b.entity.eid), ['one'])
  equal(scans, 1)
})
