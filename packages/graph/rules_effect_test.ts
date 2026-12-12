// Effect rules observe a committed write against the whole entity it touched.
// A stored tag can select a job, but a stored trigger cannot repeat that job
// on an unrelated edit. Failures are reported without undoing the write or
// hiding it from the other observers.

import { throws } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { after, isPromise } from '@yaks/fp'
import { loadVocab, pick } from '@yaks/vocab'
import { graph } from './graph.ts'
import type { Rule } from './rules.ts'
import { books, comp, graphTests } from './testing.ts'

let held = (one: ReturnType<typeof graph>) => after(one.get(['b1']), ([b]) => b)

// Set up the stored inputs once; triggering writes belong inside each case.
let shelfWords = loadVocab(
  pick(books.docs[0], ['entity', 'book', 'doc', 'bookmark']),
)
let librarian = '00000000-0000-4000-8000-000000000001'
let now = '2026-09-07T04:20:00.000Z'
await graphTests(async ({ test, store, adapter }) => {
  let tagged = async (marked = false) => {
    let one = graph({ storage: await store(shelfWords), vocab: shelfWords })
    await one.apply([{ entity: { eid: 'b0' }, doc: { title: 'Emma' } }, {
      entity: { eid: 'b1' },
      book: { pages: 412 },
      doc: { title: 'Dune' },
      ...(marked ? { bookmark: { of: 'b0' } } : {}),
    }])
    let seen: unknown[] = []
    one.use({
      name: 'shelf',
      rules: [{
        phase: 'effect',
        match: '.book, *bookmark, #Now, #Actor',
        run: ({ entity, book, Now, Actor }) =>
          after(held(one), (stored) => {
            assertEquals(comp(stored, 'bookmark'), { of: 'b1' })
            seen.push([entity.eid, book, Now.at, Actor.by])
            return undefined
          }),
      }],
    })
    let mark = () =>
      one.apply([{
        entity: { eid: 'b1' },
        bookmark: { of: 'b1' },
        $actor: { by: librarian },
      }], { now })
    return { one, seen, mark }
  }
  let newlyMarked = await tagged(), alreadyMarked = await tagged(true)

  test('effect rules match stored tags and this batch’s writes', async () => {
    let marked = newlyMarked.mark()
    assertEquals(isPromise(marked), adapter == 'd1')
    await marked
    assertEquals(newlyMarked.seen, [['b1', { pages: 412 }, now, librarian]])
  })

  test('a stored trigger ignores unrelated edits and observes another trigger write', async () => {
    let { one, seen, mark } = alreadyMarked
    await one.apply([{
      entity: { eid: 'b1' },
      doc: { title: 'Dune, revised' },
    }])
    assertEquals(seen, [])
    await mark()
    assertEquals(seen, [['b1', { pages: 412 }, now, librarian]])
  })

  // A shelf whose two effect rules and hook record the order they ran in.
  let shelved = graph({ storage: await store(), vocab: books })
  await shelved.apply([{ entity: { eid: 'b1' }, book: { status: 'stocked' } }])
  let order: string[] = []
  let calls = 0
  let shelves: unknown[] = []
  shelved.use({
    name: 'shelf',
    resources: { Shelf: () => ({ number: ++calls }) },
    rules: [
      {
        phase: 'effect',
        match: '*book, #Shelf',
        produce: { book: { status: 'sold' } },
        run: ({ Shelf }) => {
          shelves.push(Shelf)
          order.push('sell')
        },
      },
      {
        phase: 'effect',
        match: '*book, book.status=stocked, #Shelf',
        run: ({ Shelf }) => {
          shelves.push(Shelf)
          order.push('stocked')
        },
      },
    ],
    hooks: {
      effect: (b) =>
        after(held(shelved), (stored) => {
          order.push('hook')
          assertEquals(comp(stored, 'book').status, 'sold')
          return b
        }),
    },
  })
  test('effect rules share a frozen view and resources, before hooks', async () => {
    let applying = shelved.apply([{
      entity: { eid: 'b1' },
      book: { pages: 412 },
    }])
    assertEquals(isPromise(applying), adapter == 'd1')
    let out = await applying
    assertEquals(order, ['sell', 'stocked', 'hook'])
    assertEquals(calls, 1)
    assert(shelves[0] === shelves[1])
    assertEquals(comp(out[0], 'book'), { pages: 412, status: 'sold' })
  })

  let failureSeen: string[] = []
  let failureErrors: unknown[] = []
  let broken = (run: Rule['run']): Rule => ({
    phase: 'effect',
    match: '*book',
    run,
  })
  let syncFailure = new Error('sync'), asyncFailure = new Error('async')
  let failing = graph({
    storage: await store(shelfWords),
    vocab: shelfWords,
    report: (e, at) => failureErrors.push([String(e), at]),
    plugins: [{
      name: 'shelf',
      rules: [
        broken(() => {
          throw syncFailure
        }),
        broken(() => Promise.reject(asyncFailure)),
        broken(() => ({ doc: { title: 'outside the write set' } })),
        { phase: 'effect', match: '*book, #Missing' },
        broken(() => void failureSeen.push('rule')),
      ],
      hooks: {
        effect: (b) => (failureSeen.push('hook'), b),
        audit: (b) => (failureSeen.push('audit'), b),
      },
    }],
  })

  test('each failing effect rule is reported and later observers still run', async () => {
    let one = failing, seen = failureSeen, errors = failureErrors
    let out = await one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }])
    assertEquals(comp(out[0], 'book'), { pages: 412 })
    assertEquals(comp(await held(one), 'book'), { pages: 412 })
    assertEquals(seen, ['rule', 'hook'])
    assertEquals(errors.length, 4)
    for (let [, at] of errors as [string, unknown][]) {
      assertEquals(at, { phase: 'effect', plugin: 'shelf' })
    }
  })

  test('effect rules do not observe checks or refused writes', async () => {
    let seen: string[] = []
    let one = graph({
      storage: await store(),
      vocab: books,
      plugins: [{
        name: 'shelf',
        rules: [{
          phase: 'effect',
          match: '*book',
          run: () => void seen.push('rule'),
        }],
      }],
    })
    let bundles = [{ entity: { eid: 'b1' }, book: { pages: 412 } }]
    await one.apply(bundles, { check: true })
    one.use({
      name: 'closed',
      hooks: {
        precondition: () => {
          throw new Error('closed')
        },
      },
    })
    await throws(() => one.apply(bundles), 'closed')
    assertEquals(seen, [])
    assertEquals(await held(one), undefined)
  })

  // A graph holding b1 that counts the entity reads its storage answers, and
  // what an unrelated edit read before any rule was installed; then a checked
  // effect rule about bookmarks, counting its runs.
  let shelf = async () => {
    let base = await store()
    let count = { reads: 0, observed: 0, ordinary: 0 }
    let one = graph({
      vocab: books,
      storage: {
        ...base,
        get: (eids, names) => {
          if (eids.length) count.reads++
          return base.get(eids, names)
        },
        tx: (body) =>
          base.tx((tx) =>
            body({
              ...tx,
              get: (eids, names) => {
                if (eids.length) count.reads++
                return tx.get(eids, names)
              },
            })
          ),
      },
    })
    await one.apply([{
      entity: { eid: 'b1' },
      book: { pages: 412 },
      doc: { title: 'Dune' },
    }])
    count.reads = 0
    await one.apply([{ entity: { eid: 'b1' }, doc: { title: 'First edit' } }])
    count.ordinary = count.reads
    one.use({
      name: 'shelf',
      rules: [{
        phase: 'effect',
        match: '.book, *bookmark',
        run: () => {
          count.observed++
        },
      }],
    })
    count.reads = 0
    return { one, count }
  }

  let unrelated = await shelf()
  test('unrelated edits do not load stored views for checked effect rules', async () => {
    let { one, count } = unrelated
    await one.apply([{ entity: { eid: 'b1' }, doc: { title: 'Second edit' } }])
    assertEquals(count.reads, count.ordinary)
    assertEquals(count.observed, 0)
  })

  let related = await shelf()
  test('a checked effect rule observes a write it matches', async () => {
    let { one, count } = related
    await one.apply([{ entity: { eid: 'b1' }, bookmark: { of: 'b1' } }])
    assertEquals(count.observed, 1)
  })
})
