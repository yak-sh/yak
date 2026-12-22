// Relevance orders remain ordinary pageable orders through the query door.
import { assertEquals, assertNotEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { search } from './compile.ts'
import { fields } from './fields.ts'
import { shelf, shop } from './testing.ts'

let db = shelf(), extension = search(fields(shop), db)
let ask = (line: string) =>
  db.query(compile(parse(line), shop, {
    extend: [extension],
  })).map((r) => r.eid)
let all = ask('dragon .order=search')
let compiled = (line: string) =>
  compile(parse(line), shop, { extend: [extension] })
let first = compiled('dragon .order=search .limit=1')
let next = compiled(`dragon .order=search .after=${all[0]}`)
let reverse = [...all].reverse()
let down = compiled('dragon .order=-search')
let previous = compiled(`dragon .order=-search .after=${reverse[0]}`)
let ids = (q: typeof first) => db.query(q).map((r) => r.eid)
test('a text ranking pages through its ordinary eid cursor', () => {
  assertEquals(ids(first), all.slice(0, 1))
  assertEquals(ids(next), all.slice(1))
})
test('a text ranking reverses and pages in that direction', () => {
  assertEquals(ids(down), reverse)
  assertEquals(ids(previous), reverse.slice(1))
})
// Composed without a connection, a search selects newest first.
let unranked = db.query(compile(parse('dragon'), shop, {
  extend: [search(fields(shop))],
})).map((r) => r.eid)
let window = compiled('dragon .limit=3')
let grouped = compiled('(dragon) .limit=3')
test('a window of words with no order answers best match first', () => {
  assertEquals(ids(window), all)
  assertNotEquals(unranked, all)
})
test('grouping conjunctive words preserves the ranked page', () =>
  assertEquals(ids(grouped), all))
// Rows holding every word come first whichever arm the words stand in, so a
// page the ranking fills is the start of the whole order, and one it leaves
// short goes on to rows holding only some of them.
for (
  let line of [
    '(dragon|world)',
    '(dragon world|hobbit)',
    '(.book.price<15 dragon|.book.price>15 dragon)',
    'dragon (world|home)',
  ]
) {
  test(`a page of ${line} is the start of its ranked order`, () => {
    let whole = ask(`${line} .order=search`)
    assertNotEquals(whole, [])
    for (let n = 1; n <= whole.length + 1; n++) {
      assertEquals(ask(`${line} .limit=${n}`), whole.slice(0, n), `${n}`)
    }
  })
}
