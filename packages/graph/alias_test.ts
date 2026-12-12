// Aliases: the batch names an entity, the graph names the id. These hold the
// two ways an id is picked (fresh, or derived from the content), the rewriting
// of every reference to it, and the refusals — a dangling alias, and a knot of
// aliases that name each other.

import { assert, assertEquals, assertRejects } from '@std/assert'
import { loadVocab } from '@yaks/vocab'
import { graph } from './graph.ts'
import { Refused } from './admit.ts'
import { identityEid } from './identity.ts'
import { sha256 } from './sha256.ts'
import { books, comp, graphTests } from './testing.ts'

// A predictable mint, so a test can say which id came out.
let ids = () => {
  let n = 0
  return () => `id-${++n}`
}

await graphTests(({ test, store }) => {
  let g = async (mint = ids()) =>
    graph({ storage: await store(), vocab: books, mint, plugins: [] })

  test('an alias becomes a fresh id, and the return says which', async () => {
    let one = await g()
    let out = await one.apply([
      { entity: { eid: '$dune' }, doc: { title: 'Dune' } },
    ])
    let named = out.find((b) => b.$alias == '$dune')!
    assertEquals(named.entity.eid, 'id-1')
    let [stored] = await one.get(['id-1'])
    assertEquals(comp(stored, 'doc').title, 'Dune')
  })

  test('every reference to the alias points at the same entity', async () => {
    let one = await g()
    await one.apply([
      { entity: { eid: '$dune' }, book: { pages: 412 } },
      { entity: { eid: 'r1' }, review: { stars: 5, book: '$dune' } },
      { entity: { eid: '$dune' }, doc: { title: 'Dune' } }, // same entity again
    ])
    let [r] = await one.get(['r1'])
    assertEquals(comp(r, 'review').book, 'id-1') // one id for both bundles
    let [d] = await one.get(['id-1'])
    assertEquals(comp(d, 'doc').title, 'Dune')
    assertEquals(comp(d, 'book').pages, 412)
  })

  test('acyclic aliases mint in reference order for replay', async () => {
    let [child, parent] = await (await g()).apply([
      { entity: { eid: '$child' }, bookmark: { of: '$parent' } },
      { entity: { eid: '$parent' }, doc: { title: 'Dune' } },
    ])
    assertEquals([child.entity.eid, parent.entity.eid], ['id-2', 'id-1'])
    assertEquals(comp(child, 'bookmark').of, parent.entity.eid)
  })

  test('a content-addressed component names its own entity', async () => {
    // A plugin says how its component is named; here a bookmark is the sentence
    // "this points at that", so two writers stating it land on one entity.
    let one = graph({
      storage: await store(),
      vocab: books,
      mint: ids(),
      plugins: [{
        name: 'bookmarks',
        derive: { bookmark: (c) => sha256(`bookmark:${c.of}`) },
      }],
    })
    let out = await one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune' } },
      { entity: { eid: '$mark' }, bookmark: { of: 'b1' } },
    ])
    let mark = out.find((b) => b.$alias == '$mark')!
    assertEquals(mark.entity.eid, sha256('bookmark:b1'))
    // said again, in another batch, it is the same entity — not a second one
    let again = await one.apply([
      { entity: { eid: '$mark' }, bookmark: { of: 'b1' } },
    ])
    assertEquals(
      again.find((b) => b.$alias == '$mark')!.entity.eid,
      mark.entity.eid,
    )
  })

  test('a derived id sees the aliases under it already resolved', async () => {
    let one = graph({
      storage: await store(),
      vocab: books,
      mint: ids(),
      plugins: [{
        name: 'bookmarks',
        derive: { bookmark: (c) => `mark:${c.of}` },
      }],
    })
    let out = await one.apply([
      { entity: { eid: '$dune' }, doc: { title: 'Dune' } },
      { entity: { eid: '$mark' }, bookmark: { of: '$dune' } },
    ])
    assertEquals(out.find((b) => b.$alias == '$mark')!.entity.eid, 'mark:id-1')
  })

  test('an alias nothing in the batch mints is refused', async () => {
    let one = await g()
    await assertRejects(
      async () =>
        await one.apply([
          { entity: { eid: 'r1' }, review: { stars: 5, book: '$nowhere' } },
        ]),
      Refused,
      '$nowhere',
    )
  })

  test('two ordinary aliases can refer to each other in one write', async () => {
    let one = await g()
    let [request, call] = await one.apply([
      { entity: { eid: '$req' }, bookmark: { of: '$call' } },
      { entity: { eid: '$call' }, bookmark: { of: '$req' } },
    ])
    assertEquals([request.$alias, call.$alias], ['$req', '$call'])
    let stored = await one.get([request.entity.eid, call.entity.eid])
    assertEquals(stored.map((b) => comp(b, 'bookmark').of), [
      call.entity.eid,
      request.entity.eid,
    ])
  })

  test('a reference outside a declared identity can point back to its alias', async () => {
    let vocab = loadVocab({
      $defs: {
        request: {
          component: true,
          properties: {
            key: { type: 'string', identity: true },
            call: { type: 'string', ref: 'entity' },
          },
        },
        call: {
          component: true,
          properties: {
            source: { type: 'string', ref: 'entity', identity: true },
          },
        },
      },
    })
    let one = graph({
      storage: await store(vocab),
      vocab,
      mint: ids(),
      plugins: [],
    })
    let [request, call] = await one.apply([
      { entity: { eid: '$req' }, request: { key: 'quote', call: '$call' } },
      { entity: { eid: '$call' }, call: { source: '$req' } },
    ])
    assertEquals(request.entity.eid, identityEid('request', ['quote']))
    assertEquals(call.entity.eid, identityEid('call', [request.entity.eid]))
    assertEquals(comp(request, 'request').call, call.entity.eid)
    assertEquals(comp(call, 'call').source, request.entity.eid)
  })

  test('an alias cycle reports its dependency order and how to break it', async () => {
    let one = graph({
      storage: await store(),
      vocab: books,
      mint: ids(),
      plugins: [{ name: 'marks', derive: { bookmark: (c) => `mark:${c.of}` } }],
    })
    let error = await assertRejects(
      async () =>
        await one.apply([
          { entity: { eid: '$waiting' }, bookmark: { of: '$a' } },
          { entity: { eid: '$c' }, bookmark: { of: '$a' } },
          { entity: { eid: '$a' }, bookmark: { of: '$b' } },
          { entity: { eid: '$b' }, bookmark: { of: '$c' } },
        ]),
      Refused,
      '$a → $b → $c → $a',
    )
    assert(!error.message.includes('$waiting'))
    assert(error.message.includes('<existing eid>'))
  })

  test('an ordinary alias can refer to itself', async () => {
    let one = await g()
    let [named] = await one.apply([
      { entity: { eid: '$self' }, bookmark: { of: '$self' } },
    ])
    assertEquals(comp(named, 'bookmark').of, named.entity.eid)
  })

  test('an alias whose id depends on itself reports a one-entity cycle', async () => {
    let one = graph({
      storage: await store(),
      vocab: books,
      mint: ids(),
      plugins: [{ name: 'marks', derive: { bookmark: (c) => `mark:${c.of}` } }],
    })
    await assertRejects(
      async () =>
        await one.apply([
          { entity: { eid: '$wa3' }, bookmark: { of: '$wa3' } },
        ]),
      Refused,
      '$wa3 → $wa3',
    )
  })

  test('an alias blocked by a missing alias reports the missing target', async () => {
    let one = graph({
      storage: await store(),
      vocab: books,
      mint: ids(),
      plugins: [{ name: 'marks', derive: { bookmark: (c) => `mark:${c.of}` } }],
    })
    await assertRejects(
      async () =>
        await one.apply([
          { entity: { eid: '$a' }, bookmark: { of: '$b' } },
          { entity: { eid: '$b' }, bookmark: { of: '$nowhere' } },
        ]),
      Refused,
      '$b references $nowhere, which this batch does not create',
    )
  })

  test('a batch with no alias is left exactly alone', async () => {
    let one = await g()
    let out = await one.apply([
      { entity: { eid: 'b1' }, doc: { title: 'Dune' } },
    ])
    assert(out.every((b) => b.$alias == null))
    assertEquals(out[0].entity.eid, 'b1')
  })
})
