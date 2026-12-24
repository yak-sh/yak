// Ranked hits with marked snippets.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parse } from '@yaks/query'
import { compile, insert, screen as screenOf } from '@yaks/sql'
import { fields } from './fields.ts'
import { search } from './compile.ts'
import { find, hits, RARE } from './search.ts'
import { CLOSE, OPEN } from './term.ts'
import { entity, shelf, shop } from './testing.ts'

let text = fields(shop)

test('hits come back closest first, one row per entity', () => {
  let found = find(shelf(), text, 'dragon')
  assertEquals(found.length, 3)
  assertEquals(new Set(found.map((h) => h.entity)).size, 3)
  assert(found[0].rank <= found[1].rank)
})

test('a snippet marks each hit with control characters, never markup', () => {
  let [first] = find(shelf(), text, 'burglar')
  assert(first.snippet.includes(`${OPEN}burglar${CLOSE}`), first.snippet)
  assert(!first.snippet.includes('<'), first.snippet)
})

test('the snippet comes from whichever property matched', () => {
  let [review] = find(shelf(), text, 'chapters')
  assertEquals(review.entity, 'review-4')
  assert(review.snippet.includes(`${OPEN}chapters${CLOSE}`), review.snippet)
})

test('a screen narrows the hits to what the filters allow', () => {
  let db = shelf()
  let screen = screenOf(parse('dragon .book.price<15'), shop, {
    extend: [search(text)],
  })
  assertEquals(
    find(db, text, 'dragon', { screen: screen ?? undefined })
      .map((h) => h.entity),
    ['book-1'],
  )
})

test('the limit bounds the answer', () => {
  assertEquals(find(shelf(), text, 'dragon', { limit: 1 }).length, 1)
})

test('a deleted entity is not a hit', () => {
  let db = shelf()
  db.query(insert('tombstone', { entity: 1, deleted_at: '2026-01-01' }))
  assertEquals(
    find(db, text, 'dragon').map((h) => h.entity),
    ['book-2', 'review-4'],
  )
})

test('words are terms, so they need not be adjacent or in order', () => {
  let db = shelf()
  assertEquals(find(db, text, 'burglar dragon')[0].entity, 'book-1')
  // The same words as a phrase say the stronger thing, and find nothing.
  assertEquals(find(db, text, '"burglar dragon"'), [])
  assertEquals(
    find(db, text, '"leaves home"').map((h) => h.entity),
    ['book-1'],
  )
})

test('a word reaches the longer word it starts', () => {
  assertEquals(
    find(shelf(), text, 'burgl').map((h) => h.entity),
    ['book-1'],
  )
})

test('a phrase outranks separated and partial matches before the page is cut', () => {
  let db = shelf()
  for (
    let [i, title] of [
      'Read all updates from the people in this space',
      'All the updates',
      'Updates',
    ].entries()
  ) {
    entity(db, i + 5, `book-${i + 5}`)
    db.query(insert('book', { entity: i + 5, title, price: 1 }))
  }
  let ids = (q: string) => find(db, text, q).map((h) => h.entity)
  assertEquals(ids('all updates'), ['book-5', 'book-6', 'book-7'])
  assertEquals(ids('"all updates"'), ['book-5'])
  assertEquals(ids('"all updates" people'), ['book-5'])
  assertEquals(ids('"update"'), [])
  let first = compile(parse('all updates .limit=1'), shop, {
    extend: [search(text, db)],
  })
  assertEquals(db.query(first).map((r) => r.eid), ['book-5'])
})

let lifecycle = shelf()
for (
  let [id, title] of [
    [5, 'Aster is being sunsetted following an acquisition'],
    [6, 'Birch is being sunsetted following an acquisition'],
    [7, 'Aster release notes'],
  ] as const
) {
  entity(lifecycle, id, `book-${id}`)
  lifecycle.query(insert('book', { entity: id, title, price: 1 }))
}

test('ranked text search finds alternate lifecycle wording with the named subject', () => {
  for (let words of ['Aster end of life', 'Aster end-of-life EOL']) {
    let matches = find(lifecycle, text, words)
    assertEquals(matches[0].entity, 'book-5')
    assert(!matches.some((h) => h.entity == 'book-6'))
    assert(matches[0].snippet.includes(`${OPEN}sunsetted${CLOSE}`))
  }
  assert(
    !find(lifecycle, text, 'Aster "end of life"')
      .some((h) => h.snippet.includes(`${OPEN}sunsetted${CLOSE}`)),
  )
})

test('a one-letter word matches exactly unless explicitly starred', () => {
  let db = shelf()
  entity(db, 5, 'book-5')
  db.query(insert('book', {
    entity: 5,
    title: 'Amethyst',
    blurb: 'Azure air',
    price: 5,
  }))
  assert(!find(db, text, 'a').some((h) => h.entity == 'book-5'))
  assert(find(db, text, 'a*').some((h) => h.entity == 'book-5'))
})

test('distinctive words of a search are marked in the snippet', () => {
  let [book] = find(shelf(), text, 'burglar dragon')
  assert(book.snippet.includes(`${OPEN}burglar${CLOSE}`), book.snippet)
  assert(book.snippet.includes(`${OPEN}dragon${CLOSE}`), book.snippet)
})

test('a search that cannot be asked finds nothing', () => {
  assertEquals(hits(shelf(), text, '  '), null)
  assertEquals(hits(shelf(), [], 'dragon'), null)
  assertEquals(find(shelf(), text, ''), [])
})

test('common words are searched for but not highlighted', () => {
  let db = shelf()
  // The book has no "with", but holds both distinctive words.
  let [book] = find(db, text, 'a burglar with a dragon')
  assertEquals(book.entity, 'book-1')
  assert(!book.snippet.includes(`${OPEN}with${CLOSE}`), book.snippet)
  let [hit] = find(db, text, 'a burglar and a dragon')
  assert(hit.snippet.includes(`${OPEN}burglar${CLOSE}`), hit.snippet)
  assert(hit.snippet.includes(`${OPEN}dragon${CLOSE}`), hit.snippet)
  assert(!hit.snippet.includes(`${OPEN}a${CLOSE}`), hit.snippet)
  assert(!hit.snippet.includes(`${OPEN}and${CLOSE}`), hit.snippet)
  let [common] = find(db, text, 'a and')
  assert(common.snippet.includes(OPEN), common.snippet)
  let [phrase] = find(db, text, '"a burglar leaves"')
  assert(
    phrase.snippet.includes(`${OPEN}A burglar leaves${CLOSE}`),
    phrase.snippet,
  )
})

// Books called by the word, among one that says it more often.
let named = shelf()
for (
  let [id, title, blurb] of [
    [5, 'Dragon', 'Wings over a valley.'],
    [6, 'Dragon riders and dragon eggs', 'Dragon after dragon.'],
    [7, 'The Hobbit, read and The Hobbit, seen', 'The hobbit again.'],
  ] as const
) {
  entity(named, id, `book-${id}`)
  named.query(insert('book', { entity: id, title, blurb, price: 1 }))
}

test('the entity a search names comes first, whatever its case', () => {
  assertEquals(find(named, text, 'DRAGON')[0].entity, 'book-5')
})

test('a phrase names an entity as a word does', () => {
  assertEquals(find(named, text, '"the hobbit"')[0].entity, 'book-1')
})

let byName = compile(parse('dragon .order=search'), shop, {
  extend: [search(text, named)],
})
test('a query ranked by search puts the entity it names first', () => {
  assertEquals(named.query(byName)[0].eid, 'book-5')
})

// Books alike but for their age, beneath one that says the word more often.
let alike = shelf()
for (let id of [5, 6, 7, 8, 9, 10]) {
  entity(alike, id, `book-${id}`)
  let title = id == 10 ? 'Wyvern wyvern lore' : 'Wyvern lore'
  alike.query(insert('book', { entity: id, title, blurb: 'Old.', price: 1 }))
}
let found = (q: string, limit: number) =>
  find(alike, text, q, { limit }).map((h) => h.entity)
let read = (q: string) =>
  alike.query(compile(parse(q), shop, { extend: [search(text, alike)] }))
    .map((r) => r.eid)

test('equal matches go newest first, past the edge of a page too', () => {
  let books = (...ids: number[]) => ids.map((id) => `book-${id}`)
  assertEquals(found('wyvern', 2), books(10, 9))
  assertEquals(found('wyvern', 3), books(10, 9, 8))
  assertEquals(found('wyvern', 6), books(10, 9, 8, 7, 6, 5))
})

test('a page of a search is the start of its whole ranking', () => {
  let whole = read('wyvern .order=search')
  for (let n of [2, 7]) {
    assertEquals(read(`wyvern .limit=${n}`), whole.slice(0, n))
  }
  assertEquals(read('lore wyvern .book.price=1 .limit=2'), whole.slice(0, 2))
})

// A search of many words no row holds all of: the rows holding most of them
// come first, each marked where it holds them.
let most = shelf()
for (
  let [id, title, blurb] of [
    [5, 'Dragon dragon dragon', 'Dragons.'],
    [6, 'A cook and a dragon', 'The burglar cooks for it.'],
  ] as const
) {
  entity(most, id, `book-${id}`)
  most.query(insert('book', { entity: id, title, blurb, price: 1 }))
}

test('a search of many words answers the rows holding most of them first', () => {
  let found = find(most, text, 'my burglar dragon cook bachelor')
  assertEquals(found.slice(0, 2).map((h) => h.entity), ['book-6', 'book-1'])
  assertEquals(found.length, 6)
  assert(found[0].snippet.includes(`${OPEN}dragon${CLOSE}`), found[0].snippet)
  assertEquals(find(most, text, 'burglar dragon', { limit: 1 }).length, 1)
  assertEquals(find(most, text, 'griffin bachelor'), [])
})

test('a CPU sort finds the hits and snippets index-order pages do', () => {
  let db = shelf()
  for (
    let words of [
      'dragon',
      'drag',
      'burglar chapters',
      'dragon lore',
      'my cook dragon',
    ]
  ) {
    assertEquals(
      find(db, text, words, { plan: 'sort' }),
      find(db, text, words, { plan: 'index' }),
    )
  }
})

// A word more than RARE rows hold finds none of a many-word search's partial
// matches itself: ranking every row it is in is what ran past 10 s on the
// box's transcripts. It still orders the rows the rarer words find.
test('a word most rows hold widens no search of many words', () => {
  let db = shelf()
  let common = Array.from({ length: RARE + 1 }, (_, i) => 100 + i)
  for (let id of common) entity(db, id, `common-${id}`)
  db.query(insert(
    'book',
    ...common.map((entity) => ({
      entity,
      title: 'Plain',
      blurb: 'Another wyvern.',
      price: 1,
    })),
  ))
  entity(db, 99, 'griffin')
  db.query(insert('book', {
    entity: 99,
    title: 'Griffin',
    blurb: 'A wyvern meets a griffin.',
    price: 1,
  }))
  let found = find(db, text, 'griffin wyvern basilisk', { plan: 'sort' })
  assertEquals(found.map((h) => h.entity), ['griffin'])
  assertEquals(find(db, text, 'wyvern basilisk'), [])
  assertEquals(find(db, text, 'wyvern', { limit: 3 }).length, 3)
})

// A CPU sort ranks before it asks which rows are live, so its best rows can all
// be refused: the page is then filled from the matches past them.
test('a page fills past best matches that are deleted', () => {
  let db = shelf()
  let ids = Array.from({ length: 12 }, (_, i) => 100 + i)
  for (let id of ids) entity(db, id, `lore-${id}`)
  db.query(insert(
    'book',
    ...ids.map((entity) => ({
      entity,
      title: entity < 110 ? 'Basilisk basilisk' : 'A basilisk among others',
      blurb: 'Old.',
      price: 1,
    })),
  ))
  let page = () =>
    find(db, text, 'basilisk', { plan: 'sort', limit: 2 }).map((h) => h.entity)
  let gone = (...ids: number[]) =>
    db.query(insert(
      'tombstone',
      ...ids.map((entity) => ({ entity, deleted_at: '2026-01-01' })),
    ))
  assertEquals(page(), ['lore-109', 'lore-108'])
  gone(109)
  assertEquals(page(), ['lore-108', 'lore-107'])
  gone(...ids.filter((id) => id < 109))
  assertEquals(page(), ['lore-111', 'lore-110'])
})

test('several rows of one name rank alike under either plan', () => {
  let db = shelf()
  for (let id of [5, 6, 7]) {
    entity(db, id, `book-${id}`)
    db.query(insert('book', {
      entity: id,
      title: 'Wyvern',
      blurb: id == 6 ? 'A wyvern, a wyvern.' : 'Old.',
      price: 1,
    }))
  }
  let found = (plan: 'sort' | 'index') => find(db, text, 'wyvern', { plan })
  assertEquals(found('sort').map((h) => h.entity)[0], 'book-6')
  assertEquals(found('sort'), found('index'))
})
