// A presence at the far end of a reference, worn by few, is read from those
// few: `.entry .created.by.person` seeks the people's `created` rows by
// `created.by`, however many entries others made. The box's 2.1 million
// transcript entries were each tested for who created them to find a
// person's 7,198, 11 s on a cold page cache.
import { equal, ok, test } from '@yaks/testing'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let vocab = loadVocab([provenanceDoc, {
  $defs: {
    person: { component: true, type: 'object' },
    entry: { component: true, type: 'object' },
  },
}])

// `n` entries a run wrote beside the two a person wrote, and what reading the
// person's costs.
let graph = (n: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  s.tx((tx) =>
    tx.patch([
      { entity: { eid: 'ada' }, person: {} },
      { entity: { eid: 'run' } },
      ...['said-1', 'said-2'].map((eid) => ({
        entity: { eid },
        entry: {},
        created: { by: 'ada' },
      })),
      ...Array.from({ length: n }, (_, i) => ({
        entity: { eid: `heard-${i}` },
        entry: {},
        created: { by: 'run' },
      })),
    ])
  )
  let q = '.entry .created.by.person .fields=entity.eid'
  s.rows(q)
  let before = steps()
  let eids = s.rows(q).map((r) => String(r.eid)).sort()
  return { eids, steps: steps() - before }
}

test("a person's entries cost theirs, not everyone's", () => {
  let small = graph(200), large = graph(4000)
  equal(small.eids, ['said-1', 'said-2'])
  equal(large.eids, small.eids)
  ok(large.steps < small.steps * 2, `${small.steps} -> ${large.steps} steps`)
})

// A named entry looks its path up by key: the far end, read whole, is every
// person, as an app's `.app.space.space` read the directory's 1,330 spaces to
// test the one app an effect was about to draw.
let named = (n: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  s.tx((tx) =>
    tx.patch([
      ...Array.from({ length: n }, (_, i) => ({
        entity: { eid: `person-${i}` },
        person: {},
      })),
      { entity: { eid: 'said' }, entry: {}, created: { by: 'person-0' } },
    ])
  )
  let q = '.entity.eid=said .created.by.person .fields=entity.eid'
  s.rows(q)
  let before = steps()
  let eids = s.rows(q).map((r) => String(r.eid))
  return { eids, steps: steps() - before }
}

test('a named entry tests its path by key, not by every person', () => {
  let small = named(20), large = named(1000)
  equal(large.eids, ['said'])
  ok(large.steps < small.steps * 2, `${small.steps} -> ${large.steps} steps`)
})
