import { assert, assertEquals, assertRejects } from '@std/assert'
import { after, over } from '@yaks/fp'
import {
  type Bundle,
  gather,
  graph,
  holding,
  type Storage,
  token,
  type Tx,
} from './mod.ts'
import { books, comp, graphTests } from './testing.ts'

await graphTests(({ test, store: storageFor, adapter }) => {
  // A narrowed read returns only the requested facets. Count adapter
  // crossings: a narrowed one is a pick, a whole one is whole.
  let fixture = async (async: boolean) => {
    let base = await storageFor(books)
    let calls: string[] = []
    let answer = <T>(value: T | Promise<T>): T | Promise<T> =>
      async && adapter == 'ram' ? Promise.resolve(value) : value
    let wrap = (tx: Tx): Tx => ({
      ...tx,
      get: (eids, names) => {
        calls.push(names ? 'pick' : 'whole')
        return answer(tx.get(eids, names))
      },
      patch: (bs) => {
        calls.push('patch')
        return answer(tx.patch(bs))
      },
      remove: (es) => {
        calls.push('remove')
        return answer(tx.remove(es))
      },
    })
    let storage: Storage = {
      ...base,
      tx: (body) => base.tx((tx) => body(wrap(tx))),
    }
    return { base, calls, storage }
  }

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`projected gather: noop checks do not read unrelated facets (${async})`, async () => {
      let { storage, calls } = await fixture(async)
      let g = graph({ storage, vocab: books })
      await g.apply([{
        entity: { eid: 'b' },
        doc: { title: 'Book' },
        book: { pages: 4 },
      }])
      let journals: Bundle[][] = []
      g.use({
        name: 'settle',
        beforeWrite: () => (bs, tx) =>
          after(tx.get(['b'], ['book']), (held) => {
            assertEquals(comp(held[0], 'book').pages, 4)
            assertEquals(held[0].doc, undefined)
            return bs.filter((b) => comp(b, 'book').pages != 4)
          }),
        hooks: {
          journal: (bs) => {
            journals.push(bs)
            return bs
          },
        },
      })
      calls.length = 0
      assertEquals(
        await g.apply([{
          entity: { eid: 'b' },
          book: { pages: 4, shelved: true },
        }]),
        [],
      )
      assertEquals(calls, ['pick'])
      assertEquals(journals, [[]])
    })

    test(`projected gather: whole read and precondition writes complete FOUND (${async})`, async () => {
      let { base, storage, calls } = await fixture(async)
      await base.tx((tx) =>
        tx.patch([{
          entity: { eid: 'b' },
          doc: { title: 'Before' },
          book: { pages: 4 },
        }])
      )
      await storage.tx((tx) =>
        after(
          gather(tx, books, [{ eids: ['b'], select: ['book'] }]),
          (snap) => {
            let held = holding(tx, books, snap)
            return after(held.get(['b'], ['book']), ([retained]) => {
              assertEquals(retained.doc, undefined)
              // A write to another owner still freezes the original view.
              return over([
                () =>
                  held.patch([{
                    entity: { eid: 'other' },
                    doc: { title: 'Other' },
                  }]),
                () => {
                  assertEquals(comp(retained, 'doc').title, 'Before')
                  assertEquals(calls, ['pick', 'whole', 'patch'])
                  return held.patch([{
                    entity: { eid: 'b' },
                    doc: { title: 'After' },
                  }])
                },
                () =>
                  after(held.get(['b']), ([current]) => {
                    assertEquals(comp(current, 'doc').title, 'After')
                    assertEquals(comp(retained, 'doc').title, 'Before')
                  }),
              ], (step) => step())
            })
          },
        )
      )
      calls.length = 0
      await storage.tx((tx) =>
        after(
          gather(tx, books, [{ eids: ['b'], select: ['book'] }, {
            eids: ['b'],
          }]),
          (snap) => {
            assertEquals(comp(snap.got.get('b')!, 'doc').title, 'After')
            assertEquals(calls, ['whole']) // an explicit whole want wins
          },
        )
      )
    })

    test(`projected gather: named misses and widening retain coverage (${async})`, async () => {
      let { base, storage } = await fixture(async)
      await base.tx((tx) =>
        tx.patch(['b', 'c'].map((eid) => ({
          entity: { eid },
          book: { pages: 4 },
          doc: { title: 'Before' },
        })))
      )
      await storage.tx((tx) => {
        let reads: [string[], string[] | undefined][] = []
        let watched: Tx = {
          ...tx,
          get: (es, names) => {
            reads.push([es, names])
            return tx.get(es, names)
          },
        }
        return after(gather(watched, books, []), (snap) => {
          let held = holding(watched, books, snap)
          return after(held.get(['b'], ['book', 'created']), ([before]) => {
            assertEquals(before.doc, undefined)
            return over([
              () =>
                after(
                  held.get(['absent'], ['book']),
                  (found) => assertEquals(found, []),
                ),
              () =>
                after(held.get(['absent']), (found) => assertEquals(found, [])),
              () => held.get(['c'], ['book']),
              () =>
                after(
                  held.get(['b'], ['doc', 'book', 'created']),
                  ([wider]) => {
                    assertEquals(wider === before, true)
                    assertEquals(comp(wider, 'doc').title, 'Before')
                    assertEquals(comp(wider, 'book').pages, 4)
                    assertEquals(wider.created, undefined)
                  },
                ),
              () => held.get(['b'], ['book', 'doc', 'created']),
              () => {
                assertEquals(reads, [
                  [['b'], ['book', 'created']],
                  [['absent'], ['book']],
                  [['c'], ['book']],
                  [['b'], ['doc']],
                ])
                // A write completes partial entries before rules or lifecycle
                // policy can consult them, including retained references.
                return held.patch([{
                  entity: { eid: 'other' },
                  doc: { title: 'Other' },
                }])
              },
              () => {
                assertEquals(reads.at(-1), [['b', 'c'], undefined])
                return after(
                  held.get(['c']),
                  ([c]) => assertEquals(comp(c, 'doc').title, 'Before'),
                )
              },
            ], (step) => step())
          })
        })
      })
    })

    test(`projected gather: ordered stamps, guards and late rollback (${async})`, async () => {
      let { base, storage } = await fixture(async)
      let g = graph({ storage, vocab: books })
      let initial = await g.apply([{
        entity: { eid: 'b' },
        doc: { title: 'Before' },
        book: { pages: 4 },
      }])
      let checks: number[] = []
      g.use({
        name: 'ordered',
        beforeWrite: () => (bs, tx) =>
          after(tx.get(['b'], ['book']), (held) => {
            checks.push(Number(comp(held[0], 'book').pages))
            if (comp(bs[0], 'book').pages == 9) throw Error('late refusal')
            return bs
          }),
      })
      let changed = await g.apply([{
        entity: { eid: 'b' },
        book: { pages: 5 },
      }])
      assertEquals(comp(changed[0], 'created'), {}) // no second birth stamp
      assert(comp(changed[0], 'updated').at)
      let before = await base.get(['b'])
      await assertRejects(
        async () =>
          await g.apply([
            {
              entity: { eid: 'b' },
              book: { pages: 6 },
              $was: { doc: { title: token('Before') } },
            },
            {
              entity: { eid: 'b' },
              book: { pages: 9 },
              $was: { book: { pages: token(5) } },
            },
          ]),
        Error,
        'late refusal',
      )
      assertEquals(checks, [4, 5, 6])
      assertEquals(await base.get(['b']), before)
      let held = (await base.tx((tx) => tx.get(['b'])))[0]
      assertEquals(comp(held, 'book').pages, 5)
      assertEquals(held.created, initial[0].created)
      // Without a $was whole read, the first ordered write itself must finish
      // the projection, and a later refusal must still roll back that prefix.
      await assertRejects(
        async () =>
          await g.apply([
            { entity: { eid: 'b' }, book: { pages: 6 } },
            { entity: { eid: 'b' }, book: { pages: 9 } },
          ]),
        Error,
        'late refusal',
      )
      assertEquals(checks, [4, 5, 6, 5, 6])
      assertEquals(await base.get(['b']), before)
      assertEquals(
        comp((await base.tx((tx) => tx.get(['b'])))[0], 'book').pages,
        5,
      )
      await g.apply([{ entity: { eid: 'b' }, tombstone: {} }])
      let grave = await base.get(['b'])
      // A fresh write reaches the checks even after a prior delete. Refusal
      // leaves the grave intact; an allowed write revives it.
      await assertRejects(
        async () =>
          await g.apply([{ entity: { eid: 'b' }, book: { pages: 9 } }]),
        Error,
        'late refusal',
      )
      assertEquals(await base.get(['b']), grave)
      let revived = await g.apply([{
        entity: { eid: 'b' },
        book: { pages: 6 },
      }])
      assertEquals(comp(revived[0], 'book').pages, 6)
      let fresh = (await base.get(['b']))[0]
      assertEquals(comp(fresh, 'book').pages, 6)
      assertEquals(fresh.tombstone, undefined)
    })

    test(`projected gather: completing keeps already observed facets (${async})`, async () => {
      let { base, storage } = await fixture(async)
      await base.tx((tx) =>
        tx.patch([{
          entity: { eid: 'b' },
          book: { pages: 4 },
          doc: { title: 'Before' },
        }])
      )
      await storage.tx((tx) =>
        after(
          gather(tx, books, [{
            eids: ['b'],
            select: ['book', 'created'],
          }]),
          (snap) => {
            // Model a derived projection that changes between reads. Completion
            // fills only previously unread facets, not values/absence found earlier.
            let held = holding(
              {
                ...tx,
                get: (es) =>
                  after(tx.get(es), (bs) =>
                    bs.map((b) => ({
                      ...b,
                      book: { pages: 9 },
                      created: { at: 'later' },
                    }))),
              },
              books,
              snap,
            )
            return after(held.get(['b'], ['book']), ([before]) =>
              after(held.get(['b']), ([whole]) => {
                assertEquals(whole === before, true)
                assertEquals(comp(whole, 'book').pages, 4)
                assertEquals(whole.created, undefined)
                assertEquals(comp(whole, 'doc').title, 'Before')
              }))
          },
        )
      )
    })

    test(`projected gather: a rule sees what it names of the entity, in the one read (${async})`, async () => {
      let { storage, calls } = await fixture(async)
      let g = graph({ storage, vocab: books })
      g.use({
        name: 'reread',
        rules: [{
          phase: 'rules',
          match: '+book, *doc',
          run: (row) => ({
            book: { pages: Number(comp(row, 'book').pages) + 1 },
          }),
        }],
      })
      await g.apply([{ entity: { eid: 'b' }, book: { pages: 4 } }])
      calls.length = 0
      await g.apply([{ entity: { eid: 'b' }, doc: { title: 'Again' } }])
      assertEquals(comp((await g.get(['b']))[0], 'book').pages, 5)
      assertEquals(calls[0], 'pick')
    })
  }
})
