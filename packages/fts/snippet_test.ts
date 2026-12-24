// Excerpts stay bounded even when an indexed row is a transcript or raw artifact.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { as, col, fn, insert, lit, op, select, table, val } from '@yaks/sql'
import { find } from './search.ts'
import { fields } from './fields.ts'
import { cut, finder } from './snippet.ts'
import { CLOSE, excerpt, OPEN } from './term.ts'
import { entity, shelf, shop, stashed } from './testing.ts'

let db = shelf(), text = fields(shop)
let prose = 'padding '.repeat(10_000)
for (
  let [id, title, blurb] of [
    [
      5,
      'Large transcript',
      `${prose}Namespace docs check README type check doc-only fails Deno namespace ${prose}`,
    ],
    [6, 'Unicode transcript', `${prose}𝓐lpha Café Über ${prose}`],
    [7, 'Late transcript', `${'padding '.repeat(150_000)} lateword`],
  ] as const
) {
  entity(db, id, `book-${id}`)
  db.query(insert('book', { entity: id, title, blurb, price: 1 }))
}
let away = shelf(stashed)

// Preparation is outside the timed cases, including each ranking statement.
find(db, text, 'namespace docs check README type check doc-only fails Deno')
find(db, text, '𝓐lpha')
find(db, text, 'lateword')

test('a large hit keeps its rank and a bounded term-centered marked excerpt', () => {
  let [hit] = find(
    db,
    text,
    'namespace docs check README type check doc-only fails Deno',
  )
  assertEquals(hit.entity, 'book-5')
  assert(hit.snippet.includes(`${OPEN}Namespace${CLOSE} ${OPEN}docs${CLOSE}`))
  assert(hit.snippet.length < 200)
})
test('supplementary characters do not split the highlighted phrase', () => {
  let [hit] = find(db, text, '𝓐lpha')
  assert(hit.snippet.includes(`${OPEN}𝓐lpha${CLOSE}`), hit.snippet)
})
test('a diacritic-folded match and a match past the preview still return bounded text', () => {
  for (let words of ['cafe', 'lateword']) {
    let [hit] = find(db, text, words)
    assert(hit.snippet.length > 0 && hit.snippet.length < 200)
    assert(!hit.snippet.includes(`${OPEN}${CLOSE}`))
  }
})
test('external-content excerpts read through the declared resolved text source', () => {
  assert(
    find(away, text, 'burglar')[0].snippet.includes(`${OPEN}burglar${CLOSE}`),
  )
})

test('both ranking plans preserve rank, ties, names and excerpts', () => {
  for (let words of ['dragon', 'the hobbit', 'namespace docs check README']) {
    for (let limit of [1, 2, 20]) {
      assertEquals(
        find(db, text, words, { limit, plan: 'sort' }),
        find(db, text, words, { limit, plan: 'index' }),
      )
    }
  }
})

// The excerpt read in memory is the one FTS5 cuts from its index.
let peer = shelf()
let prosed = [
  'A dragon slept. The burglar met dragons there, and the dragon woke.',
  'One. Two: burglar three four five six seven eight nine ten eleven twelve.',
  'dragon '.repeat(12) + 'then at last a burglar, a cook and a dragon',
  'Error: a burglar-dragon got slower: burglar by dragon beside many more words',
  'Café burglar, CAFE dragon; the café at 5.5 and beyond it all the same again',
]
prosed.forEach((blurb, i) => {
  entity(peer, 20 + i, `book-${20 + i}`)
  peer.query(insert('book', { entity: 20 + i, title: 'T', blurb, price: 1 }))
})
test('an excerpt is the one FTS5 snippet() cuts', () => {
  for (
    let words of ['burglar dragon', 'dragon', 'cafe burglar', '"the dragon"']
  ) {
    let match = excerpt(words)
    for (let size of [4, 10]) {
      let rows = peer.query(select({
        cols: [
          as(col('rowid'), 'id'),
          as(
            fn(
              'snippet',
              col('book_fts'),
              lit(-1),
              lit(OPEN),
              lit(CLOSE),
              lit('…'),
              lit(size),
            ),
            'said',
          ),
        ],
        from: table('book_fts'),
        where: op('match', col('book_fts'), val(match)),
      })).filter((r) => Number(r.id) >= 20)
      assert(rows.length)
      assertEquals(
        rows.map((r) =>
          cut(
            [{ text: 'T' }, { text: prosed[Number(r.id) - 20] }],
            finder(match),
            size,
          )
        ),
        rows.map((r) => String(r.said)),
      )
    }
  }
})
