// A shape's required component is tested on each candidate's key before the
// candidate's entity is read, in an app store's renamed tables as in plain
// ones: `.alias.name !key&.count` read five rows for each of 33,907 nameless
// aliases to count one name (bug 171a9054).
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { aliasDoc } from '@yaks/alias'
import { graph } from '@yaks/graph'
import { keyDoc, keyKeywords } from '@yaks/key'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { stepping } from '../sqlite/testing.ts'

let vocab = loadVocab([archetypeDoc, keyDoc, aliasDoc], [keyKeywords])
let meter = stepping(), store = storage(meter.driver, vocab)
let g = graph({ storage: store, vocab, plugins: [archetypes()] })
await g.install()
let N = 2000
await g.apply([
  ...Array.from({ length: N }, (_, i) => ({
    entity: { eid: `nameless${i}` },
    alias: {},
  })),
  { entity: { eid: 'named' }, alias: { name: 'named' } },
  { entity: { eid: 'keyed' }, alias: { name: 'keyed' }, key: { value: 'k' } },
])
let q = '.alias.name !key&.count'
store.rows(q)

test('a count of a required property reads its row before the entity', () => {
  let start = meter.steps()
  equal(store.rows(q), [{ value: '', n: 1 }])
  let steps = meter.steps() - start
  // Read after its entity, each nameless alias cost 18 steps; before, 8.
  ok(steps < 10 * N, `${steps} VM steps`)
})

// A page of named aliases seeks the index of the aliases that hold a name,
// where it read every nameless one: 101,722 rows for none in
// jeff/youtube-archive (bug a98943c7).
test('a page of a present property reads only the rows holding it', () => {
  for (
    let [page, n] of [['.alias.name .limit=20', 2], [
      '.alias.name !key .limit=20',
      1,
    ]] as const
  ) {
    let start = meter.steps()
    equal(store.rows(page).length, n)
    let steps = meter.steps() - start
    ok(steps < N, `${page}: ${steps} VM steps`)
  }
})

// Where every alias also has a key, `!key` folds to false. The count still
// answers its one row, and it never forces the index of named aliases on a
// filter SQLite can't use it for: `no query solution` on
// jeff/youtube-archive.
test('a count whose filter folds to false answers zero', async () => {
  let meter = stepping(), store = storage(meter.driver, vocab)
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  await g.install()
  await g.apply(Array.from({ length: 3 }, (_, i) => ({
    entity: { eid: `k${i}` },
    alias: {},
    key: { value: `v${i}` },
  })))
  equal(store.rows('.alias.name !key&.count'), [{ value: '', n: 0 }])
  equal(store.rows('.alias.name !key .limit=3'), [])
})

// A store whose vocabulary has no entity number keeps no (archetype, num)
// index, so the census never asks whether an alias holder is numbered: the
// probe read every alias on the first read after each write, 169,571 VM steps
// in jeff/youtube-archive.
test('the first page after a write reads no alias holder for its number', async () => {
  let meter = stepping()
  let store = storage(meter.driver, vocab, { counts: 'eager' })
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  await g.install()
  await g.apply(Array.from({ length: N }, (_, i) => ({
    entity: { eid: `nameless${i}` },
    alias: {},
  })))
  store.rows('.alias.name !key .limit=3')
  await g.apply([{ entity: { eid: 'later' }, alias: {} }])
  let start = meter.steps()
  equal(store.rows('.alias.name !key .limit=3'), [])
  let steps = meter.steps() - start
  ok(steps < N, `${steps} VM steps`)
})
