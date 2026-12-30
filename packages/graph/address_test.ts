// The address door: an id a caller names — in a tool's arguments, a query, a
// write — becomes the eid it names through the plugins' `address`, and one a
// plugin recognised and nobody resolved is refused rather than minted as an
// entity of that literal name.

import { assertEquals, assertRejects } from '@std/assert'
import { graph } from './graph.ts'
import type { Plugin } from './plugin.ts'
import type { Storage } from './storage.ts'
import { after, each } from '@yaks/fp'
import { and, eq, line } from '@yaks/query/core'
import { Refused } from './admit.ts'
import { books, comp, graphTests } from './testing.ts'
import { ids } from '@yaks/id/graph'

// What @yaks/id is to a graph that numbers its entities: `B-7` is the book
// `dune`, and every other `B-` id is written its way and names nothing.
let numbered: Plugin = {
  name: 'numbered',
  address: (_tx, ids) =>
    new Map(
      ids.filter((id) => id.startsWith('B-'))
        .map((id) => [id, id == 'B-7' ? 'dune' : null]),
    ),
}

// A later plugin that knows `B-8` by name.
let named: Plugin = {
  name: 'named',
  address: (_tx, ids) =>
    new Map(ids.filter((id) => id == 'B-8').map((id) => [id, 'dune'])),
}

await graphTests(async ({ test, store, adapter }) => {
  let g = async (...plugins: Plugin[]) => {
    let one = graph({ storage: await store(), vocab: books, plugins })
    await one.apply([{ entity: { eid: 'dune' }, doc: { title: 'Dune' } }])
    return one
  }
  let get = async (one: Awaited<ReturnType<typeof g>>, eid: string) =>
    (await one.get([eid]))[0]

  test('an id that names nothing is refused, by name', async () => {
    await assertRejects(
      async () => (await g(numbered)).address(['dune', 'B-7', 'B-9', 'B-10']),
      Refused,
      'B-9 names nothing',
    )
    assertEquals(
      await (await g(numbered)).address(['dune', 'B-7']),
      new Map([['B-7', 'dune']]),
    )
  })

  test('a later plugin may resolve what an earlier one found nothing for', async () => {
    assertEquals(
      await (await g(numbered, named)).address(['B-8']),
      new Map([['B-8', 'dune']]),
    )
  })

  test('a write lands on the entity its ids name', async () => {
    let one = await g(numbered)
    await one.apply([
      { entity: { eid: 'B-7' }, book: { pages: 412 } },
      { entity: { eid: 'r1' }, review: { stars: 5, book: 'B-7' } },
    ])
    assertEquals(comp(await get(one, 'dune'), 'book').pages, 412)
    assertEquals(comp(await get(one, 'r1'), 'review').book, 'dune')
    assertEquals(await get(one, 'B-7'), undefined)
  })

  test('a write naming nothing is refused before anything is minted', async () => {
    let one = await g(numbered)
    await assertRejects(
      async () =>
        await one.apply([{ entity: { eid: 'B-9' }, doc: { title: 'x' } }]),
      Refused,
      'B-9 names nothing',
    )
    await assertRejects(
      async () =>
        await one.apply([{ entity: { eid: 'r2' }, review: { book: 'B-9' } }]),
      Refused,
    )
    assertEquals([await get(one, 'B-9'), await get(one, 'r2')], [
      undefined,
      undefined,
    ])
  })

  test('a read compares an id naming nothing as written', async () => {
    // What a reference stores need not be an id: a letter's `mail.reply_to`
    // keeps a Message-ID, and one may be written `B-9`.
    let storage = await store()
    await storage.tx((tx) =>
      tx.patch([{ entity: { eid: 'r9' }, review: { book: 'B-9' } }])
    )
    let one = graph({ storage, vocab: books, plugins: [numbered] })
    let [r9] = await one.read('.review.book=B-9')
    assertEquals(r9.entity.eid, 'r9')
    assertEquals(await one.read('.review.book=B-10'), [])
  })

  // A store that proves a revision, which every write moves, and a plugin that
  // hears every id and finds a `B-` id by the title an entity carries.
  let revised = async (): Promise<Storage> => {
    let base = await store(), at = 0
    return {
      ...base,
      revision: base.revision ?? (() => at),
      tx: (body, o) => after(base.tx(body, o), (out) => (at++, out)),
    }
  }
  let heard: string[] = []
  let titled: Plugin = {
    name: 'titled',
    address: (tx, ids) => {
      heard.push(...ids)
      return each(
        ids.filter((id) => id.startsWith('B-')),
        new Map<string, string | null>(),
        (found, id) =>
          after(
            tx.read(and(eq('doc.title', id))),
            ([b]) => found.set(id, b?.entity.eid ?? null),
          ),
      )
    },
  }

  test('an id is asked once while the store is unchanged, and again after a write', async () => {
    let one = graph({
      storage: await revised(),
      vocab: books,
      plugins: [titled],
    })
    await one.apply([{ entity: { eid: 'dune' }, doc: { title: 'B-7' } }])
    heard = []
    assertEquals(await one.address(['B-7', 'dune']), new Map([['B-7', 'dune']]))
    assertEquals(await one.address(['dune', 'B-7']), new Map([['B-7', 'dune']]))
    await assertRejects(
      async () => await one.address(['B-8']),
      Refused,
      'B-8 names nothing',
    )
    assertEquals(heard, ['B-7', 'dune', 'B-8'])
    await one.apply([{ entity: { eid: 'emma' }, doc: { title: 'B-8' } }])
    heard = []
    assertEquals(
      await one.address(['B-8', 'B-7']),
      new Map([['B-8', 'emma'], ['B-7', 'dune']]),
    )
    assertEquals(heard, ['B-8', 'B-7'])
  })

  // A handle as a person copies it: the hex after the `#`, which a shell takes
  // for a comment and a sentence drops. It is asked after every plugin (here
  // @yaks/id's, which knows numbers and `#` handles), about what none resolved.
  let session = 'e854bf7d-c0d0-469b-a5c8-557a2ce0dfe4'
  let digits = '55801474-7259-4ea7-9e58-1febbfd30fcd'
  let both = [
    '47e9678b-df12-4000-8000-000000000001',
    '47e9678b-df99-4000-8000-000000000002',
  ]
  let handles = async (...plugins: Plugin[]) => {
    let one = graph({
      storage: await store(books, { number: { doc: 'D' } }),
      vocab: books,
      plugins: [...plugins, ids(books)],
    })
    await one.apply([
      { entity: { eid: session }, doc: { title: 'a session' } },
      { entity: { eid: digits }, doc: {} },
      ...both.map((eid) => ({ entity: { eid }, book: {} })),
      // a title spelled as a handle, beside an entity whose eid starts so
      { entity: { eid: 'abcdef01-23' }, doc: {} },
      { entity: { eid: 'titled' }, doc: { title: 'abcdef0123' } },
      // an eid of exactly that spelling, beside a longer one
      { entity: { eid: 'c0ffee0123' }, doc: {} },
      { entity: { eid: 'c0ffee012345' }, doc: {} },
    ])
    return one
  }
  let knows = (said: string, eid: string): Plugin => ({
    name: 'knows',
    address: (_tx, ids) =>
      new Map(ids.filter((id) => id == said).map((id) => [id, eid])),
  })
  let plain = await handles()
  let known = await handles(
    knows('e854bf7dc0', 'dune'),
    knows('5580147472', 'dune'),
  )
  let resolves = async (said: string, to: string | undefined, one = plain) =>
    assertEquals((await one.address([said])).get(said), to)

  test('a handle without its #, from an eid’s first segment on, names its entity', async () => {
    await resolves('e854bf7dc0', session)
    await resolves('E854BF7DC0', session)
    await resolves('e854bf7dc0d0469ba5c8557a2ce0dfe4', session)
    // an eid's first segment, as an eid is most often quoted
    await resolves('e854bf7d', session)
    await resolves('c0ffee01234', 'c0ffee012345')
    // digits alone are a number first, and no entity carries this one
    await resolves('5580147472', digits)
    await resolves('#5580147472', digits)
  })

  test('one without its # never takes what something else names', async () => {
    await resolves(session, undefined)
    await resolves('e854bf7', undefined)
    await resolves('abcdef0123', undefined)
    await resolves('c0ffee0123', undefined)
    await resolves('ffffffffff', undefined)
    if (adapter != 'd1') await resolves('1', session)
    await resolves('e854bf7dc0', 'dune', known)
    await resolves('5580147472', 'dune', known)
    await assertRejects(
      async () => await plain.address(['8675309999']),
      Refused,
      '8675309999 names nothing',
    )
  })

  test('a handle several eids start with is refused, naming them', async () => {
    for (let said of ['47e9678bdf', '#47e9678bdf']) {
      await assertRejects(
        async () => await plain.address([said]),
        Refused,
        `${said} names 2 entities (${both.join(', ')}); give more of it`,
      )
    }
  })

  test('a handle several eids start with names the one of the kind asked for', async () => {
    let one = await handles()
    await one.apply([{ entity: { eid: both[1] }, doc: { title: 'Dune' } }])
    for (let said of ['47e9678bdf', '#47e9678bdf']) {
      assertEquals(
        await one.address([said], 'doc'),
        new Map([[said, both[1]]]),
      )
      // both are books, and neither is a review
      for (let kind of ['book', 'review', 'entity', undefined]) {
        await assertRejects(
          async () => await one.address([said], kind),
          Refused,
          `${said} names 2 entities`,
        )
      }
    }
  })

  // A deleted entity keeps its eid and number, so its id names it still, though
  // no query selects it.
  if (adapter != 'd1') {
    let buried = await handles()
    await buried.apply([{ entity: { eid: 'gone' }, doc: {} }])
    let grave = `D-${(await get(buried, 'gone')).entity.num}`
    await buried.apply([{ entity: { eid: 'gone' }, $delete: true }])
    test('a deleted entity’s number still names it', async () => {
      await resolves(grave, 'gone', buried)
      assertEquals(await buried.read(line`.entity.eid=${grave}`), [])
    })
  }

  test('a read and a write name the entity a bare handle does', async () => {
    await plain.apply([{
      entity: { eid: 'r9' },
      review: { book: '47e9678bdf12' },
    }])
    assertEquals(comp(await get(plain, 'r9'), 'review').book, both[0])
    assertEquals(
      (await plain.read('.review.book=47e9678bdf12')).map((b) => b.entity.eid),
      ['r9'],
    )
  })
})
