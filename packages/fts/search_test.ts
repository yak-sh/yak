// Ranked hits with marked snippets.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parse } from '@yaks/query'
import { compile, insert, screen as screenOf } from '@yaks/sql'
import { fields } from './fields.ts'
import { search } from './compile.ts'
import { find, hits } from './search.ts'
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
  assertEquals(
    find(db, text, 'burglar dragon').map((h) => h.entity),
    ['book-1'],
  )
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
    assertEquals(matches.map((h) => h.entity), ['book-5'])
    assert(matches[0].snippet.includes(`${OPEN}sunsetted${CLOSE}`))
  }
  assertEquals(find(lifecycle, text, 'Aster "end of life"'), [])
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

test('common words still narrow a search but are not highlighted', () => {
  let db = shelf()
  let [book] = find(db, text, 'a burglar with a dragon')
  // The book has no "with", even though it contains both distinctive words.
  assertEquals(book, undefined)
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

test('a CPU sort finds the hits and snippets index-order pages do', () => {
  let db = shelf()
  for (let words of ['dragon', 'drag', 'burglar chapters', 'dragon lore']) {
    assertEquals(
      find(db, text, words, { plan: 'sort' }),
      find(db, text, words, { plan: 'index' }),
    )
  }
})
