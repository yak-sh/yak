import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { after, system } from '@yaks/fp'
import { graph } from './graph.ts'
import { token } from './guard.ts'
import { type Storage } from './storage.ts'
import { books, comp, graphTests, slow } from './testing.ts'
import type { Bundle } from './bundle.ts'

await graphTests(async ({ test, store: storageFor, adapter }) => {
  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    for (let veto of [false, true]) {
      // A graph holding a dead entity, whose independent guard rewrites every
      // doc, counting the docs each storage write carries; with `veto`, an
      // ordered guard beside it.
      let base = await storageFor(books)
      let writes: number[] = [], seen: number[] = [], journal: Bundle[] = []
      let counted: Storage = {
        ...base,
        tx: (body) =>
          base.tx((tx) =>
            body({
              ...tx,
              patch: (bs) => {
                let docs = bs.filter((b) => b.doc)
                if (docs.length) writes.push(docs.length)
                return tx.patch(bs)
              },
            })
          ),
      }
      let g = graph({
        storage: async && adapter == 'ram' ? slow(counted) : counted,
        vocab: books,
      })
      await g.apply([{ entity: { eid: 'dead' }, doc: { title: 'gone' } }])
      await g.apply([{ entity: { eid: 'dead' }, tombstone: {} }])
      writes.length = 0
      g.use({
        name: 'independent',
        beforeWrite: () =>
          Object.assign((bs: Bundle[]) => {
            seen.push(bs.length)
            return bs.map((b) => ({ ...b, doc: { title: 'rewritten' } }))
          }, { independent: true }),
        hooks: {
          journal: (bs) => {
            journal = bs
            return bs
          },
        },
      })
      if (veto) g.use({ name: 'ordered', beforeWrite: () => (bs) => bs })
      test(`beforeWrite: independent batches require unanimous guards (${async}, ${veto})`, async () => {
        let out = g.apply(['a', 'dead', 'b'].map((eid) => ({
          entity: { eid },
          doc: { title: 'input' },
        })))
        assertEquals(out instanceof Promise, async)
        let answer = await out
        assertEquals(seen, veto ? [1, 1, 1] : [3])
        assertEquals(writes, veto ? [1, 1, 1] : [3])
        assertEquals(journal.filter((b) => b.doc).map((b) => b.entity.eid), [
          'a',
          'dead',
          'b',
        ])
        for (let eid of ['a', 'dead', 'b']) {
          assertEquals(
            comp(answer.find((b) => b.entity.eid == eid), 'doc').title,
            'rewritten',
          )
        }
      })
    }

    test(`beforeWrite: one ordered mutation, FOUND guards, final answer (${async})`, async () => {
      let base = await storageFor(books)
      let storage = async && adapter == 'ram' ? slow(base) : base
      let seen: unknown[] = [], journal: unknown[] = []
      let g = graph({ storage, vocab: books })
      await g.apply([{
        entity: { eid: 'b' },
        book: { pages: 1 },
        doc: { title: 'keep' },
      }])
      g.use({
        name: 'ordered',
        beforeWrite: (all) => {
          assertEquals(all.length, 4)
          return (bs, tx) =>
            after(tx.get(['b']), (found) => {
              seen.push(comp(found[0], 'book').pages)
              return bs
            })
        },
        hooks: {
          journal: (bs) => {
            journal = bs.filter((b) => 'book' in b).map((b) => b.book)
            return bs
          },
        },
      })
      let bundles: Bundle[] = [2, 3, null, 4].map((pages) => ({
        entity: { eid: 'b' },
        book: pages == null ? null : { pages },
        $was: { book: { pages: token(1) } },
      }))
      let out = g.apply(bundles)
      assertEquals(out instanceof Promise, async)
      assertEquals(comp((await out)[0], 'book'), { pages: 4 })
      assertEquals(seen, [1, 2, 3, undefined])
      assertEquals(journal, [{ pages: 2 }, { pages: 3 }, null, { pages: 4 }])
    })

    // A publisher, its book, the book's review and a bookmark on the
    // publisher, and a guard that checks what the second operation sees.
    let base = await storageFor(books)
    let press = graph({
      storage: async && adapter == 'ram' ? slow(base) : base,
      vocab: books,
    })
    await press.apply([
      { entity: { eid: 'p' }, doc: { title: 'publisher' } },
      { entity: { eid: 'b' }, book: { publisher: 'p' } },
      { entity: { eid: 'r' }, review: { book: 'b' } },
      { entity: { eid: 'm' }, bookmark: { of: 'p' } },
    ])
    let calls = 0
    press.use({
      name: 'prefix',
      beforeWrite: () => (bs, tx) =>
        after(tx.get(['b', 'm']), (found) => {
          if (calls++ == 1) {
            assertEquals(comp(found[0], 'book').publisher, undefined)
            assertEquals(found[1].bookmark, undefined)
          }
          return bs
        }),
    })
    test(`beforeWrite: death, releases and detaches precede the next check (${async})`, async () => {
      let out = await press.apply([
        { entity: { eid: 'p' }, tombstone: {} },
        { entity: { eid: 'b' }, tombstone: {} },
        { entity: { eid: 'r' }, review: { stars: 4 } }, // already a casualty
      ])
      assertEquals(calls, 2)
      assertEquals(out.find((b) => b.entity.eid == 'r'), {
        entity: { eid: 'r' },
        tombstone: {},
      })
      assertEquals(comp(out.find((b) => b.entity.eid == 'm'), 'bookmark'), {})
    })

    test(`beforeWrite: a late refusal rolls back prefix and suppresses effects (${async})`, async () => {
      let base = await storageFor(books)
      let storage = async && adapter == 'ram' ? slow(base) : base
      let effects = 0
      let g = graph({
        storage,
        vocab: books,
        plugins: [{
          name: 'refuse',
          beforeWrite: () => (bs) => {
            if (bs[0].book) throw new Error('late')
            return bs
          },
          hooks: {
            effect: (bs) => {
              effects++
              return bs
            },
          },
        }],
      })
      let bundles = [
        { entity: { eid: 'b' }, doc: { title: 'prefix' } },
        { entity: { eid: 'b' }, book: { pages: 3 } },
      ]
      if (async) {
        await assertRejects(
          async () => {
            await g.apply(bundles)
          },
          Error,
          'late',
        )
      } else assertThrows(() => g.apply(bundles), Error, 'late')
      assertEquals(await storage.get(['b']), [])
      assertEquals(effects, 0)
    })
  }

  test('a conditional apply checks the starting rows and skips observers when false', async () => {
    let observed = 0
    let g = graph({
      storage: await storageFor(books),
      vocab: books,
      plugins: [{
        name: 'observer',
        hooks: { effect: (bs) => (observed++, bs) },
      }],
    })
    let put = (pages: number) =>
      g.apply([{ entity: { eid: 'book' }, book: { pages } }], {
        when: (tx) => after(tx.get(['book']), ([book]) => !book),
      })
    assertEquals((await put(3))[0]?.book, { pages: 3 })
    assertEquals(await put(4), [])
    assertEquals((await g.get(['book']))[0]?.book, { pages: 3 })
    assertEquals(observed, 1)
  })

  test('a host may defer effects; its clock is frozen before context leaves', async () => {
    let queued: (() => void | Promise<void>)[] = []
    let clocks = 0, observations = 0, active = true
    let g = graph({
      storage: await storageFor(books),
      vocab: books,
      clock: {
        ...system,
        now: () => {
          assert(active)
          clocks++
          return Date.parse('2026-09-10T00:00:00Z')
        },
      },
      deferEffects: (run) => queued.push(run),
      plugins: [{
        name: 'observer',
        hooks: {
          effect: (bs) => {
            observations++
            assert(!active)
            return bs
          },
        },
      }],
    })
    let bundles = [{ entity: { eid: 'a' }, book: {} }]
    let out = g.apply(bundles)
    assertEquals(out instanceof Promise, adapter == 'd1')
    assertEquals(comp((await out)[0], 'created').at, '2026-09-10T00:00:00.000Z')
    assertEquals([clocks, observations, queued.length], [1, 0, 1])
    active = false
    await queued.pop()!()
    assertEquals(observations, 1)
    await g.apply(bundles, { now: 'fixed', check: true })
    assertEquals(queued.length, 0)
  })

  test("a host runs a plugin's effect apart, after the answer, and the rest before it", async () => {
    let queued: (() => Promise<void>)[] = []
    let ran: string[] = []
    let observer = (name: string) => ({
      name,
      hooks: { effect: (bs: Bundle[]) => (ran.push(name), bs) },
    })
    let g = graph({
      storage: await storageFor(books),
      vocab: books,
      apart: (plugin) =>
        plugin == 'teller' ? (run) => void queued.push(run) : undefined,
      plugins: [observer('teller'), observer('sealer')],
    })
    let out = g.apply([{ entity: { eid: 'a' }, book: {} }])
    assertEquals(out instanceof Promise, adapter == 'd1')
    await out
    assertEquals([ran, queued.length], [['sealer'], 1])
    await queued.pop()!()
    assertEquals(ran, ['sealer', 'teller'])
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    for (let independent of [false, true]) {
      test(`beforeWrite revives old graves but retains delete races (${async}, ${independent})`, async () => {
        let base = await storageFor(books)
        let storage = async && adapter == 'ram' ? slow(base) : base
        let g = graph({ storage, vocab: books })
        await g.apply(['fresh', 'race'].map((eid) => ({
          entity: { eid },
          doc: { title: 'old' },
        })))
        await g.apply(['fresh', 'race'].map((eid) => ({
          entity: { eid },
          $delete: true,
        })))
        g.use({
          name: 'check',
          beforeWrite: () =>
            Object.assign((bs: Bundle[]) => bs, { independent }),
        })
        let out = await g.apply([
          { entity: { eid: 'fresh' }, doc: { title: 'back' } },
          {
            entity: { eid: 'race' },
            doc: { title: 'stale' },
            $was: { doc: { title: token('old') } },
          },
        ])
        assertEquals(
          comp(out.find((b) => b.entity.eid == 'fresh'), 'doc').title,
          'back',
        )
        assertEquals(out.some((b) => b.entity.eid == 'race'), false)
        let [fresh, race] = await storage.get(['fresh', 'race'])
        assertEquals(fresh.tombstone, undefined)
        assertEquals(race.tombstone, {})
      })
    }
  }

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`beforeWrite factories may decline only their own batch check (${async})`, async () => {
      let base = await storageFor(books)
      let g = graph({
        storage: async && adapter == 'ram' ? slow(base) : base,
        vocab: books,
      })
      let checked: string[] = []
      g.use({
        name: 'conditional',
        beforeWrite: (bs) =>
          bs.some((b) => b.book)
            ? (bs) => {
              checked.push('book')
              return bs
            }
            : undefined,
      })
      g.use({
        name: 'always',
        beforeWrite: () => (bs) => {
          checked.push('always')
          return bs
        },
      })
      await g.apply([{ entity: { eid: 'd1' }, doc: { title: 'read' } }])
      assertEquals(checked, ['always'])
      checked = []
      await g.apply([{ entity: { eid: 'b1' }, book: { pages: 4 } }])
      assertEquals(checked, ['book', 'always'])
    })
  }

  test('a host runs the effect phase through its observing, after the commit', async () => {
    let seen: string[] = []
    let g = graph({
      storage: await storageFor(books),
      vocab: books,
      observing: (run) => {
        seen.push('begin')
        let out = run()
        seen.push('end')
        return out
      },
      plugins: [{
        name: 'observer',
        hooks: { effect: (bs) => (seen.push('effect'), bs) },
      }],
    })
    await g.apply([{ entity: { eid: 'a' }, book: {} }])
    assertEquals(seen, ['begin', 'effect', 'end'])
  })
})
