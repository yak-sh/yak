// Aliases: the batch names an entity, the graph names the id. These hold the
// two ways an id is picked (fresh, or derived from the content), the rewriting
// of every reference to it, and the refusals — a dangling alias, and a knot of
// aliases that name each other.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import { graph } from './graph.ts'
import type { Bundle } from './bundle.ts'
import { Refused } from './admit.ts'
import { sha256 } from './sha256.ts'
import { books, comp, memory } from './testing.ts'

// A predictable mint, so a test can say which id came out.
let ids = () => {
  let n = 0
  return () => `id-${++n}`
}

let g = (mint = ids()) =>
  graph({ storage: memory(), vocab: books, mint, plugins: [] })

test('an alias becomes a fresh id, and the return says which', () => {
  let one = g()
  let out = one.apply([
    { entity: { eid: '$dune' }, doc: { title: 'Dune' } },
  ]) as Bundle[]
  let named = out.find((b) => b.$alias == '$dune')!
  assertEquals(named.entity.eid, 'id-1')
  let [stored] = one.get(['id-1']) as Bundle[]
  assertEquals(comp(stored, 'doc').title, 'Dune')
})

test('every reference to the alias points at the same entity', () => {
  let one = g()
  one.apply([
    { entity: { eid: '$dune' }, book: { pages: 412 } },
    { entity: { eid: 'r1' }, review: { stars: 5, book: '$dune' } },
    { entity: { eid: '$dune' }, doc: { title: 'Dune' } }, // same entity again
  ])
  let [r] = one.get(['r1']) as Bundle[]
  assertEquals(comp(r, 'review').book, 'id-1') // one id for both bundles
  let [d] = one.get(['id-1']) as Bundle[]
  assertEquals(comp(d, 'doc').title, 'Dune')
  assertEquals(comp(d, 'book').pages, 412)
})

test('a content-addressed component names its own entity', () => {
  // A plugin says how its component is named; here a bookmark is the sentence
  // "this points at that", so two writers stating it land on one entity.
  let one = graph({
    storage: memory(),
    vocab: books,
    mint: ids(),
    plugins: [{
      name: 'bookmarks',
      derive: { bookmark: (c) => sha256(`bookmark:${c.of}`) },
    }],
  })
  let out = one.apply([
    { entity: { eid: 'b1' }, doc: { title: 'Dune' } },
    { entity: { eid: '$mark' }, bookmark: { of: 'b1' } },
  ]) as Bundle[]
  let mark = out.find((b) => b.$alias == '$mark')!
  assertEquals(mark.entity.eid, sha256('bookmark:b1'))
  // said again, in another batch, it is the same entity — not a second one
  let again = one.apply([
    { entity: { eid: '$mark' }, bookmark: { of: 'b1' } },
  ]) as Bundle[]
  assertEquals(
    again.find((b) => b.$alias == '$mark')!.entity.eid,
    mark.entity.eid,
  )
})

test('a derived id sees the aliases under it already resolved', () => {
  let one = graph({
    storage: memory(),
    vocab: books,
    mint: ids(),
    plugins: [{
      name: 'bookmarks',
      derive: { bookmark: (c) => `mark:${c.of}` },
    }],
  })
  let out = one.apply([
    { entity: { eid: '$dune' }, doc: { title: 'Dune' } },
    { entity: { eid: '$mark' }, bookmark: { of: '$dune' } },
  ]) as Bundle[]
  assertEquals(out.find((b) => b.$alias == '$mark')!.entity.eid, 'mark:id-1')
})

test('an alias nothing in the batch mints is refused', () => {
  let one = g()
  assertThrows(
    () =>
      one.apply([
        { entity: { eid: 'r1' }, review: { stars: 5, book: '$nowhere' } },
      ]),
    Refused,
    '$nowhere',
  )
})

test('an alias cycle reports its dependency order and how to break it', () => {
  let one = graph({
    storage: memory(),
    vocab: books,
    mint: ids(),
    plugins: [{ name: 'marks', derive: { bookmark: (c) => `mark:${c.of}` } }],
  })
  let error = assertThrows(
    () =>
      one.apply([
        { entity: { eid: '$waiting' }, bookmark: { of: '$a' } },
        { entity: { eid: '$c' }, bookmark: { of: '$a' } },
        { entity: { eid: '$a' }, bookmark: { of: '$b' } },
        { entity: { eid: '$b' }, bookmark: { of: '$c' } },
      ]),
    Refused,
    '$a → $b → $c → $a',
  )
  assert(!error.message.includes('$waiting'))
  assert(error.message.includes('mint one entity first'))
  assert(error.message.includes('reference it by eid'))
})

test('an alias that names itself reports a one-entity cycle', () => {
  let one = g()
  assertThrows(
    () =>
      one.apply([
        { entity: { eid: '$wa3' }, bookmark: { of: '$wa3' } },
      ]),
    Refused,
    '$wa3 → $wa3',
  )
})

test('an alias blocked by a missing alias reports the missing target', () => {
  let one = g()
  assertThrows(
    () =>
      one.apply([
        { entity: { eid: '$a' }, bookmark: { of: '$b' } },
        { entity: { eid: '$b' }, bookmark: { of: '$nowhere' } },
      ]),
    Refused,
    '$b references $nowhere, which this batch does not create',
  )
})

test('a batch with no alias is left exactly alone', () => {
  let one = g()
  let out = one.apply([
    { entity: { eid: 'b1' }, doc: { title: 'Dune' } },
  ]) as Bundle[]
  assert(out.every((b) => b.$alias == null))
  assertEquals(out[0].entity.eid, 'b1')
})
