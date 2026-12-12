// The gather, counted: what a batch asks the storage, and how often.
//
// The unit that matters is not "is the answer right" — the parity script
// already holds every adapter to that — it is how many calls the answer took.
// So every case here runs over a storage that tallies its own doors, and
// asserts the tally.

import { assert, assertEquals, assertRejects } from '@std/assert'
import { after } from '@yaks/fp'
import type { Bundle, Graph, Plugin, Storage, Tx } from './mod.ts'
import { about, gather, graph, holding } from './mod.ts'
import { books, graphTests } from './testing.ts'
import { detached } from './storage.ts'

await graphTests(({ test, store: storageFor, adapter }) => {
  // The same storage, with every read door counted. A transaction's calls count
  // too — they are what `apply()` makes.
  let tally = (base: Storage, fallback = false) => {
    let n = { get: 0, read: 0 }
    let watch = (tx: Tx): Tx => ({
      ...tx,
      ...(fallback ? { doom: undefined, whole: undefined } : {}),
      get: (eids, names) => {
        n.get++
        return tx.get(eids, names)
      },
      read: (q, o, names) => {
        n.read++
        return tx.read(q, o, names)
      },
    })
    return {
      n,
      storage: {
        ...base,
        read: (q, o, names) => {
          n.read++
          return base.read(q, o, names)
        },
        tx: <R>(body: (tx: Tx) => R) => base.tx((tx) => body(watch(tx))),
      } as Storage,
    }
  }

  // A book, its publisher, a review of it and a bookmark of it — one of every
  // death word the fixture declares.
  let shelf: Bundle[] = [
    { entity: { eid: 'pub' }, doc: { title: 'Chilton' } },
    { entity: { eid: 'b1' }, book: { pages: 412, publisher: 'pub' } },
    { entity: { eid: 'r1' }, review: { stars: 5, book: 'b1' } },
    { entity: { eid: 'm1' }, bookmark: { of: 'b1' } },
  ]

  test('a batch reads the storage once, whatever the hooks ask', async () => {
    let { n, storage } = tally(await storageFor(books))
    // A hook that reads every entity in the batch, twice, the way a guard and a
    // journal both would.
    let nosy: Plugin = {
      name: 'nosy',
      wants: (bundles) => [{ eids: bundles.map((b) => b.entity.eid) }],
      hooks: {
        precondition: (bundles, tx) => {
          let ids = bundles.map((b) => b.entity.eid)
          return after(tx.get(ids), () => after(tx.get(ids), () => bundles))
        },
      },
    }
    let g = graph({ storage, vocab: books, plugins: [nosy] })
    await g.apply(shelf)
    n.get = 0
    n.read = 0
    await g.apply([{ entity: { eid: 'b1' }, book: { pages: 500 } }])
    assertEquals(n, { get: 1, read: 0 })
  })

  test('what a wants forgot is read from the storage, and kept', async () => {
    let { n, storage } = tally(await storageFor(books))
    let g = graph({ storage, vocab: books })
    await g.apply(shelf)
    let seen: Bundle[] = []
    let forgetful: Plugin = {
      name: 'forgetful',
      // Says nothing about `pub`, and then reads it — twice.
      hooks: {
        precondition: (bundles, tx) =>
          after(tx.get(['pub']), (held) => {
            seen = held
            return after(tx.get(['pub']), () => bundles)
          }),
      },
    }
    let h = graph({ storage, vocab: books, plugins: [forgetful] })
    let calls = async (x: Graph, pages: number) => {
      n.get = 0
      await x.apply([{ entity: { eid: 'b1' }, book: { pages } }])
      return n.get
    }
    // One extra call for the miss, and only one: the answer is kept.
    assertEquals(await calls(h, 500), (await calls(g, 501)) + 1)
    assertEquals((seen[0].doc as { title: string }).title, 'Chilton')
  })

  test('about answers backwards, narrowed to the components asked', async () => {
    let { n, storage } = tally(await storageFor(books), true)
    let g = graph({ storage, vocab: books })
    await g.apply(shelf)
    let found: Record<string, string[]> = {}
    let backwards: Plugin = {
      name: 'backwards',
      wants: () => [{ about: ['b1'], comps: ['review', 'bookmark'] }],
      hooks: {
        precondition: (bundles, tx) =>
          after(about(tx, books, ['b1']), (all) => {
            found.wide = all.map((b) => b.entity.eid).sort()
            return after(about(tx, books, ['b1'], ['review']), (some) => {
              found.narrow = some.map((b) => b.entity.eid)
              return bundles
            })
          }),
      },
    }
    let h = graph({ storage, vocab: books, plugins: [backwards] })
    n.read = 0
    await h.apply([{ entity: { eid: 'b1' }, book: { pages: 500 } }])
    assertEquals(found.narrow, ['r1'])
    // The wide ask reaches properties nobody gathered (`book.publisher`,
    // `created.by`) and pays one read for them — the answer is right either way.
    assertEquals(found.wide, ['m1', 'r1'])
    assertEquals(n.read, 2)
  })

  test('a hook reads what the hook before it wrote', async () => {
    let { storage } = tally(await storageFor(books))
    let g = graph({ storage, vocab: books })
    await g.apply(shelf)
    let read: string | null = null
    let writer: Plugin = {
      name: 'writer',
      wants: () => [{ eids: ['b1'] }, { about: ['b1'], comps: ['review'] }],
      hooks: {
        precondition: (bundles, tx) =>
          after(
            tx.patch([
              { entity: { eid: 'b1' }, doc: { title: 'Emma' } },
              { entity: { eid: 'r2' }, review: { stars: 1, book: 'b1' } },
            ]),
            () => bundles,
          ),
      },
    }
    let reader: Plugin = {
      name: 'reader',
      hooks: {
        precondition: (bundles, tx) =>
          after(tx.get(['b1']), ([b]) => {
            read = (b.doc as { title: string }).title
            return after(about(tx, books, ['b1'], ['review']), (backs) => {
              assertEquals(backs.map((x) => x.entity.eid).sort(), ['r1', 'r2'])
              return bundles
            })
          }),
      },
    }
    let h = graph({ storage, vocab: books, plugins: [writer, reader] })
    await h.apply([{ entity: { eid: 'b1' }, book: { pages: 500 } }])
    assertEquals(read, 'Emma')
  })

  test('the portable cascade fallback reads backwards once per rung', async () => {
    let { n, storage } = tally(await storageFor(books), true)
    let g = graph({ storage, vocab: books })
    await g.apply(shelf)
    n.read = 0
    n.get = 0
    let out = await g.apply([{
      entity: { eid: 'b1' },
      $delete: true,
    }]) as Bundle[]
    // The book dies, its review with it, the bookmark's row is released and the
    // publisher is untouched.
    assert(out.some((b) => b.entity.eid == 'r1' && b.tombstone != null))
    assert(out.some((b) => b.entity.eid == 'm1' && b.tombstone != null))
    // One read for the batch's own casualties, one for the frontier the walk
    // turned up, and one for the empty owner of the released bookmark.
    // The vocabulary declares four reference properties; the old walk
    // paid a read per property per casualty per death word.
    assertEquals(n.read, 3)
  })

  test('a named-only gather never enumerates reverse reference properties', async () => {
    let scans = 0
    let vocab = {
      ...books,
      refProps: () => {
        scans++
        return books.refProps()
      },
    }
    let storage = await storageFor(vocab)
    let g = graph({ storage, vocab })
    await g.apply([{ entity: { eid: 'book' }, book: { pages: 10 } }])
    await g.apply([{ entity: { eid: 'book' }, book: { pages: 11 } }])
    assertEquals(scans, 0)
    // A real backwards ask still enumerates references and reads its neighbors.
    await storage.tx((tx) => about(tx, vocab, ['book']))
    assertEquals(scans, 1)
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`failed read hints fall back, required reads still fail (${async})`, async () => {
      let calls: string[][] = []
      let base = await storageFor(books)
      await base.tx((tx) =>
        tx.patch([{ entity: { eid: 'b1' }, book: { pages: 4 } }])
      )
      let read = detached(base)
      let get = (eids: string[]) => {
        calls.push(eids)
        if (eids.includes('stale')) throw new Error('stale descriptor')
        return read.get(eids)
      }
      let tx: Tx = {
        ...read,
        get: async ? async (eids) => await get(eids) : get,
      }
      let snap = await gather(tx, books, [
        { eids: ['b1'] },
        { eids: ['stale'], hint: true },
      ])
      assertEquals(calls, [['b1', 'stale'], ['b1']])
      let held = holding(tx, books, snap)
      await assertRejects(
        async () => await held.get(['stale']),
        Error,
        'stale descriptor',
      )
      await assertRejects(
        async () => await gather(tx, books, [{ eids: ['stale'] }]),
        Error,
        'stale descriptor',
      )
      assertEquals((await held.get(['b1']))[0].book, { pages: 4 })
    })
  }
})
