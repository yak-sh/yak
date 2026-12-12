import { and, eq } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test, throws } from '@yaks/testing'
import type { Bundle } from './bundle.ts'
import { graph } from './graph.ts'
import { reconcile } from './reconcile.ts'
import { books, comp, slow } from './testing.ts'

let book = (eid: string, pages = 1): Bundle => ({
  entity: { eid },
  book: { pages, shelved: true },
})

let shelf = {
  scope: and(eq('book.shelved', 1)),
  retire: ({ entity }: Bundle) => ({ entity, book: { shelved: false } }),
}

let ids = (rows: Bundle[]) => rows.map((b) => b.entity.eid)

for (let async of [false, true]) {
  let storage = ram(books)
  let g = graph({ vocab: books, storage: async ? slow(storage) : storage })
  await g.apply([book('a'), book('b'), shelf.retire(book('c'))])

  test(`replace a shelf, restore a book and edit a kept one (async ${async})`, async () => {
    let { added, removed } = await reconcile(g, {
      ...shelf,
      wanted: [book('d'), book('b', 2), book('c')],
      also: [{ entity: { eid: 'c' }, doc: { title: 'Emma' } }],
    })
    equal(ids(added), ['d', 'c'])
    equal(ids(removed), ['a'])
    equal(comp(removed[0], 'book').shelved, true)
    let [a, b, c] = await g.get(['a', 'b', 'c'])
    equal(comp(a, 'book').shelved, false)
    equal(comp(b, 'book').pages, 2)
    equal(comp(c, 'book').shelved, true)
    equal(comp(c, 'doc').title, 'Emma')
  })
}

let g = graph({ vocab: books, storage: ram(books) })
await g.apply([book('a'), shelf.retire(book('b'))])

test('a reserved identity outside the scope can refuse the whole change', async () => {
  await throws(() =>
    reconcile(g, {
      ...shelf,
      wanted: [book('new'), book('b')],
      check: (_, prior) => {
        if (!comp(prior, 'book').shelved) throw Error('reserved')
      },
    }), 'reserved')
  equal(ids(await g.read(shelf.scope)), ['a'])
})

test('retirement patches pass admission before anything is written', async () => {
  await throws(() =>
    reconcile(g, {
      ...shelf,
      wanted: [book('new')],
      retire: ({ entity }) => ({ entity, book: { chapter: 1 } }),
    }), 'chapter')
  equal(ids(await g.read(shelf.scope)), ['a'])
})

let store = ram(books)
let owner = graph({ vocab: books, storage: store })
let stale = ram(books)
let writer = graph({ vocab: books, storage: { ...store, read: stale.read } })
await owner.apply([book('fresh')])

test('replacing a set with nothing sees even rows a lagging reader misses', async () => {
  let { removed } = await reconcile(writer, { ...shelf, wanted: [] })
  equal(ids(removed), ['fresh'])
  equal(await owner.read(shelf.scope), [])
})
