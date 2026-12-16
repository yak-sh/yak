// A page in a property's order whose filter admits rows without its component
// (`.videoqueue.status!=done .order=videoqueue.rank .limit=20`) reads about a
// page of the rows lacking it, never sorts every row in the store to learn
// they all tie (bug a8d82d0a: 208,546 rows of an app's store for 20).
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let made = (indexed: boolean, others: number) => {
  let vocab = loadVocab([archetypeDoc, {
    $defs: {
      queue: {
        component: true,
        properties: {
          status: { type: 'string' },
          rank: { type: 'number', ...indexed ? { index: true } : {} },
        },
      },
      doc: { component: true, properties: { title: { type: 'string' } } },
      person: { component: true },
      other: { component: true },
    },
  }])
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  store.raise()
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  g.apply(Array.from({ length: others }, (_, i) => ({
    entity: { eid: `o-${String(i).padStart(5, '0')}` },
    other: {},
    ...i % 2 ? { doc: { title: 'x' } } : {},
  })))
  g.apply(Array.from({ length: 300 }, (_, i) => ({
    entity: { eid: `q-${String(i).padStart(4, '0')}` },
    queue: { status: i % 3 ? 'queued' : 'done', ...i % 7 ? { rank: i } : {} },
    doc: { title: `t${i}` },
  })))
  g.apply([{ entity: { eid: 'p-0' }, person: {} }])
  driver.query({ t: 'analyze' })
  return { driver, vocab, steps }
}

for (let indexed of [false, true]) {
  for (let others of [20_000, 5]) {
    let { driver, vocab, steps } = made(indexed, others)
    for (let dir of ['', '-']) {
      for (let screen of ['', ' !person']) {
        let q = `.queue.status!=done${screen} .order=${dir}queue.rank`
        test(`${indexed ? 'indexed' : 'plain'} ${q} .limit=20 over ${others}`, () => {
          let cold = storage({ ...driver }, vocab, { schemaReady: () => true })
          let all = cold.rows(q).map((r) => r.eid)
          let start = steps()
          let page = cold.rows(`${q} .limit=20`).map((r) => r.eid)
          let cost = steps() - start
          equal(page, all.slice(0, 20))
          ok(cost < 30_000, `${cost} VM steps for a page of 20`)
        })
      }
    }
  }
}
