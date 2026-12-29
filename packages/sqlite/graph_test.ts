// The whole stack: @yaks/graph's apply() over this adapter. The graph decides
// (admission, preconditions, who dies with what, provenance), this package
// stores. These hold the seam where the two meet — including the death words,
// which used to be SQL in here and are now a rule read off the vocabulary.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { isPromise } from '@yaks/fp'
import { type Bundle, graph } from '@yaks/graph'
import { storage } from './mod.ts'
import { mem, shop, spy } from './testing.ts'
import { ddl } from '@yaks/journal'
import { history, logFor, plugins } from '@yaks/journal/graph'

let sync = (out: Bundle[] | Promise<Bundle[]>): Bundle[] => {
  assert(!isPromise(out), 'apply() went async over an embedded database')
  return out
}

let journalDb = mem()
let journalOptions = { versions: true, feed: false }
let journalStore = storage(journalDb, shop, {
  history: history(journalOptions),
})
for (let s of ddl(shop)) journalDb.query(s)
journalStore.install()
let journalHost = { storage: journalStore, vocab: shop }
let j = logFor(journalHost)
let missingGraph = graph({
  storage: journalStore,
  vocab: shop,
  plugins: plugins(journalHost, journalOptions),
})
for (let again of [false, true]) {
  test(`sqlite: deleting a never-existing eid${again ? ' again' : ''} writes and returns nothing`, () => {
    let g = missingGraph
    let deletion = [{ entity: { eid: 'missing' }, $delete: true }]
    if (again) sync(g.apply(deletion))
    assertEquals(sync(g.apply(deletion)), [])
    assertEquals(g.get(['missing']), [])
    assertEquals(j.history('missing'), [])
    assertEquals(j.since(0), [])
  })
}

test('a projected read fetches only the components it returns', () => {
  let seen: string[] = []
  let driver = spy(mem(), (sql) => void seen.push(sql))
  let s = storage(driver, shop)
  s.install()
  let g = graph({ storage: s, vocab: shop })
  g.apply([{
    entity: { eid: 'p1' },
    doc: { title: 'Mug', body: 'large body' },
    product: { price: 12 },
  }])

  // A store bound afresh, which holds nothing the graph wrote.
  let cold = storage(driver, shop)
  cold.install()
  let h = graph({ storage: cold, vocab: shop })
  seen.length = 0
  assertEquals((h.read('.product') as Bundle[])[0].doc, undefined)
  assert(!seen.some((sql) => /(?:from|join) "doc"/.test(sql)))

  seen.length = 0
  assertEquals((h.read('.product&*') as Bundle[])[0].doc, {
    title: 'Mug',
    body: 'large body',
  })
  assert(seen.some((sql) => /(?:from|join) "doc"/.test(sql)))
  assertEquals(
    (g.read('.product&*') as Bundle[])[0].doc,
    (h.read('.product&*') as Bundle[])[0].doc,
  )
})
