import { and, eq } from '@yaks/query'
import { equal, throws } from '@yaks/testing'
import type { Bundle } from './bundle.ts'
import { graph } from './graph.ts'
import { reconcile } from './reconcile.ts'
import { books, comp, graphTests, slow } from './testing.ts'

let book = (eid: string, pages = 1): Bundle => ({
  entity: { eid },
  book: { pages, shelved: true },
})

let shelf = {
  scope: and(eq('book.shelved', 1)),
  retire: ({ entity }: Bundle) => ({ entity, book: { shelved: false } }),
}

let ids = (rows: Bundle[]) => rows.map((b) => b.entity.eid)

await graphTests(async ({ test, store, adapter }) => {
  for (
    let async of adapter == 'ram' || adapter == 'sqlite'
      ? [false, true]
      : [false]
  ) {
    let storage = await store()
    let g = graph({ vocab: books, storage: async ? slow(storage) : storage })
    await g.apply([book('a'), book('b'), shelf.retire(book('c'))])

    test(`replace a shelf, restore a book and edit a kept one${async ? ' (async transaction)' : ''}`, async () => {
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

  let g = graph({ vocab: books, storage: await store() })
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

  let base = await store()
  let owner = graph({ vocab: books, storage: base })
  let stale = await store()
  let writer = graph({ vocab: books, storage: { ...base, read: stale.read } })
  await owner.apply([book('fresh')])

  test('replacing a set with nothing sees even rows a lagging reader misses', async () => {
    let { removed } = await reconcile(writer, { ...shelf, wanted: [] })
    equal(ids(removed), ['fresh'])
    equal(await owner.read(shelf.scope), [])
  })
})
