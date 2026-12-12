import { stub } from '@std/testing/mock'
import { equal, ok, throws } from '@yaks/testing'
import { channel, type Event, peek, record } from '@yaks/trace'
import { isPromise } from '@yaks/fp'
import { graph } from './graph.ts'
import { graph as readonly } from '@yaks/graph/read'
import { token } from './guard.ts'
import { loadVocab } from '@yaks/vocab'
import { books, graphTests, slow } from './testing.ts'

await graphTests(async ({ test, store: storageFor, adapter }) => {
  let heftyBooks = loadVocab([{
    $defs: {
      book: { component: true, properties: { pages: { type: 'number' } } },
      hefty: { component: true },
      mark_hefty: { rule: true, match: '$b .book.pages>5, +!hefty' },
    },
  }])

  test('record excludes an interleaved apply and all its phases', async () => {
    let gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let g = graph({
      vocab: books,
      storage: await storageFor(books),
      plugins: [{
        name: 'shop',
        hooks: {
          normalize: (b) => {
            let book = b[0].book as { pages: number }
            return gates[book.pages].promise.then(() => b)
          },
        },
      }],
    })
    let captured = record(
      g,
      () => g.apply([{ entity: { eid: 'first' }, book: { pages: 0 } }]),
    )
    let other = await record(g, () => {
      let applying = g.apply([{
        entity: { eid: 'second' },
        book: { pages: 1 },
      }])
      gates[1].resolve()
      return applying
    })
    gates[0].resolve()
    let own = await captured
    equal(own.result[0].entity.eid, 'first')
    equal(other.result[0].entity.eid, 'second')
    equal(own.spans.filter((e) => e.kind == 'apply').length, 1)
    let ids = new Set(own.spans.map((e) => e.id))
    ok(own.spans.slice(1).every((e) => ids.has(e.parent!)))
    ok(other.spans.every((e) => !ids.has(e.id)))
    for (
      let name of ['normalize', 'prepare', 'mutate', 'transaction', 'compose']
    ) {
      ok(own.spans.some((e) => e.kind == 'phase' && e.name == name))
    }
    ok(own.spans.every((e) => e.duration! >= 0))
    equal(peek(g), undefined)
  })

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`graph activity preserves rollback and hook args (${async})`, async () => {
      let audit: unknown
      let seen: Event[] = []
      let storage = await storageFor(books)
      let g = graph({
        storage: async && adapter == 'ram' ? slow(storage) : storage,
        vocab: books,
        plugins: [{
          name: 'shop',
          hooks: {
            normalize: (b, _tx, err, context) => {
              equal(err, undefined)
              ok(context?.parent)
              equal(context?.graph, g)
              return b
            },
            audit: (b, _tx, err, context) => {
              audit = err
              ok(context?.parent)
              return b
            },
          },
        }],
      })
      let c = channel(g)
      let off = c.subscribe((e) => seen.push(e))
      let out = g.apply(
        [{ entity: { eid: 'book-private' }, book: { pages: 7 } }],
        {
          check: true,
          parent: 'external',
        },
      )
      equal(isPromise(out), async)
      await out
      equal(await g.get(['book-private']), [])
      ok(audit instanceof Error)
      let apply = ok(seen.find((e) => e.kind == 'apply' && e.stage == 'end'))
      equal(apply.parent, 'external')
      equal(apply.outcome, 'check')
      for (
        let name of ['normalize', 'prepare', 'mutate', 'transaction', 'audit']
      ) {
        ok(seen.some((e) => e.kind == 'phase' && e.name == name))
      }
      ok(seen.filter((e) => e.stage == 'end').every((e) => e.duration! >= 0))
      ok(!JSON.stringify(seen).includes('book-private'))
      off()
      equal(peek(g), undefined)
    })
  }

  let titled = loadVocab([{
    $defs: {
      book: { component: true, properties: { title: { type: 'string' } } },
    },
  }])
  let shelf = graph({ vocab: titled, storage: await storageFor(titled) })
  await shelf.apply([{
    entity: { eid: 'book-private' },
    book: { title: 'private' },
  }])
  for (
    let [door, reader] of [
      ['a graph', shelf],
      [
        'a read-only graph',
        readonly({ vocab: titled, storage: shelf.storage }),
      ],
    ] as const
  ) {
    test(`${door}'s query, rows and get expose counts without query text or row contents`, async () => {
      let c = channel(reader)
      let off = c.subscribe(() => {})
      await reader.read('.book.title=private', { parent: 'request' })
      await reader.rows('.book', { parent: 'request' })
      await reader.get(['book-private'], ['book'], { parent: 'request' })
      let ends = c.history().filter((e) =>
        e.stage == 'end' && (e.kind == 'query' || e.kind == 'get')
      )
      equal(ends.map((e) => [e.kind, e.name, e.parent, e.counts?.rows]), [
        ['query', 'read', 'request', 1],
        ['query', 'rows', 'request', 1],
        ['get', 'get', 'request', 1],
      ])
      let text = JSON.stringify(c.history())
      ok(!text.includes('private'))
      off()
    })
  }

  let heftyStore = await storageFor(heftyBooks)
  let hefty = graph({ vocab: heftyBooks, storage: heftyStore })
  test('only fired declared rules emit activity', async () => {
    let c = channel(hefty)
    let off = c.subscribe(() => {})
    await hefty.apply([{ entity: { eid: 'book' }, book: { pages: 7 } }])
    equal(
      c.history().some((e) => e.kind == 'rule' && e.name == 'mark_hefty'),
      await heftyStore.tx((tx) => !!tx.bindings),
    )
    off()
  })

  let stocked = graph({ vocab: books, storage: await storageFor(books) })
  await stocked.apply([{ entity: { eid: 'book' }, book: { pages: 7 } }])
  test('a refused batch cannot commit, and its apply ends refused', async () => {
    let c = channel(stocked)
    let off = c.subscribe(() => {})
    await throws(() =>
      stocked.apply([{
        entity: { eid: 'book' },
        book: { pages: 9 },
        $was: { book: { pages: token(123) } },
      }])
    )
    equal((await stocked.get(['book']))[0].book, { pages: 7 })
    equal(
      c.history().findLast((e) => e.kind == 'apply' && e.stage == 'end')
        ?.outcome,
      'refused',
    )
    off()
  })

  test('deferred work from a disconnected recording cannot appear on reconnect', async () => {
    let later: (() => unknown) | undefined
    let g = graph({
      vocab: books,
      storage: await storageFor(books),
      deferEffects: (run) => {
        later = run
      },
      plugins: [{ name: 'shop', hooks: { effect: (b) => b } }],
    })
    let c = channel(g)
    let off = c.subscribe(() => {})
    await g.apply([{ entity: { eid: 'book' }, book: { pages: 1 } }])
    off()
    let after: Event[] = []
    off = c.subscribe((e) => after.push(e))
    await later?.()
    equal(after, [])
    off()
  })

  for (let inactive of [false, true]) {
    test(`unobserved graph produces no activity calls, clocks or IDs (${inactive})`, async () => {
      let ids = 0
      let g = graph({
        vocab: books,
        storage: await storageFor(books),
        mint: () => {
          ids++
          return '00000000-0000-4000-8000-000000000000'
        },
      })
      let clocks = 0
      let c = inactive
        ? channel(g, () => {
          clocks++
          return 0
        })
        : undefined
      let calls = 0
      let begin = c && stub(c, 'begin', () => {
        calls++
        return undefined
      })
      let instant = c && stub(c, 'instant', () => {
        calls++
        return undefined
      })
      try {
        await g.apply([{ entity: { eid: 'book' }, book: { pages: 1 } }])
        await g.read({
          kind: 'and',
          clauses: [{
            kind: 'pred',
            path: ['book', 'pages'],
            op: '=',
            value: { kind: 'scalar', raw: '1' },
          }],
        })
        await g.get(['book'])
        equal(calls, 0)
        equal(clocks, 0)
        equal(ids, 0)
        equal(c?.history() ?? [], [])
      } finally {
        begin?.restore()
        instant?.restore()
      }
    })
  }

  for (let async of adapter == 'ram' ? [false, true] : [adapter == 'd1']) {
    test(`another subscriber does not change recorded phases (${async})`, async () => {
      let phases = async (observed: boolean) => {
        let store = await storageFor(books)
        let g = graph({
          vocab: books,
          storage: async && adapter == 'ram' ? slow(store) : store,
          plugins: [{
            name: 'shop',
            hooks: {
              normalize: (b) => async ? Promise.resolve(b) : b,
              effect: (b) => async ? Promise.resolve(b) : b,
              audit: (b) => async ? Promise.resolve(b) : b,
            },
          }],
        })
        let off = observed ? channel(g).subscribe(() => {}) : () => {}
        let names: string[] = []
        try {
          for (let check of [false, true]) {
            let captured = await record(g, () =>
              g.apply([
                { entity: { eid: 'book' }, book: { pages: 1 } },
              ], { check }))
            names.push(
              ...captured.spans.filter((e) => e.kind == 'phase').map((e) =>
                e.name
              ),
            )
          }
          return names
        } finally {
          off()
        }
      }
      equal(await phases(true), await phases(false))
    })
  }

  test('synchronous reconnect during a root delivery cannot revive its phases', async () => {
    let g = graph({ vocab: books, storage: await storageFor(books) })
    let c = channel(g)
    let seen: Event[] = []
    let stop = () => {}
    stop = c.subscribe((e) => {
      if (e.kind != 'apply' || e.stage != 'start') return
      stop()
      stop = c.subscribe((next) => seen.push(next))
    })
    await g.apply([{ entity: { eid: 'book' }, book: { pages: 1 } }])
    equal(seen, [])
    stop()
  })
})
