// Apply the same writes, hooks, and checks against every graph storage adapter.

import { clock, throws } from '@yaks/testing'
import { record } from '@yaks/trace'
import { assert, assertEquals } from '@std/assert'
import { stub } from '@std/testing/mock'
import { after, isPromise } from '@yaks/fp'
import { Checked, graph } from './graph.ts'
import { bereft } from './cascade.ts'
import type { Bundle } from './bundle.ts'
import type { Plugin } from './plugin.ts'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { Refused } from './admit.ts'
import { books, comp, graphTests, isDead, slow } from './testing.ts'
import { loadVocab } from '@yaks/vocab'
import { match } from './join.ts'

await graphTests(async ({ test, store, adapter }) => {
  let ada = '00000000-0000-4000-8000-000000000001'
  let me = '00000000-0000-4000-8000-000000000002'
  let you = '00000000-0000-4000-8000-000000000003'
  let shop = '00000000-0000-4000-8000-000000000004'
  let till = '00000000-0000-4000-8000-000000000005'
  let post = '00000000-0000-4000-8000-000000000006'
  let author = '00000000-0000-4000-8000-000000000007'
  let writer = '00000000-0000-4000-8000-000000000008'

  let g = async (plugins: Plugin[] = []) =>
    graph({
      storage: await store(books, { number: { book: 'B', doc: 'D' } }),
      vocab: books,
      plugins,
    })

  let refuses = async (
    fn: () => unknown,
    type?: abstract new (...args: never[]) => Error,
    message?: string,
  ) => {
    let error = await throws(fn, message)
    assert(error instanceof Error)
    if (type) assert(error instanceof type)
    return error
  }

  let answer = (out: Bundle[] | Promise<Bundle[]>) => {
    assertEquals(isPromise(out), adapter == 'd1')
    return out
  }

  let asynchronous = (storage: Awaited<ReturnType<typeof store>>) =>
    adapter == 'ram' || adapter == 'sqlite' ? slow(storage) : storage

  let at = (out: Bundle[], eid: string, name: string) =>
    comp(out.find((b) => b.entity.eid == eid && b[name] !== undefined), name)

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    for (let again of [false, true]) {
      test(`deleting a never-existing eid${again ? ' again' : ''} writes and returns nothing (${async ? 'async' : 'sync'})`, async () => {
        let journaled: Bundle[] = []
        let storage = await store(books)
        let one = graph({
          vocab: books,
          storage: async && adapter == 'ram' ? slow(storage) : storage,
          plugins: [{
            name: 'journal',
            hooks: {
              journal: (bs) => (journaled.push(...bs), bs),
            },
          }],
        })
        let deletion = [{ entity: { eid: 'missing' }, $delete: true }]
        if (again) await one.apply(deletion)
        assertEquals(await one.apply(deletion), [])
        assertEquals(await one.get(['missing']), [])
        assertEquals(journaled, [])
      })
    }
    for (let ordered of [false, true]) {
      test(`missing deletes preserve writes in the same batch (${async ? 'async' : 'sync'}, ${ordered ? 'ordered' : 'bulk'})`, async () => {
        let storage = await store(books)
        let one = graph({
          vocab: books,
          storage: async && adapter == 'ram' ? slow(storage) : storage,
          plugins: ordered
            ? [{ name: 'ordered', beforeWrite: () => (bs) => bs }]
            : [],
        })
        let out = await one.apply([
          { entity: { eid: 'first' }, book: { pages: 1 } },
          { entity: { eid: 'first' }, $delete: true },
          { entity: { eid: 'later' }, $delete: true },
          { entity: { eid: 'later' }, book: { pages: 2 } },
          { entity: { eid: 'missing' }, $delete: true },
          { entity: { eid: 'other' }, book: { pages: 3 } },
        ])
        assertEquals(out.map((b) => b.entity.eid), ['first', 'later', 'other'])
        assertEquals((await one.get(['first']))[0].tombstone, {})
        assertEquals((await one.get(['later']))[0].book, { pages: 2 })
        assertEquals((await one.get(['other']))[0].book, { pages: 3 })
        assertEquals(await one.get(['missing']), [])
      })
    }
  }

  test('outside reads whole committed state and evaluates bindings after each write', async () => {
    let storage = await store(books)
    let one = graph({ storage, vocab: books })
    let tx = one.outside
    await one.apply([{
      entity: { eid: 'b1' },
      book: { pages: 7 },
      doc: { title: 'Seven' },
    }])
    let [found] = await tx.read('.book.pages=7')
    assertEquals(found.doc, { title: 'Seven' })
    assertEquals(at(await tx.get(['b1'], ['book']), 'b1', 'book').pages, 7)
    await one.apply([{ entity: { eid: 'b1' }, book: { pages: 8 } }], {
      check: true,
    })
    assertEquals(at(await tx.get(['b1']), 'b1', 'book').pages, 7)
    await one.apply([{ entity: { eid: 'b1' }, book: { pages: 9 } }])
    assertEquals(at(await tx.get(['b1']), 'b1', 'book').pages, 9)
    let bindings = () =>
      tx.bindings!([match('.book.pages=$pages')], [], ['book'])
    if (!await storage.tx((tx) => !!tx.bindings)) {
      await throws(bindings, 'evaluates no bindings')
      return
    }
    let [rows] = await bindings()
    assertEquals(rows.map((r) => r.vars), [{ pages: 9 }])
  })

  test('a traced dry run reports phases and leaves the graph unchanged', async () => {
    let one = await g()
    let capture = record(one, () =>
      one.apply([
        { entity: { eid: 'b1' }, book: { pages: 7 } },
      ], { check: true }))
    assertEquals(isPromise(capture), adapter == 'd1')
    let captured = await capture
    let out = captured.result
    let phases = captured.spans.filter((span) => span.kind == 'phase')
    assert(phases.every((span) => span.duration! >= 0))
    let names = phases.map((span) => span.name)
    assertEquals(at(out, 'b1', 'book').pages, 7)
    assertEquals(await one.get(['b1']), [])
    assert(names.includes('gather'))
    assert(names.includes('mutate'))
    assert(names.includes('transaction'))
    assert(names.includes('compose'))
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`failed effect snapshots log at error level (${async ? 'async' : 'sync'})`, async () => {
      let storage = await store(books)
      let committed = false
      let error = new Error('too many terms in compound SELECT')
      let observed: string[] = []
      let one = graph({
        vocab: books,
        // Every read after the commit fails, whichever door it takes.
        storage: {
          ...storage,
          get: (eids) => {
            if (committed) {
              if (async) return Promise.reject(error)
              throw error
            }
            return storage.get(eids)
          },
          tx: (body) => {
            if (committed) {
              if (async) return Promise.reject(error)
              throw error
            }
            return storage.tx(body)
          },
        },
        plugins: [{
          name: 'shelf',
          rules: [{
            phase: 'effect',
            match: '*book',
            run: () => {
              observed.push('rule')
            },
          }],
          hooks: {
            commit: (b) => (committed = true, b),
            effect: (b) => (observed.push('hook'), b),
          },
        }],
      })
      using logged = stub(console, 'error')
      let out = await one.apply([{
        entity: { eid: 'b1' },
        book: { pages: 412 },
      }])
      assertEquals(logged.calls.map((c) => c.args), [
        ['graph failed at effect —', error],
      ])
      assertEquals(observed, ['hook'])
      assertEquals(at(out, 'b1', 'book').pages, 412)
      let stored = await storage.tx((tx) => tx.get(['b1']))
      assertEquals(at(stored, 'b1', 'book').pages, 412)
    })
  }

  test('failed effect hooks log their plugin and do not undo committed writes', async () => {
    let error = new Error('observer failed')
    let one = await g([{
      name: 'shelf',
      hooks: { effect: () => Promise.reject(error) },
    }])
    using logged = stub(console, 'error')
    let out = await one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }])
    assertEquals(at(out, 'b1', 'book').pages, 412)
    assertEquals(logged.calls.map((c) => c.args), [
      ['shelf failed at effect —', error],
    ])
  })

  test('a batch lands, and the return carries the births', async () => {
    let one = await g()
    let out = await answer(one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune' }, book: { pages: 412 } },
    ]))
    let [born] = out
    assertEquals(born.entity.eid, 'b1')
    if (adapter == 'd1') assertEquals(born.entity.num, null)
    else assertEquals(typeof born.entity.num, 'number')
    let [stored] = await one.get(['b1'])
    assertEquals(comp(stored, 'doc').title, 'Dune')
    assertEquals(comp(stored, 'book').pages, 412)
  })

  test('a write naming a component the graph does not declare lands nothing', async () => {
    let one = await g()
    await refuses(
      () =>
        one.apply([
          { entity: { eid: 'b1' }, doc: { title: 'Dune' }, audiobook: {} },
        ]),
      Refused,
      'unknown component: audiobook',
    )
    assertEquals(await one.get(['b1']), [])
  })

  test('a bundle that names no entity is refused by its place, and lands nothing', async () => {
    let one = await g()
    for (let bad of [{ doc: { title: 'Dune' } }, { entity: {} }, null]) {
      await refuses(
        () =>
          one.apply([
            { entity: { eid: 'b1' }, doc: { title: 'Dune' } },
            bad as unknown as Bundle,
          ]),
        Refused,
        'bundle 2 of 2 has no entity',
      )
    }
    assertEquals(await one.get(['b1']), [])
  })

  test('a replica lands what it declares and leaves the rest out', async () => {
    let one = await g()
    await answer(one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune' }, audiobook: {} },
      { entity: { eid: 'b2' }, audiobook: {} },
      // A property a newer server added to a component this one knows.
      { entity: { eid: 'b3' }, doc: { title: 'Emma', narrator: 'Ada' } },
      { entity: { eid: 'b4' }, doc: { narrator: 'Ada' } },
    ], { trusted: true, replica: true }))
    let [b1] = await one.get(['b1'])
    assertEquals(comp(b1, 'doc').title, 'Dune')
    assertEquals(b1.audiobook, undefined)
    let [b3] = await one.get(['b3'])
    assertEquals(comp(b3, 'doc').title, 'Emma')
    assertEquals('narrator' in comp(b3, 'doc'), false)
    assertEquals(await one.get(['b2', 'b4']), [])
  })

  let historical = structuredClone(books.docs)
  let status = historical[0].$defs!.book.properties!.status
  status.enum = [...status.enum!, 'shipped']
  let historicalBooks = loadVocab(historical)

  for (
    let [name, patch] of Object.entries({
      'unresolved word ref': { book: { publisher: 'forgotten-publisher' } },
      'retired enum value': { book: { status: 'shipped' } },
    })
  ) {
    test(`accepted replica data skips write admission: ${name}`, async () => {
      let row = { entity: { eid: 'b1' }, ...patch }
      for (let opts of [{}, { trusted: true }, { replica: true }]) {
        let one = graph({ storage: await store(books), vocab: books })
        await refuses(() => one.apply([row], opts), Refused)
        assertEquals(await one.get(['b1']), [])
      }
      let physical = name == 'retired enum value' ? historicalBooks : books
      let one = graph({ storage: await store(physical), vocab: books })
      await answer(one.apply([row], { trusted: true, replica: true }))
      assertEquals(comp((await one.get(['b1']))[0], 'book'), patch.book)
    })
  }

  test('a replica write follows the backing layout’s enum constraint', async () => {
    let one = graph({ storage: await store(books), vocab: books })
    let row = { entity: { eid: 'b1' }, book: { status: 'shipped' } }
    let send = () => one.apply([row], { trusted: true, replica: true })
    if (adapter == 'ram') {
      await send()
      assertEquals(comp((await one.get(['b1']))[0], 'book'), row.book)
      return
    }
    await throws(send, 'CHECK constraint failed')
    assertEquals(await one.get(['b1']), [])
  })

  test('a replica does not rerun a plugin’s write admission', async () => {
    let one = await g([{
      name: 'write-policy',
      hooks: {
        admit: () => {
          throw new Refused('write closed')
        },
      },
    }])
    let row = { entity: { eid: 'b1' }, doc: { title: 'Dune' } }
    await refuses(() => one.apply([row]), Refused, 'write closed')
    await answer(one.apply([row], { trusted: true, replica: true }))
    assertEquals(comp((await one.get(['b1']))[0], 'doc'), row.doc)
  })

  test('the answer is one bundle per entity, and no pipeline key', async () => {
    let one = await g()
    // A write: the caller's patch, the stamp and the birth are one bundle, and
    // the `$actor` that made the stamp does not leave apply() (T-34294).
    let wrote = await answer(one.apply([{
      entity: { eid: 'b1' },
      doc: { title: 'Dune' },
      book: { pages: 412 },
      $actor: { by: ada },
    }], { now: '2026-01-01T00:00:00.000Z' }))
    assertEquals(wrote.length, 1)
    assertEquals(wrote[0], {
      entity: adapter == 'd1'
        ? { eid: 'b1', num: null }
        : { eid: 'b1', num: 1, prefix: 'B' },
      doc: { title: 'Dune' },
      book: { pages: 412 },
      created: { at: '2026-01-01T00:00:00.000Z', by: ada },
    })
    // A mint keeps the word the caller named it by, and nothing else.
    let [minted] = await answer(one.apply([{
      entity: { eid: '$new' },
      doc: { title: 'Emma' },
      $actor: { by: ada },
    }]))
    assertEquals(minted.$alias, '$new')
    assert(minted.entity.eid != '$new')
    assertEquals(minted.entity.num == null, adapter == 'd1')
    assertEquals(comp(minted, 'doc').title, 'Emma')
    // A delete answers as the tombstone alone: `$delete` is the pipeline's word
    // for it, and a dead entity's components are a ghost.
    let died = await answer(one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'too late' }, $delete: true },
    ]))
    assertEquals(died, [{ entity: { eid: 'b1' }, tombstone: {} }])
  })

  test('an event is applied and carried, and never stored', async () => {
    let vocab = loadVocab([...books.docs, {
      $defs: {
        Browsed: {
          component: true,
          type: 'object',
          sync: 'none',
          durable: '0s',
          properties: { by: { type: 'string' } },
        },
      },
    }])
    let one = graph({ storage: await store(vocab), vocab })
    let out = await answer(one.apply([
      { entity: { eid: 'b1' }, book: { pages: 7 }, Browsed: { by: 'ann' } },
      { entity: { eid: 'b2' }, Browsed: { by: 'bo' } },
    ]))
    assertEquals(at(out, 'b1', 'Browsed'), { by: 'ann' })
    assertEquals(at(out, 'b2', 'Browsed'), { by: 'bo' })
    assertEquals(
      (await one.get(['b1', 'b2'])).map((b) => Object.keys(b).sort()),
      [[
        'book',
        'created',
        'entity',
      ]],
    )
  })

  test('a patch touches only the properties it names; null clears one', async () => {
    let one = await g()
    await answer(one.apply([{
      entity: { eid: 'b1' },
      book: { pages: 412, status: 'stocked' },
    }]))
    await answer(one.apply([{ entity: { eid: 'b1' }, book: { pages: 500 } }]))
    let [b] = await one.get(['b1'])
    assertEquals(comp(b, 'book'), { pages: 500, status: 'stocked' })
    await answer(one.apply([{ entity: { eid: 'b1' }, book: { status: null } }]))
    let [c] = await one.get(['b1'])
    assertEquals(comp(c, 'book').status, undefined)
  })

  test('a null component drops the row, the entity survives', async () => {
    let one = await g()
    await answer(one.apply([{
      entity: { eid: 'b1' },
      doc: { title: 'Dune' },
      book: { pages: 412 },
    }]))
    await answer(one.apply([{ entity: { eid: 'b1' }, book: null }]))
    let [b] = await one.get(['b1'])
    assertEquals(b.book, undefined)
    assertEquals(comp(b, 'doc').title, 'Dune')
  })

  test('births are stamped created, later touches updated', async () => {
    let one = await g()
    let born = await answer(one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune' }, $actor: { by: me } },
    ], { now: '2026-01-01T00:00:00.000Z' }))
    assertEquals(at(born, 'b1', 'created'), {
      at: '2026-01-01T00:00:00.000Z',
      by: me,
    })
    assertEquals(born.find((b) => b.updated), undefined)
    let again = await answer(one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune II' }, $actor: { by: you } },
    ], { now: '2026-01-02T00:00:00.000Z' }))
    assertEquals(at(again, 'b1', 'updated'), {
      at: '2026-01-02T00:00:00.000Z',
      by: you,
    })
    assertEquals(again.find((b) => b.created), undefined)
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`trusted metadata corrections preserve provenance (${async ? 'async' : 'sync'})`, async () => {
      let vocab = loadVocab([...books.docs, {
        $defs: Object.fromEntries(['created', 'updated'].map((name) => [name, {
          component: true,
          extends: true,
          properties: {
            via: {
              type: 'string',
              ref: 'entity',
              death: 'keep',
              stamped: true,
            },
          },
        }])),
      }])
      let storage = await store(vocab)
      let one = graph({
        storage: async && adapter == 'ram' ? slow(storage) : storage,
        vocab,
      })
      await one.apply(
        ['ada', 'visitor'].map((eid) => ({
          entity: { eid },
          doc: { title: eid },
        })),
      )
      let created = '2026-01-01T00:00:00.000Z'
      let updated = '2026-01-02T00:00:00.000Z'
      await one.apply(
        ['birth', 'edit'].map((eid) => ({
          entity: { eid },
          doc: { title: eid },
          $actor: { via: 'visitor' },
        })),
        { now: created },
      )
      await one.apply([{
        entity: { eid: 'edit' },
        doc: { title: 'revised' },
        $actor: { via: 'visitor' },
      }], { now: updated })
      await one.apply([
        { entity: { eid: 'birth' }, created: { by: 'ada' } },
        {
          entity: { eid: 'edit' },
          created: { by: 'ada' },
          updated: { by: 'ada' },
        },
      ], { trusted: true, stamp: false })
      let rows = await one.get(['birth', 'edit'])
      for (let row of rows) {
        assertEquals(row.created, { at: created, by: 'ada', via: 'visitor' })
      }
      assertEquals(rows[0].updated, undefined)
      assertEquals(rows[1].updated, { at: updated, by: 'ada', via: 'visitor' })
      // The next ordinary write still records its writer and time.
      let out = await one.apply([{
        entity: { eid: 'birth' },
        doc: { title: 'signed in' },
        $actor: { by: 'ada', via: 'visitor' },
      }], { now: updated })
      assertEquals(at(out, 'birth', 'updated'), {
        at: updated,
        by: 'ada',
        via: 'visitor',
      })
    })
  }

  test('an unstamped correction still derives, journals and observes committed data', async () => {
    let seen: string[] = []
    let one = await g([{
      name: 'watcher',
      rules: [{
        name: 'shelf',
        phase: 'stamp',
        match: '.book, *book',
        run: () => ({ book: { shelved: true } }),
      }],
      hooks: {
        stamp: (b) => (seen.push('stamp'), b),
        journal: (b) => (seen.push('journal'), b),
        effect: (b, tx) =>
          after(tx.get(['b1']), ([held]) => {
            assertEquals(held.book, { pages: 7, shelved: true })
            seen.push('effect')
            return b
          }),
      },
    }])
    let out = await answer(one.apply([{
      entity: { eid: 'b1' },
      book: { pages: 7 },
      sold: {},
    }], { trusted: true, stamp: false }))
    assertEquals(seen, ['stamp', 'journal', 'effect'])
    assertEquals(at(out, 'b1', 'book'), { pages: 7, shelved: true })
    assertEquals(at(out, 'b1', 'sold'), {})
    assertEquals(out[0].created, undefined)
    assertEquals(out[0].updated, undefined)
  })

  test('a hook is told when its batch is written as it is', async () => {
    let told: unknown[] = []
    let one = await g([{
      name: 'watcher',
      hooks: {
        normalize: (b, _tx, _err, context) => (told.push(context?.stamp), b),
        prepare: (b, _tx, _err, context) => (told.push(context?.stamp), b),
      },
    }])
    let bundles = [{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]
    await answer(one.apply(bundles, { trusted: true, stamp: false }))
    await answer(one.apply(bundles))
    assertEquals(told, [false, false, undefined, undefined])
  })

  test('unstamped corrections require trust and still validate and guard writes', async () => {
    let one = await g()
    let bundles = [{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]
    await refuses(() => one.apply(bundles, { stamp: false }), Refused)
    assertEquals(await one.get(['b1']), [])
    await answer(one.apply(bundles))
    await refuses(
      () =>
        one.apply([{ entity: { eid: 'b1' }, undeclared: {} }], {
          trusted: true,
          stamp: false,
        }),
      Refused,
    )
    await refuses(
      () =>
        one.apply([{
          ...bundles[0],
          $was: { doc: { title: token('Emma') } },
        }], { trusted: true, stamp: false }),
      Stale,
    )
    assertEquals((await one.get(['b1']))[0].updated, undefined)
  })

  test("a batch nobody signed is the graph's own, and a signed one is not", async () => {
    let one = graph({
      storage: await store(books),
      vocab: books,
      actor: { by: shop, via: shop },
    })
    // Nobody at a door: an effect, a boot pass, a load poured in.
    let own = await answer(
      one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]),
    )
    assertEquals(at(own, 'b1', 'created').by, shop)
    // And a door that named somebody has the last word.
    let hers = await answer(one.apply([{
      entity: { eid: 'b2' },
      doc: { title: 'Dune II' },
      $actor: { by: ada },
    }]))
    assertEquals(at(hers, 'b2', 'created').by, ada)
  })

  test("each entity is its own bundle's writer's, and the rest the batch's", async () => {
    let out = await answer(
      (await g()).apply([
        { entity: { eid: 'b1' }, doc: { title: 'Dune' }, $actor: { by: ada } },
        { entity: { eid: 'b2' }, sold: {}, $actor: { by: till } },
        { entity: { eid: 'b3' }, doc: { title: 'Emma' } },
      ]),
    )
    assertEquals(
      ['b1', 'b2', 'b3'].map((eid) => at(out, eid, 'created').by),
      [ada, till, ada],
    )
    assertEquals(at(out, 'b2', 'sold').by, till)
  })

  test("each entity is stamped at its own bundle's moment, and the rest at the batch's", async () => {
    let one = await g()
    let [monday, tuesday, today] = ['01', '02', '03'].map((d) =>
      `2026-01-${d}T00:00:00.000Z`
    )
    await answer(
      one.apply([{ entity: { eid: 'b4' }, doc: { title: 'Ulysses' } }]),
    )
    let out = await answer(one.apply([
      {
        entity: { eid: 'b1' },
        doc: { title: 'Dune' },
        $at: monday,
        $actor: { by: ada },
      },
      { entity: { eid: 'b2' }, sold: {}, $at: tuesday },
      { entity: { eid: 'b3' }, doc: { title: 'Emma' } },
      { entity: { eid: 'b4' }, doc: { title: 'Ulysses II' }, $at: tuesday },
    ], { trusted: true, now: today }))
    assertEquals(at(out, 'b1', 'created'), { at: monday, by: ada })
    assertEquals(
      [at(out, 'b2', 'created').at, at(out, 'b2', 'sold').at],
      [tuesday, tuesday],
    )
    assertEquals(at(out, 'b3', 'created').at, today)
    assertEquals(at(out, 'b4', 'updated').at, tuesday)
    // Only trusted code may say when it wrote.
    await refuses(
      () => one.apply([{ entity: { eid: 'b5' }, doc: {}, $at: monday }]),
      Refused,
      'only a trusted write may date itself',
    )
  })

  test('a mark is signed where it lands, and the first telling stands', async () => {
    let one = await g()
    let out = await answer(one.apply([{
      entity: { eid: 'b1' },
      doc: { title: 'Dune' },
      sold: {},
      $actor: { by: me, via: till },
    }], { now: '2026-01-01T00:00:00.000Z' }))
    assertEquals(at(out, 'b1', 'sold'), {
      at: '2026-01-01T00:00:00.000Z',
      by: me,
      via: till,
    })
    // Said again, by somebody else, a day later: a mark is not a touch.
    await answer(one.apply([{
      entity: { eid: 'b1' },
      sold: {},
      $actor: { by: you, via: post },
    }], { now: '2026-01-02T00:00:00.000Z' }))
    let [held] = await one.get(['b1'])
    assertEquals(comp(held, 'sold'), {
      at: '2026-01-01T00:00:00.000Z',
      by: me,
      via: till,
    })
  })

  test('$was guards a property, and a moved value refuses the whole batch', async () => {
    let one = await g()
    await answer(one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]))
    // the value the caller read still holds
    await answer(one.apply([{
      entity: { eid: 'b1' },
      doc: { title: 'Dune II' },
      $was: { doc: { title: token('Dune') } },
    }]))
    // ... and now it has moved
    let e = await refuses(
      () =>
        answer(one.apply([
          { entity: { eid: 'b2' }, doc: { title: 'Emma' } },
          {
            entity: { eid: 'b1' },
            doc: { title: 'Dune III' },
            $was: { doc: { title: token('Dune') } },
          },
        ])),
      Stale,
    ) as Stale
    assertEquals(e.current, 'Dune II')
    // refused whole: the other bundle in the batch did not land either
    assertEquals(await one.get(['b2']), [])
  })

  test('a guard on an id that names nothing says so, not that a value moved', async () => {
    let e = await refuses(
      async () =>
        answer(
          (await g()).apply([{
            entity: { eid: 'R-8ebf-oracles' },
            doc: { body: 'x' },
            $was: { doc: { body: token('read') } },
          }]),
        ),
      Refused,
      'R-8ebf-oracles names nothing',
    )
    assert(!(e instanceof Stale))
  })

  test('a guard on an absent value is null, and on an unknown property refuses', async () => {
    let one = await g()
    await answer(one.apply([{
      entity: { eid: 'b1' },
      doc: { title: 'Dune' },
      $was: { doc: { title: null } },
    }]))
    await refuses(
      () =>
        answer(one.apply([{
          entity: { eid: 'b1' },
          doc: { title: 'x' },
          $was: { doc: { titel: null } },
        }])),
      Refused,
      'doc.titel',
    )
  })

  for (
    let [label, pages] of Object.entries({
      missing: {},
      null: { pages: null },
      undefined: { pages: undefined },
    })
  ) {
    let storage = await store(books)
    let one = graph({ storage, vocab: books })
    await storage.tx((tx) =>
      tx.patch([{ entity: { eid: 'b1' }, book: { shelved: true, ...pages } }])
    )

    test(`a null guard accepts an absent property (${label})`, async () => {
      await answer(one.apply([{
        entity: { eid: 'b1' },
        book: { pages: 412 },
        $was: { book: { pages: null } },
      }]))
      assertEquals((await one.get(['b1']))[0].book, {
        shelved: true,
        pages: 412,
      })
    })
  }

  test('a guard distinguishes zero from absence and names the current token', async () => {
    let one = await g()
    let write = (pages: number | null, was: string | null) =>
      answer(one.apply([{
        entity: { eid: 'b1' },
        book: { pages },
        $was: { book: { pages: was } },
      }]))
    await write(0, null)
    await refuses(() => write(412, null), Stale)
    await write(null, token(0))
    let error = await refuses(
      () => write(412, token(0)),
      Stale,
      'current: null\ncurrent token: null',
    ) as Stale
    assertEquals(error.was, null)
  })

  test('a delete tombstones the entity and death spreads by the vocabulary', async () => {
    let one = await g()
    await answer(one.apply([
      { entity: { eid: 'p1' }, doc: { title: 'Chilton' } },
      { entity: { eid: 'b1' }, book: { pages: 412, publisher: 'p1' } },
      { entity: { eid: 'r1' }, review: { stars: 5, book: 'b1' } },
      { entity: { eid: 'u1' }, bookmark: { of: 'b1' } },
    ]))
    let out = await answer(
      one.apply([{ entity: { eid: 'b1' }, $delete: true }]),
    )
    // the review cascaded, and the batch says so
    let casualty = out.find((b) => b.entity.eid == 'r1')!
    assert(isDead(casualty))
    // Releasing its only component deletes the bookmark's empty owner too.
    assert(isDead(out.find((b) => b.entity.eid == 'u1')!))
    let [u] = await one.get(['u1'])
    assert(isDead(u))
    // the dead are dead
    let dead = await one.get(['b1', 'r1'])
    assertEquals(dead.filter(isDead).length, 2)
  })

  test('a detach reference is nulled and the survivor hears it', async () => {
    let one = await g()
    await answer(one.apply([
      { entity: { eid: 'p1' }, doc: { title: 'Chilton' } },
      { entity: { eid: 'b1' }, book: { pages: 412, publisher: 'p1' } },
    ]))
    let out = await answer(
      one.apply([{ entity: { eid: 'p1' }, $delete: true }]),
    )
    assertEquals(at(out, 'b1', 'book'), { publisher: null })
    let [b] = await one.get(['b1'])
    assertEquals(comp(b, 'book').publisher, undefined)
    assertEquals(comp(b, 'book').pages, 412) // the book itself is untouched
  })

  test('a death in another store is carried out by the references held here', async () => {
    let one = graph({ storage: await store(books), vocab: books })
    let id = (n: string) => `00000000-0000-4000-8000-00000000000${n}`
    let plain = (b: Bundle): Bundle => ({ ...b, entity: { eid: b.entity.eid } })
    await answer(one.apply([
      { entity: { eid: id('2') }, book: { pages: 9 } },
      { entity: { eid: id('b') }, book: { pages: 412, publisher: id('1') } },
      { entity: { eid: id('c') }, review: { stars: 5, book: id('9') } },
      {
        entity: { eid: id('d') },
        bookmark: { of: id('9') },
        doc: { title: 'kept' },
      },
      { entity: { eid: id('e') }, review: { stars: 1, book: id('2') } },
    ]))
    // 1 and 9 died elsewhere. 2 did too, but its book stands here, so what
    // refers to it stays.
    let died = [id('1'), id('9'), id('2')]
    assertEquals(
      (await bereft(one.outside, books, died)).map(plain),
      <Bundle[]> [
        { entity: { eid: id('b') }, book: { publisher: null } },
        { entity: { eid: id('c') }, tombstone: {} },
        { entity: { eid: id('d') }, bookmark: null },
      ],
    )
    await answer(one.apply(await bereft(one.outside, books, died)))
    let [b, c, d, e] = await one.get([id('b'), id('c'), id('d'), id('e')])
    assertEquals(comp(b, 'book'), { pages: 412 })
    assert(isDead(c) && !isDead(e))
    assertEquals(comp(d, 'doc').title, 'kept')
    // Told again, nothing is left to do.
    assertEquals(await bereft(one.outside, books, died), [])
  })

  test('a patch after its own delete in one batch is dropped', async () => {
    let one = await g()
    await answer(one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]))
    await answer(one.apply([
      { entity: { eid: 'b1' }, $delete: true },
      { entity: { eid: 'b1' }, doc: { title: 'back from the dead' } },
    ]))
    let [b] = await one.get(['b1'])
    assert(isDead(b))
  })

  // Three writes reach one tombstone: the entity was `Dune`, with pages, and
  // then deleted.
  let buried = async () => {
    let one = await g()
    let [born] = await answer(one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune' }, book: { pages: 412 } },
    ]))
    await answer(one.apply([{ entity: { eid: 'b1' }, $delete: true }]))
    return { one, identity: born.entity }
  }

  test('a write that raced the delete is swallowed, and the batch lands', async () => {
    let { one } = await buried()
    await answer(one.apply([
      {
        entity: { eid: 'b1' },
        doc: { title: 'Dune II' },
        $was: { doc: { title: token('Dune') } },
      },
      { entity: { eid: 'b2' }, doc: { title: 'Emma' } },
    ]))
    let [b1, b2] = await one.get(['b1', 'b2'])
    assert(isDead(b1))
    assertEquals(comp(b2, 'doc').title, 'Emma')
  })

  test('any other write brings the dead back under its eid and number', async () => {
    for (let was of [undefined, { doc: { title: null } }]) {
      let { one, identity } = await buried()
      let out = await answer(one.apply([{
        entity: { eid: 'b1' },
        doc: { title: 'Dune, again' },
        ...(was ? { $was: was } : {}),
      }]))
      assertEquals(at(out, 'b1', 'doc'), { title: 'Dune, again' })
      let [b] = await one.get(['b1'])
      assert(!isDead(b))
      assertEquals(b.entity, adapter == 'd1' ? { eid: 'b1' } : identity)
      // only what the write gave: the pages went with the delete
      assertEquals(b.book, undefined)
    }
  })

  test('a write that only removes leaves the dead dead', async () => {
    let { one } = await buried()
    await answer(one.apply([{ entity: { eid: 'b1' }, book: null }]))
    let [b] = await one.get(['b1'])
    assert(isDead(b))
  })

  test('a hook rewrites the batch the next phase sees', async () => {
    let one = await g([{
      name: 'shelver',
      hooks: {
        normalize: (bundles) =>
          bundles.map((b) =>
            b.book
              ? {
                ...b,
                book: { ...(b.book as Record<string, unknown>), shelved: true },
              }
              : b
          ),
      },
    }])
    let out = await answer(
      one.apply([{ entity: { eid: 'b1' }, book: { pages: 1 } }]),
    )
    assertEquals(at(out, 'b1', 'book'), { pages: 1, shelved: true })
  })

  test('a hook that throws refuses the batch and nothing lands', async () => {
    let one = await g([{
      name: 'lease',
      hooks: {
        precondition: () => {
          throw new Error('held by someone else')
        },
      },
    }])
    await refuses(
      () => answer(one.apply([{ entity: { eid: 'b1' }, doc: { title: 'x' } }])),
      Error,
      'held by someone else',
    )
    assertEquals(await one.get(['b1']), [])
  })

  test('a hook can add a bundle, and the added one is applied', async () => {
    let one = await g([{
      name: 'librarian',
      hooks: {
        admit: (bundles) => [...bundles, {
          entity: { eid: 'log' },
          doc: { title: `applied ${bundles.length}` },
        }],
      },
    }])
    await answer(one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]))
    let [log] = await one.get(['log'])
    assertEquals(comp(log, 'doc').title, 'applied 1')
  })

  test('effects run after the commit and a failing one is telemetry', async () => {
    let seen: string[] = []
    let errs: unknown[] = []
    let one = graph({
      storage: await store(books),
      vocab: books,
      report: (e) => errs.push(e),
      plugins: [
        {
          name: 'broken',
          hooks: {
            effect: () => {
              throw new Error('boom')
            },
          },
        },
        {
          name: 'watcher',
          hooks: {
            effect: (bundles, tx) =>
              after(tx.get(['b1']), ([b]) => {
                seen.push(String(comp(b, 'doc').title))
                return bundles
              }),
          },
        },
      ],
    })
    let out = await answer(
      one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]),
    )
    assertEquals(seen, ['Dune']) // the effect saw committed data
    assertEquals(errs.length, 1)
    assert(out.length > 0) // and the batch was not broken by the broken effect
  })

  test('a check runs every phase, writes nothing, and refuses what it must', async () => {
    let ran: string[] = []
    let one = graph({
      storage: await store(books),
      vocab: books,
      plugins: [{
        name: 'watcher',
        hooks: {
          commit: (b) => (ran.push('commit'), b),
          effect: (b) => (ran.push('effect'), b),
          // The rollback is a rollback: a hook that wrote inside the
          // transaction hears that its rows are gone, and can tell a rehearsal
          // from a refusal by what it is handed.
          audit: (b, _tx, err) => (
            ran.push(err instanceof Checked ? 'checked' : 'refused'), b
          ),
        },
      }],
    })
    let out = await answer(one.apply(
      [{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }],
      { check: true },
    ))
    // Every phase inside the transaction ran, and the answer is stamped —
    assertEquals(ran, ['commit', 'checked'])
    assert(at(out, 'b1', 'created').at)
    // — but nothing was committed, and no effect saw it.
    assertEquals(await one.get(['b1']), [])
    // A batch that would be refused is refused just as loudly — which is the
    // whole reason to ask.
    await answer(one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]))
    await refuses(
      () =>
        answer(one.apply([{
          entity: { eid: 'b1' },
          doc: { title: 'Dune' },
          $was: { doc: { title: token('Emma') } },
        }], { check: true })),
      Stale,
    )
  })

  test('an audit hook runs after the rollback, with the refusal', async () => {
    let audited: unknown[] = []
    let one = await g([{
      name: 'auditor',
      hooks: {
        precondition: () => {
          throw new Error('refused')
        },
        audit: (bundles, _tx, err) => {
          audited.push(err)
          return bundles
        },
      },
    }])
    await refuses(() =>
      answer(one.apply([{ entity: { eid: 'b1' }, doc: { title: 'x' } }]))
    )
    assertEquals((audited[0] as Error).message, 'refused')
  })

  test('a check over an asynchronous storage rolls back the same way', async () => {
    let one = graph({ storage: asynchronous(await store(books)), vocab: books })
    let out = await one.apply(
      [{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }],
      { check: true },
    )
    assertEquals(out[0].entity.eid, 'b1')
    assertEquals(await one.get(['b1']), [])
  })

  test('the same batches run over an asynchronous storage', async () => {
    let one = graph({ storage: asynchronous(await store(books)), vocab: books })
    let out = one.apply([
      { entity: { eid: 'b1' }, book: { pages: 412 } },
      { entity: { eid: 'r1' }, review: { stars: 5, book: 'b1' } },
    ])
    assertEquals(isPromise(out), adapter != 'durable')
    await out
    let dead = await one.apply([{ entity: { eid: 'b1' }, $delete: true }])
    assert(dead.some((b) => b.entity.eid == 'r1' && isDead(b)))
  })

  test('registries are per instance', async () => {
    let a = await g([{ name: 'p', hooks: { normalize: (b) => b } }])
    let b = await g()
    assertEquals(a.plugins.length, 1)
    assertEquals(b.plugins.length, 0)
    b.use({ name: 'q' })
    assertEquals(a.plugins.length, 1)
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`a replica leaves provenance to its authority while stamping marks (${async ? 'async' : 'sync'})`, async () => {
      let base = await store(books)
      let one = graph({
        storage: async && adapter == 'ram' ? slow(base) : base,
        vocab: books,
        provenance: false,
      })
      let now = '2026-09-01T01:02:03.000Z'
      await one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
      await one.apply([{
        entity: { eid: 'b1' },
        doc: { title: 'Dune II' },
        sold: {},
        $actor: { by: author },
      }], { now })
      let [held] = await one.get(['b1'])
      assertEquals(held.created, undefined)
      assertEquals(held.updated, undefined)
      assertEquals(held.sold, { at: now, by: author })
    })

    test(`provenance policy selects, overrides and suppresses without bypassing core clock (${async ? 'async' : 'sync'})`, async () => {
      let base = await store(books)
      let one = graph({
        storage: async && adapter == 'ram' ? slow(base) : base,
        vocab: books,
        provenance: (b) =>
          b.entity.eid == 'skip' ? null : {
            kind: b.entity.eid == 'edit' ? 'updated' : 'created',
            by: b.entity.eid == 'unowned' ? null : author,
            via: 'not-in-this-vocabulary',
          },
      })
      let now = '2026-09-01T01:02:03.000Z'
      let out = await one.apply(
        ['birth', 'edit', 'skip', 'unowned'].map((eid) => ({
          entity: { eid },
          doc: { title: eid },
          $actor: { by: writer },
        })),
        { now },
      )
      assertEquals(at(out, 'birth', 'created'), { at: now, by: author })
      assertEquals(at(out, 'edit', 'updated'), { at: now, by: author })
      assertEquals(at(out, 'unowned', 'created'), { at: now, by: null })
      let skipped = out.find((b) => b.entity.eid == 'skip')!
      assertEquals(skipped.created, undefined)
      assertEquals(skipped.updated, undefined)
      let held = await base.tx((tx) => tx.get(['skip']))
      assertEquals(held[0].created, undefined)
      assertEquals(held[0].updated, undefined)
    })
  }

  test('provenance policy narrows an attribution-only vocabulary, including explicit null', async () => {
    let vocab = loadVocab({
      $defs: {
        doc: {
          component: true,
          type: 'object',
          properties: { title: { type: 'string' } },
        },
        created: {
          component: true,
          type: 'object',
          properties: { by: { type: 'string', stamped: true } },
        },
      },
    })
    let one = graph({
      storage: await store(vocab),
      vocab,
      provenance: (b) => ({
        kind: 'created',
        by: b.entity.eid == 'a' ? author : null,
        via: 'omitted',
      }),
    })
    let out = await answer(one.apply([
      { entity: { eid: 'a' }, doc: { title: 'A' } },
      { entity: { eid: 'b' }, doc: { title: 'B' } },
    ]))
    assertEquals(at(out, 'a', 'created'), { by: author })
    assertEquals(at(out, 'b', 'created'), { by: null })
  })

  test('the rules phase runs after the guard and before the patches land', async () => {
    let seen: string[] = []
    let one = await g([{
      name: 'watcher',
      hooks: {
        precondition: (b) => (seen.push('precondition'), b),
        // What a rule produces here joins the batch; `mutate` writes it like
        // anything else, which is what makes the stamps land on it too.
        rules: (b) => (
          seen.push('rules'),
            [...b, { entity: { eid: 'b2' }, doc: { title: 'derived' } }]
        ),
        journal: (b) => (seen.push('journal'), b),
      },
    }])
    let out = await answer(
      one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]),
    )
    assertEquals(seen, ['precondition', 'rules', 'journal'])
    let [derived] = await one.get(['b2'])
    assertEquals(comp(derived, 'doc').title, 'derived')
    assert(
      at(out, 'b2', 'created'),
      "a rule's entity is stamped like any other",
    )
  })

  test('normalization cannot hide an explicit stamped write', async () => {
    let g = graph({
      vocab: books,
      storage: await store(books),
      plugins: [{
        name: 'rewrite',
        hooks: {
          normalize: (bs) =>
            bs.map((b) => {
              let out: Bundle = { ...b, entity: { eid: b.entity.eid } }
              delete out.created
              return out
            }),
        },
      }],
    })
    for (
      let [sent, property] of [
        [{ entity: { eid: 'b1' }, created: { at: 'now' } }, 'created.at'],
      ] as [Bundle, string][]
    ) {
      await refuses(
        () => g.apply([sent]),
        Refused,
        `${property} is server-owned`,
      )
    }
    assertEquals(await g.get(['b1']), [])
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`stamped writes refuse the whole batch, including checks (${async ? 'async' : 'sync'})`, async () => {
      let one = graph({
        vocab: books,
        storage: async && adapter == 'ram'
          ? slow(await store(books))
          : await store(books),
      })
      await one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Before' } }])
      let before = await one.get(['b1'])
      for (let check of [false, true]) {
        for (let at of ['2026-10-07T00:00:00.000Z', null]) {
          let refused: unknown
          try {
            await one.apply([
              { entity: { eid: 'b1' }, doc: { title: 'After' } },
              { entity: { eid: 'b2' }, created: { at } },
            ], { check })
          } catch (error) {
            refused = error
          }
          assert(refused instanceof Refused)
          assert(refused.message.includes('created.at is server-owned'))
          assertEquals(await one.get(['b1']), before)
          assertEquals(await one.get(['b2']), [])
        }
      }
      // A migration can preserve provenance, and a trusted writer can clear it.
      await one.apply([{
        entity: { eid: 'b1' },
        created: { at: '2020-01-01T00:00:00.000Z' },
      }], { trusted: true, stamp: false })
      assertEquals(
        comp((await one.get(['b1']))[0], 'created').at,
        '2020-01-01T00:00:00.000Z',
      )
      await one.apply([{ entity: { eid: 'b1' }, created: { at: null } }], {
        trusted: true,
        stamp: false,
      })
      assertEquals(comp((await one.get(['b1']))[0], 'created').at ?? null, null)
    })
  }

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`a refused transaction entry retries without repeating normalization (${async ? 'async' : 'sync'})`, async () => {
      let storage = await store(books)
      let entries = 0
      let normalized = 0
      let bodies = 0
      let time = clock()
      let one = graph({
        vocab: books,
        clock: time,
        storage: {
          ...storage,
          tx: (body) => {
            if (++entries == 1) {
              let error = Object.assign(new Error('database is locked'), {
                retryable: true,
              })
              if (async) return Promise.reject(error)
              throw error
            }
            return storage.tx(body)
          },
        },
        plugins: [{
          name: 'shelf',
          hooks: {
            normalize: (b) => (normalized++, b),
            commit: (b) => (bodies++, b),
          },
        }],
      })
      let applied = one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }])
      // The store is free again after the first wait, a second on.
      await time.advance(1000)
      let out = await applied
      assertEquals(at(out, 'b1', 'book').pages, 412)
      assertEquals([entries, normalized, bodies], [2, 1, 1])
    })
  }

  for (let door of ['apply', 'admit'] as const) {
    test(`${door} refuses unknown options before hooks, transactions or effects`, async () => {
      let seen: string[] = []
      let one = await g([{
        name: 'observer',
        hooks: {
          prepare: (bs) => (seen.push('prepare'), bs),
          effect: (bs) => (seen.push('effect'), bs),
        },
      }])
      let row = { entity: { eid: 'b1' }, book: { pages: 7 } }
      for (let bad of ['dry', 'constructor', 'overlay']) {
        if (door == 'admit' && bad == 'overlay') continue
        let error = await refuses(
          () => one[door]([row], { [bad]: true } as never),
          Refused,
        )
        assert(error.message.includes(JSON.stringify(bad)))
        assert(error.message.includes('check'))
        assert(!error.message.includes('\n'))
        assertEquals(await one.get(['b1']), [])
        assertEquals(seen, [])
      }
      await one.apply([row], { check: true })
      assertEquals(await one.get(['b1']), [])
      assert(!seen.includes('effect'))
      await one.apply([row])
      assertEquals((await one.get(['b1']))[0].book, { pages: 7 })
      assert(seen.includes('effect'))
    })
  }
})
