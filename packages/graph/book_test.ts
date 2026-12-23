// `book`: bookkeeping written through storage alone, under its `$was`.

import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import { graph } from './graph.ts'
import type { Bundle } from './bundle.ts'
import { Refused, Stale } from './errors.ts'
import { token } from './sha256.ts'
import { books, graphTests, slow } from './testing.ts'

await graphTests(({ test, store: storageFor, adapter }) => {
  let row = '00000000-0000-4000-8000-000000000001'

  // A graph holding one book of 7 pages, and what its hooks heard.
  let shelf = async (async = false) => {
    let heard: string[] = []
    let base = await storageFor(books)
    let g = graph({
      storage: async && adapter == 'ram' ? slow(base) : base,
      vocab: books,
      plugins: [{
        name: 'ear',
        hooks: Object.fromEntries(
          ['validate', 'mutate', 'cascade', 'journal', 'commit', 'effect'].map(
            (p) => [p, (b: Bundle[]) => (heard.push(p), b)],
          ),
        ),
      }],
    })
    return {
      g,
      base,
      heard,
      ready: async () => {
        await g.apply([{ entity: { eid: row }, book: { pages: 7 } }])
        heard.length = 0
      },
    }
  }
  let pages = (n: number) => ({ book: { pages: token(n) } })

  let gone = (was: Bundle['$was']) => ({
    entity: { eid: row },
    $was: was,
    $delete: true,
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    let kind = async ? 'async' : 'sync'

    test(`a book erases what its $was still names, and no hook hears it (${kind})`, async () => {
      let { g, base, heard, ready } = await shelf(async)
      await ready()
      assertEquals(await g.book([gone(pages(7))]), [row])
      assertEquals(await g.get([row]), [])
      assertEquals(await base.trash!(), [])
      assertEquals(heard, [])
      assertEquals(await g.book([gone(pages(7))]), [])
    })

    test(`a book patches what its $was still names, unstamped and unheard (${kind})`, async () => {
      let { g, heard, ready } = await shelf(async)
      await ready()
      let [was] = await g.get([row])
      let write = { entity: { eid: row }, $was: pages(7), book: { pages: 8 } }
      assertEquals(await g.book([write]), [row])
      let [now] = await g.get([row])
      assertEquals([now.book, now.updated], [{ pages: 8 }, was.updated])
      assertEquals(heard, [])
    })

    test(`a value a book clears keeps no copy in the trash (${kind})`, async () => {
      let base = await storageFor(books)
      let g = graph({
        storage: async && adapter == 'ram' ? slow(base) : base,
        vocab: books,
      })
      await g.apply([{ entity: { eid: row }, book: { pages: 7 } }])
      let clear = {
        entity: { eid: row },
        $was: pages(7),
        book: { pages: null },
      }
      assertEquals(await g.book([clear]), [row])
      assertEquals((await g.get([row]))[0].book, {})
      assertEquals(await base.trash!(), [])
    })

    test(`a book whose $was moved writes nothing (${kind})`, async () => {
      let { g, ready } = await shelf(async)
      await ready()
      let other = 'other'
      await g.apply([{ entity: { eid: other }, book: { pages: 5 } }])
      let stale = async () =>
        await g.book([
          { entity: { eid: other }, $was: pages(5), $delete: true },
          gone(pages(8)),
        ])
      await assertRejects(stale, Stale)
      let kept = await g.get([row, other])
      assertEquals(kept.map((bundle) => bundle.book), [{ pages: 7 }, {
        pages: 5,
      }])
    })
  }

  test('a book creates a row whose $was says its eid is unused, once', async () => {
    let { g, heard } = await shelf(false)
    let made = {
      entity: { eid: row },
      $was: { entity: { eid: token(null) } },
      book: { pages: 1 },
    }
    assertEquals(await g.book([made]), [row])
    assertEquals((await g.get([row]))[0].book, { pages: 1 })
    assertEquals(heard, [])
    await assertRejects(
      async () => await g.book([{ ...made, book: { pages: 2 } }]),
      Stale,
    )
    assertEquals((await g.get([row]))[0].book, { pages: 1 })
  })

  test('a book creates nothing its $was does not call unused', async () => {
    let { g } = await shelf(false)
    let made = {
      entity: { eid: row },
      $was: { book: { pages: token(null) } },
      book: { pages: 1 },
    }
    assertEquals(await g.book([made]), [])
    assertEquals(await g.get([row]), [])
  })

  test('a book writes declared components only', async () => {
    let { g } = await shelf(false)
    assertThrows(
      () => g.book([{ entity: { eid: row }, shelf: { at: 1 } }]),
      Refused,
    )
  })
})
