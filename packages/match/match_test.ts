/// <reference lib="deno.ns" />
// The door, over the bookshop corpus: what each shape of query selects, in
// what order, and what it refuses.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertFalse, assertThrows } from '@std/assert'
import { Unsupported } from '@yaks/sql'
import { Unknown } from '@yaks/vocab'
import {
  absent,
  and,
  eq,
  list,
  ne,
  parse,
  pred,
  present,
  range,
} from '@yaks/query'
import { filter, matcher } from './match.ts'
import { index } from './read.ts'
import { bundles, NOW, shop } from './testing.ts'
import { spineDoc } from '@yaks/kernel'
import { archetypeDoc } from '@yaks/archetype'
import { loadVocab } from '@yaks/vocab'

let sel = (q: string): string[] =>
  matcher(q, shop, { now: NOW })(bundles).map((b) => b.entity.eid)

test('structured equality keeps literal punctuation distinct from lists and ranges', () => {
  let rows = ['a,b', 'a..b', 'a', 'b'].map((title, i) => ({
    entity: { eid: `literal-${i}` },
    doc: { title },
  }))
  let select = (q: ReturnType<typeof and>) =>
    matcher(q, shop)(rows).map((b) => b.entity.eid)
  for (
    let [value, expected] of [
      ['a,b', ['literal-0']],
      ['a..b', ['literal-1']],
      [list('a,b', 'a'), ['literal-0', 'literal-2']],
      [range('a', 'b'), ['literal-0', 'literal-1', 'literal-2', 'literal-3']],
    ] as const
  ) assertEquals(select(and(eq('doc.title', value))), [...expected])
  assertEquals(select(and(ne('doc.title', 'a,b'))), [
    'literal-1',
    'literal-2',
    'literal-3',
  ])
  assertEquals(matcher('.doc.title=a,b', shop)(rows).map((b) => b.entity.eid), [
    'literal-2',
    'literal-3',
  ])
})

test('identity and reference filters retain literal operands', () => {
  let rows = ['part,one', 'part..two', 'part'].flatMap((eid, i) => [
    { entity: { eid }, doc: { title: eid } },
    { entity: { eid: `ref-${i}` }, book: { author: eid } },
  ])
  let select = (field: string, value: Parameters<typeof eq>[1]) =>
    matcher(and(eq(field, value)), shop)(rows).map((b) => b.entity.eid).sort()
  for (
    let [value, ids, refs] of [
      ['part,one', ['part,one'], ['ref-0']],
      ['part..two', ['part..two'], ['ref-1']],
      [list('part,one', 'part'), ['part', 'part,one'], ['ref-0', 'ref-2']],
    ] as const
  ) {
    assertEquals(select('entity.eid', value), [...ids])
    assertEquals(select('book.author', value), [...refs])
  }
  assertEquals(select('book.author.doc.title', 'part,one'), ['ref-0'])
})

test('a list containing empty text matches an empty value, not an absent property', () => {
  let rows = [
    { entity: { eid: 'empty' }, doc: { title: '' } },
    { entity: { eid: 'named' }, doc: { title: 'Ada' } },
    { entity: { eid: 'unset' }, doc: {} },
    { entity: { eid: 'absent' } },
  ]
  for (let value of [list('', 'Ada'), list('')]) {
    assertEquals(
      matcher(and(eq('doc.title', value)), shop)(rows).map((b) => b.entity.eid),
      value.items.length == 1 ? ['empty'] : ['empty', 'named'],
    )
  }
})

let spined = loadVocab([spineDoc, archetypeDoc])
test('spine reference equality compares archetypes rather than owner identity', () => {
  let shape = '11111111-1111-4111-8111-111111111111'
  let rows = [
    { entity: { eid: '', archetype: shape } },
    { entity: { eid: 'yak', archetype: shape } },
    { entity: { eid: shape }, archetype: { tables: 'entity' } },
  ]
  assertEquals(
    matcher(and(eq('entity.archetype', list('', 'yak'))), spined)(rows),
    [],
  )
  assertEquals(
    matcher(and(eq('entity.archetype', shape)), spined)(rows).map((b) =>
      b.entity.eid
    ),
    ['', 'yak'],
  )
})

test('a scalar filter selects, and an absent property is a value', () => {
  assertEquals(sel('.book.price>=12'), ['b1', 'b2'])
  assertEquals(sel('.book.status=shelved,sold'), ['b1', 'b2', 'b4'])
  // every entity with no released stamp, book or not
  assertEquals(sel('!book.released'), [
    'a1',
    'a2',
    'b4',
    'r1',
    'r2',
    'r3',
    'm1',
    'd1',
    't1',
    'q1',
    'q2',
  ])
  assertEquals(sel('.book.available=1'), ['b1', 'b3', 'b4'])
})

test('a component is worn or it is not', () => {
  assertEquals(sel('.review'), ['r1', 'r2', 'r3'])
  assertEquals(sel('.member'), ['m1'])
  // a tag — no properties at all, so wearing it is the whole fact
  assertEquals(sel('.signed'), ['b4'])
  assertEquals(sel('.signed~='), ['b4'])
  assertFalse(sel('!signed').includes('b4'))
  assert(sel('!signed').includes('b1'))
})

test('an unordered indexed query needs only its candidate rows', () => {
  let among = index(bundles)
  let signed = new Map(
    bundles.filter((b) => b.signed).map((b) => [b.entity.eid, b]),
  )
  assertEquals(
    matcher('.signed', shop)({
      ...among,
      get list(): typeof bundles {
        throw new Error('whole rows unavailable')
      },
      wearing: () => signed,
    }).map((b) => b.entity.eid),
    ['b4'],
  )
})

test('presence reads plugin components without a declared schema', () => {
  let e = { entity: { eid: 'i1' }, doc: { title: 'Invoice' }, invoice: {} }
  let hit = filter(
    and(pred('doc', '!', null), pred('invoice', '!', null)),
    shop,
  )
  assert(hit(e))
  assertFalse(hit({ ...e, invoice: null }))
  assertFalse(hit({ entity: e.entity, doc: e.doc }))
  assertFalse(filter('.missing', shop)(e))
  assert(filter('.entity', shop)(e))
  assert(filter('.entity.eid', shop)(e))
  assert(filter('.doc.title', shop)(e))
  assertFalse(filter('.doc.title', shop)({ ...e, doc: {} }))
  assertThrows(() => filter('.invoice=1', shop), Error, 'no component called')
})

test('a property named alone is refused with the forms that name it', () => {
  for (let q of ['.price>=12', '.title', '!released', '.order=price']) {
    assertThrows(() => matcher(q, shop), Unknown, 'try `.', q)
  }
  assertThrows(
    () => matcher('.price>=12', shop),
    Unknown,
    '.price is a property, not a component — try `.book.price`',
  )
  // the eid alone is the spine's, the one every entity has
  assertEquals(sel('.eid=b1'), ['b1'])
})

test('a name alone is the component, never the property beside it', () => {
  // `book` is both a component and review's reference property: alone it is
  // the component, and the property is named with its own.
  assertEquals(sel('.book'), ['b1', 'b2', 'b3', 'b4'])
  assertEquals(sel('.review.book=b1'), ['r1', 'r2'])
  assertEquals(sel('.review.book'), ['r1', 'r2', 'r3'])
  // Its absence names the component too: the reviews lack it, the books don't.
  assertEquals(sel('!book').filter((e) => /^[br]\d$/.test(e)), [
    'r1',
    'r2',
    'r3',
  ])
})

test('the kind scope names the most specific kind', () => {
  assertEquals(sel('.kind=book'), ['b1', 'b2', 'b3', 'b4'])
  assertEquals(sel('.kind=books'), ['b1', 'b2', 'b3', 'b4'])
  // a decision component without a task makes no decision: q2 is a doc
  assertEquals(sel('.kind=doc'), ['a1', 'a2', 'd1', 'q2'])
  assertEquals(sel('.kind=member'), ['m1'])
  // a kind of two components names what has both, before the kind of one
  assertEquals(sel('.kind=decision'), ['q1'])
  assertEquals(sel('.kind=task'), ['t1'])
})

test('a reference is followed through the set it was given', () => {
  assertEquals(sel('.book.author=a1'), ['b1', 'b4'])
  assertEquals(sel('.book.author.doc.title~=vale'), ['b1', 'b4'])
  assertEquals(sel('.book.author.doc.body~=manuals'), ['b2'])
  assertEquals(sel('.book.author.member'), [])
})

test('a reverse hop reads the children pointing back', () => {
  assertEquals(sel('.reviews'), ['b1', 'b2'])
  assertEquals(sel('.reviews>=2'), ['b1'])
  assertEquals(sel('.reviews.review.stars=5'), ['b1'])
  assertEquals(sel('.books'), ['a1', 'a2'])
})

test('a property named like a reverse association stays a property', () => {
  let counted = loadVocab({
    $defs: {
      tally: { component: true, properties: { reviews: { type: 'number' } } },
      review: {
        component: true,
        properties: { book: { type: 'string', ref: 'entity' } },
      },
    },
  })
  let rows = [0, 1].map((reviews) => ({
    entity: { eid: `t${reviews}` },
    tally: { reviews },
  }))
  assertEquals(
    matcher('.tally.reviews=0', counted)(rows).map((b) => b.entity.eid),
    ['t0'],
  )
})

test('.refs= gathers the backlinks of an entity', () => {
  assertEquals(sel('.refs=a1'), ['b1', 'b4'])
  assertEquals(sel('.refs=b1'), ['r1', 'r2'])
})

test('a bare word matches by whole word, not by substring', () => {
  assertEquals(sel('fables'), ['a1', 'b4'])
  assertEquals(sel('cat*'), ['b3'])
  assertEquals(sel('cat'), [])
  assertEquals(sel('"winter journey"'), ['b1'])
  assertEquals(sel(''), [])
})

test('an ordering sorts, with absent values first', () => {
  assertEquals(sel('.kind=book&.order=book.price'), ['b3', 'b4', 'b1', 'b2'])
  assertEquals(sel('.kind=book&.order=-book.price'), ['b2', 'b1', 'b4', 'b3'])
  assertEquals(sel('.kind=book&.order=book.released'), ['b4', 'b2', 'b3', 'b1'])
  assertEquals(sel('.kind=book&.order=-book.released'), [
    'b1',
    'b3',
    'b2',
    'b4',
  ])
})

test('.order[last] puts absent values last either way, and pages to them', () => {
  let last = (q: string) => sel(`.kind=book&.order[last]=${q}`).join(' ')
  assertEquals(last('book.released'), 'b2 b3 b1 b4')
  assertEquals(last('-book.released'), 'b1 b3 b2 b4')
  // past the last dated book (b1) is the undated one, and past it nothing
  assertEquals(last('book.released&.after=b1'), 'b4')
  assertEquals(last('book.released&.after=b4'), '')
})

test('a window with no order pages newest first', () => {
  assertEquals(sel('.kind=book&.limit=2'), ['b4', 'b3'])
  assertEquals(sel('.kind=book&.after=5'), ['b2', 'b1'])
})

test('a window pages WITHIN the order it was asked for', () => {
  assertEquals(sel('.kind=book&.order=book.price&.limit=2'), ['b3', 'b4'])
  // the cursor names an entity, and paging continues from its place in the
  // order — b4 is the second cheapest, so the next page is the two dearest
  assertEquals(sel('.kind=book&.order=book.price&.limit=2&.after=6'), [
    'b1',
    'b2',
  ])
  assertEquals(sel('.kind=book&.order=book.price&.limit=2&.after=b4'), [
    'b1',
    'b2',
  ])
  assertEquals(sel('.kind=book&.order=-book.price&.after=4'), [
    'b1',
    'b4',
    'b3',
  ])
  // an anchor no entity has is the first page again
  assertEquals(sel('.kind=book&.order=book.price&.limit=2&.after=99'), [
    'b3',
    'b4',
  ])
  // an anchor outside the selection still names a place in the order (r3 has
  // no price, and absent values sort first)
  assertEquals(sel('.kind=book&.order=book.price&.after=9'), [
    'b3',
    'b4',
    'b1',
    'b2',
  ])
})

test('an eid cursor pages entities without human numbers', () => {
  let bare = bundles.map((b) => ({ ...b, entity: { eid: b.entity.eid } }))
  let read = (q: string) => matcher(q, shop)(bare).map((b) => b.entity.eid)
  assertEquals(read('.kind=book&.limit=2'), ['b4', 'b3'])
  assertEquals(read('.kind=book&.limit=2&.after=b3'), ['b2', 'b1'])
})

test('a time phrase answers for the moment each run is asked at', () => {
  let today = (now: number) =>
    matcher('.book.released=today', shop, { now })(bundles).map((b) =>
      b.entity.eid
    )
  assertEquals(today(NOW), ['b1'])
  assertEquals(today(NOW - 864e5), ['b3'])
  assertEquals(today(NOW), ['b1'])
})

test('a query compiles once across moments unless a time phrase reads the clock', () => {
  let price = parse('.book.price>=12'), today = parse('.book.released=today')
  assert(filter(price, shop, { now: NOW }) === filter(price, shop, { now: 1 }))
  assert(filter(today, shop, { now: NOW }) !== filter(today, shop, { now: 1 }))
})

test('a deleted entity is never selected', () => {
  assertEquals(sel('.review.stars=1'), [])
  assertEquals(sel('.review.stars'), ['r1', 'r2', 'r3'])
})

test('the filter door judges one bundle at a time', () => {
  let cheap = filter('.book.price<10', shop)
  assert(cheap(bundles.find((b) => b.entity.eid == 'b4')!))
  assertFalse(cheap(bundles.find((b) => b.entity.eid == 'b1')!))
  // a question about another entity is answered from the set it is given
  let byVale = filter('.book.author.doc.title~=vale', shop)
  let b1 = bundles.find((b) => b.entity.eid == 'b1')!
  assertFalse(byVale(b1))
  assert(byVale(b1, bundles))
})

test('what it cannot answer exactly, it declines', () => {
  for (let q of ['.near=b1', '.count', '.distinct=book.status']) {
    let e = assertThrows(() => matcher(q, shop), Unsupported) as Unsupported
    assertEquals(e.by, '@yaks/match', q)
  }
  // the rule sigils: a component to add, a gate, a write set, a resource and a
  // variable are instructions to a rule engine, not questions about a bundle,
  // so they decline here rather than quietly matching everything
  for (let q of ['+book', '+!book', '*book', '#book', '$b']) {
    let e = assertThrows(() => matcher(q, shop), Unsupported) as Unsupported
    assertEquals(e.by, '@yaks/match', q)
  }
  // a reverse hop that is neither a count nor a child filter
  assertThrows(() => matcher('.reviews~=deep', shop), Unsupported)
  // a path whose root is no reference
  assertThrows(() => matcher('.book.price.doc.title=x', shop), Unsupported)
  // and a property the vocabulary does not declare is a routing error, as ever
  assertThrows(() => matcher('.nonesuch=1', shop), Error, 'no component called')
})

test('reverse NONE and a builder child conjunction keep quantifier semantics', () => {
  assertEquals(sel('.reviews!.review.stars=5').includes('b1'), false)
  assertEquals(sel('.reviews!.review.stars=5').includes('b4'), true)
  let ast = and({
    ...present('reviews'),
    where: and(eq('review.stars', 5), present('review')),
  })
  assertEquals(matcher(ast, shop)(bundles).map((b) => b.entity.eid), ['b1'])
  assertEquals(
    matcher(and(absent('book')), shop)(bundles).some((b) =>
      b.entity.eid == 'b1'
    ),
    false,
  )
})
