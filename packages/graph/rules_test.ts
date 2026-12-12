// Rules through a whole `apply()`: what a produce-only rule writes, that a
// gate makes a rule fire once ever, that a rule which writes outside the write
// set it declared refuses the batch instead of writing, and what the `#Name`
// resources of a tick are — one instant, read-only, and provided or refused.

import { clock, throws } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { isPromise } from '@yaks/fp'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { Refused } from './admit.ts'
import { graph } from './graph.ts'
import type { Bundle } from './bundle.ts'
import type { Phase, Plugin } from './plugin.ts'
import { fire, type Rule, stands } from './rules.ts'
import { books, comp, graphTests } from './testing.ts'

let held = async (one: ReturnType<typeof graph>, eid: string) =>
  (await one.get([eid]))[0]

// A rule that writes its own page count and says when it ran.
let paging = (name: string, pages: number, called: string[]): Plugin => ({
  name,
  rules: [{
    phase: 'precondition',
    match: '*book',
    produce: { book: { pages } },
    run: () => void called.push(name),
  }],
})
await graphTests(async ({ test, store, adapter }) => {
  let answered = (out: Bundle[] | Promise<Bundle[]>) => {
    if (adapter != 'd1') assert(!isPromise(out))
    return out
  }

  let g = async (plugins: Plugin[] = []) =>
    graph({ storage: await store(), vocab: books, plugins })

  let write = (one: ReturnType<typeof graph>) =>
    answered(one.apply([{ entity: { eid: 'b1' }, book: { pages: 33 } }]))

  let twins: string[] = []
  let first = await g([paging('first', 11, twins)])
  let second = await g([paging('second', 22, twins)])
  test('fresh rules sharing a match keep their callbacks and writes', async () => {
    await write(first)
    await write(second)
    assertEquals(comp(await held(first, 'b1'), 'book').pages, 11)
    assertEquals(comp(await held(second, 'b1'), 'book').pages, 22)
    assertEquals(twins, ['first', 'second'])
  })

  // A graph whose rule has run once on `*book`, then had its match set to
  // `match` and run on that too: what it called.
  let rematched = async (match: string) => {
    let called: string[] = []
    let plugin = paging('changed', 11, called)
    let one = await g([plugin])
    await write(one)
    plugin.rules![0].match = match
    await write(one)
    return { one, rule: plugin.rules![0], called }
  }

  let changed = await rematched('*book')
  test('a warmed rule observes its match changed', async () => {
    let { one, rule, called } = changed
    rule.match = '.review, *book'
    await write(one)
    assertEquals(comp(await held(one, 'b1'), 'book').pages, 33)
    assertEquals(called, ['changed', 'changed'])
  })

  let back = await rematched('.review, *book')
  test('a warmed rule observes its match changed back', async () => {
    let { one, rule, called } = back
    rule.match = '*book'
    await write(one)
    assertEquals(comp(await held(one, 'b1'), 'book').pages, 11)
    assertEquals(called, ['changed', 'changed'])
  })

  for (let count of [1, 2]) {
    test(`warmed admission refreshes relative-time rules (${count} rows)`, async () => {
      let vocab = loadVocab([{
        $defs: {
          due: {
            component: true,
            type: 'object',
            properties: { at: { type: 'string', format: 'date-time' } },
          },
        },
      }])
      let now = Date.parse('2026-10-03T12:00:00Z')
      let time = clock(now)
      let make = async () =>
        graph({
          vocab,
          storage: await store(vocab),
          clock: time,
          plugins: [{
            name: 'deadline',
            admission: () => true,
            rules: [{
              phase: 'precondition',
              match: '.due.at<now, *due',
              run: () => {
                throw new Refused('deadline passed')
              },
            }],
          }],
        })
      let input = Array.from({ length: count }, (_, i) => ({
        entity: { eid: `due-${i}` },
        due: { at: new Date(now + 60_000).toISOString() },
      }))
      let warmed = await make()
      let fresh = await make()
      assertEquals(
        await answered(warmed.admit(input)),
        await answered(fresh.admit(input)),
      )
      await time.advance(120_000)
      for (let one of [await make(), warmed]) {
        assert(
          await throws(() => one.admit(input), 'deadline passed') instanceof
            Refused,
        )
      }
    })
  }

  test('a produce-only rule writes its template into what it matched', async () => {
    let one = await g([{
      name: 'shelf',
      rules: [{
        name: 'shelve',
        phase: 'precondition',
        // `*book` is the presence too: a rule writes what it matched
        match: '*book',
        produce: { book: { shelved: true } },
      }],
    }])
    await answered(one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune' }, book: { pages: 412 } },
      { entity: { eid: 'p1' }, doc: { title: 'Chilton' } },
    ]))
    assertEquals(comp(await held(one, 'b1'), 'book'), {
      pages: 412,
      shelved: true,
    })
    // the bundle that never wore `book` was never matched
    assertEquals((await held(one, 'p1')).book, undefined)
  })

  test('required components belong to the same frozen entity, including stored state', async () => {
    let rule: Rule = {
      phase: 'precondition',
      match: '*book, *review',
      produce: { book: { pages: 99 } },
    }
    let stored: Bundle = {
      entity: { eid: 'b1' },
      book: { pages: 10 },
      review: { stars: 4 },
    }
    let storage = await store()
    let run = (bundles: Bundle[], of?: (eid: string) => Bundle | undefined) =>
      answered(storage.tx((tx) =>
        fire([rule], {
          vocab: books,
          tx,
          phase: 'precondition',
          bundles,
          resources: {},
          of,
        })
      ))
    let missing: Bundle[] = [{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }]
    assertEquals(await run(missing), missing)
    let split: Bundle[] = [
      { entity: { eid: 'b1' }, book: {} },
      { entity: { eid: 'b2' }, review: {} },
    ]
    assertEquals(await run(split), split)
    assertEquals(await run(missing, () => stored), [...missing, {
      entity: stored.entity,
      book: { pages: 99 },
    }])
    let removed: Bundle[] = [{ entity: stored.entity, book: null }]
    assertEquals(await run(removed, () => stored), removed)
    rule.match = '*book, #Missing'
    await throws(() => run(missing), 'nothing provides')
  })

  test('ensures and gates can supply the component a mutable rule writes', async () => {
    let storage = await store()
    let run = (match: string, bundle: Bundle) =>
      answered(storage.tx((tx) =>
        fire([{
          phase: 'precondition',
          match,
          run: (b) => ({
            book: { pages: (b.book as { pages?: number }).pages ?? 99 },
          }),
        }], {
          vocab: books,
          tx,
          phase: 'precondition',
          bundles: [bundle],
          resources: {},
        })
      ))
    let absent: Bundle = { entity: { eid: 'b1' }, doc: { title: 'Dune' } }
    let present: Bundle = { entity: absent.entity, book: { pages: 10 } }
    for (let match of ['+book, *book', '+!book, *book']) {
      assertEquals(await run(match, absent), [absent, {
        entity: absent.entity,
        book: { pages: 99 },
      }])
    }
    assertEquals(await run('+book, *book', present), [present, {
      entity: present.entity,
      book: { pages: 10 },
    }])
    assertEquals(await run('+!book, *book', present), [present])
  })

  test('a gate makes a rule fire once, across applies', async () => {
    let fired: string[] = []
    let one = await g([{
      name: 'once',
      rules: [{
        name: 'greet',
        phase: 'stamp',
        match: '.book, +!bookmark',
        run: (bound) => void fired.push(String(bound.entity.eid)),
      }],
    }])
    await answered(one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }]))
    assertEquals(fired, ['b1'])
    // the gate is written, so the second batch does not match at all
    assertEquals(comp(await held(one, 'b1'), 'bookmark'), {})
    await answered(one.apply([{ entity: { eid: 'b1' }, book: { pages: 500 } }]))
    assertEquals(fired, ['b1'])
  })

  test('a rule writing outside its *write set refuses the batch', async () => {
    let one = await g([{
      name: 'sloppy',
      rules: [{
        name: 'stray',
        phase: 'stamp',
        match: '*doc',
        produce: { book: { status: 'sold' } },
      }],
    }])
    await throws(
      () =>
        one.apply([
          {
            entity: { eid: 'b1' },
            doc: { title: 'Dune' },
            book: { pages: 412 },
          },
        ]),
      'write set',
    )
    // refused inside the transaction, so nothing landed
    assertEquals(await held(one, 'b1'), undefined)
  })

  test('#Now is one instant for every rule in one apply', async () => {
    let seen: string[] = []
    let clock = (phase: Phase): Rule => ({
      name: `clock at ${phase}`,
      phase,
      match: '.book, #Now',
      run: ({ Now }) => void seen.push(Now.at),
    })
    let one = await g([{
      name: 'clocks',
      rules: [clock('precondition'), clock('stamp')],
    }])
    await answered(one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }]))
    assertEquals(seen.length, 2)
    assertEquals(new Set(seen).size, 1)
  })

  test('a rule writing a resource refuses the batch', async () => {
    let one = await g([{
      name: 'clockwork',
      rules: [{
        name: 'reset',
        phase: 'stamp',
        match: '*book, #Now',
        produce: { Now: { at: 'yesterday' } },
      }],
    }])
    await throws(
      () => one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }]),
      'read-only',
    )
  })

  // A resource is not vocabulary, so naming one nobody provides is a mistake
  // where naming an unknown component is inert — and it is one before the match,
  // not only where a rule would have fired.
  test('a rule naming a resource nobody provides is refused', async () => {
    let one = await g([{
      name: 'weathered',
      rules: [{
        name: 'rain',
        phase: 'stamp',
        match: '.book, #Weather',
        run: () => ({ book: { status: 'sold' } }),
      }],
    }])
    await throws(
      () => one.apply([{ entity: { eid: 'p1' }, doc: { title: 'Chilton' } }]),
      'nothing provides',
    )
  })

  // A written resource is the value it stands for, and one standing for nothing
  // writes nothing — which is why the trash mark needs no `by` if there is no
  // actor to name.
  // A resource is bound for `run`, never for the match: the grammar's values are
  // values, so `created.at<Now.at` would compare against the literal text. It is
  // refused rather than answered wrong.
  test('a match comparing against a resource is refused', async () => {
    let one = await g([{
      name: 'stale',
      rules: [{
        name: 'expired',
        phase: 'stamp',
        match: '*book, created.at<Now.at, #Now',
        run: () => ({ book: { status: 'sold' } }),
      }],
    }])
    await throws(
      () => one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }]),
      'compares against #Now',
    )
  })

  test('a plugin provides a resource, capitalized', async () => {
    let shop = (name: string): Plugin => ({
      name: 'shop',
      resources: { [name]: () => stands({ n: 3 }), Nobody: () => stands({}) },
      rules: [{
        name: 'aisled',
        phase: 'stamp',
        match: `*book, #${name}, #Nobody`,
        run: ({ Aisle, Nobody }) => ({
          book: { pages: Aisle, status: Nobody },
        }),
      }],
    })
    let one = await g([shop('Aisle')])
    await answered(one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }]))
    assertEquals(comp(await held(one, 'b1'), 'book'), { pages: 3 })
    // a lowercase name is a component's, so it cannot be a resource's
    await throws(
      async () =>
        (await g([shop('aisle')])).apply([{
          entity: { eid: 'b1' },
          book: { pages: 1 },
        }]),
      'capitalized',
    )
  })

  // A rule declaring components this graph has never heard of is inert: that is
  // how the core's own stamps ride along in a vocabulary with no `created`.
  test('a rule about an unknown component is inert', async () => {
    let one = await g([{
      name: 'elsewhere',
      rules: [{
        phase: 'stamp',
        match: '.book, +!nonesuch',
        run: () => ({ book: { status: 'sold' } }),
      }],
    }])
    let out = await answered(
      one.apply([{ entity: { eid: 'b1' }, book: { pages: 412 } }]),
    )
    assertEquals(comp(out.find((b) => b.book), 'book'), { pages: 412 })
  })

  for (let ast of [false, true]) {
    test(`changed rule matches replace warmed predicates (${ast})`, async () => {
      let query = '.book.pages>10 *book'
      let rule: Rule = {
        phase: 'precondition',
        match: ast ? structuredClone(parse(query)) : query,
        produce: { book: { shelved: true } },
      }
      let one = await g([{ name: 'shelf', rules: [rule] }])
      let input = (eid: string) => [{ entity: { eid }, book: { pages: 20 } }]
      assertEquals((await answered(one.admit(input('b1'))))[0].book, {
        pages: 20,
        shelved: true,
      })
      query = '.book.pages<10 *book'
      if (typeof rule.match == 'string') rule.match = query
      else Object.assign(rule.match, parse(query))
      assertEquals((await answered(one.admit(input('b2'))))[0].book, {
        pages: 20,
      })
    })
  }

  test('single-row and split-patch rules share frozen references, writers and resources', async () => {
    let rules: Rule[] = [{
      phase: 'precondition',
      match: '.book.publisher.doc.title=New, *book, #Now',
      run: (b) => ({
        book: {
          pages: (b.book as { pages: number }).pages + 1,
          shelved: b.$actor?.by == 'ada',
        },
      }),
    }, {
      phase: 'precondition',
      match: '.book.pages=25, !bookmark, +!bookmark, #Now',
      run: (b) => ({ bookmark: { of: b.entity.eid } }),
    }]
    let stored: Bundle = {
      entity: { eid: 'b1' },
      doc: { title: 'Old' },
      book: { pages: 10, publisher: 'b1' },
    }
    let one: Bundle = {
      entity: stored.entity,
      doc: { title: 'New' },
      book: { pages: 25 },
      $actor: { by: 'ada' },
    }
    let storage = await store()
    for (
      let bundles of [[one], [{
        entity: one.entity,
        doc: one.doc,
        $actor: one.$actor,
      }, { entity: one.entity, book: one.book }]]
    ) {
      let resources = 0
      let out = await answered(storage.tx((tx) =>
        fire(rules, {
          phase: 'precondition',
          bundles,
          vocab: books,
          tx,
          of: () => stored,
          resources: {
            Now: () => (resources++, stands({ at: 'one instant' })),
          },
        })
      ))
      assertEquals(out.slice(bundles.length), [{
        entity: one.entity,
        book: { pages: 26, shelved: true },
      }, { entity: one.entity, bookmark: { of: 'b1' } }])
      assertEquals(resources, 1)
      assertEquals(stored.doc, { title: 'Old' })
      assertEquals(stored.book, { pages: 10, publisher: 'b1' })
    }
  })
})
