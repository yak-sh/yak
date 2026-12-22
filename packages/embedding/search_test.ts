// A phrase searches by meaning and returns a short piece of the text that was
// embedded, even when that text does not contain the phrase.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  among,
  col,
  type Expr,
  fn,
  render,
  select,
  table,
  val,
} from '@yaks/sql'
import { fields } from './fields.ts'
import { excerpt, meaning } from './search.ts'
import { embedder, shop, stocked } from './testing.ts'

test('new words find ranked source excerpts, bounded by the limit', async () => {
  let db = await stocked()
  let hits = await meaning(
    db,
    fields(shop),
    embedder,
    'a burglar leaves home and meets a dragon',
    { limit: 2 },
  )
  assertEquals(hits.length, 2)
  assert(hits.some((h) => h.entity == 'book-1'))
  assert(hits[0].similarity >= hits[1].similarity)
  assert(hits.find((h) => h.entity == 'book-1')!.excerpt.includes(
    'A burglar leaves home',
  ))
  assert(hits.every((h) => !h.excerpt.includes('\x01')))
})

test('a screen narrows meaning search before ranking and limiting', async () => {
  let db = await stocked()
  let within = render(select({
    cols: [col('id')],
    from: table('entity'),
    where: among(col('eid'), [val('book-3'), val('review-4')]),
  }))
  let hits = await meaning(db, fields(shop), embedder, 'dragon', {
    screen: () => within,
    limit: 1,
  })
  assertEquals(hits.map((h) => h.entity), ['review-4'])
})

test('an excerpt reads the configured, resolved source', async () => {
  let db = await stocked()
  let only = fields(shop, (p) => p.prop == 'blurb')
    .map((f) => ({
      ...f,
      text: (stored: Expr) => fn('upper', stored),
    }))
  let within = render(select({
    cols: [col('id')],
    from: table('entity'),
    where: among(col('eid'), [val('book-1')]),
  }))
  let [hit] = await meaning(db, only, embedder, 'burglar dragon', {
    screen: () => within,
    limit: 1,
  })
  assertEquals(hit.entity, 'book-1')
  assert(hit.excerpt.startsWith('A BURGLAR LEAVES HOME'))
  assert(!hit.excerpt.includes('THE HOBBIT'))
})

test('blank words do not ask the embedder', async () => {
  let db = await stocked()
  let no = {
    model: embedder.model,
    embed: (_: string): Float32Array => {
      throw Error('asked to embed blank words')
    },
  }
  assertEquals(await meaning(db, fields(shop), no, '   '), [])
})

test('an excerpt keeps a short, single line from long text', () => {
  let said = excerpt(`  first\n  ${'more words '.repeat(100)}`)
  assert(said.startsWith('first more words'))
  assert(said.endsWith('…'))
  assert(said.length < 200)
  assert(!said.includes('\n'))
})

test('excerpts preserve whitespace, word boundaries and an exact length', () => {
  for (
    let [text, size, want] of [
      ['  one\n two\tthree ', 7, 'one…'],
      ['  one\n two\t ', 7, 'one two'],
      ['   ', 4, ''],
      ['abcdefghij', 4, 'abcd…'],
      ['\u00a0one\u2003two\nthree', 8, 'one two…'],
      ['1234567' + ' '.repeat(200) + '8', 7, '1234567…'],
      ['1234567' + ' '.repeat(200), 7, '1234567'],
    ] as [string, number, string][]
  ) assertEquals(excerpt(text, size), want)
})

test('a search that shows no excerpt ranks the same and reads no source text', async () => {
  let db = await stocked()
  let read: unknown[] = []
  let heard: typeof db = {
    ...db,
    query: (s) => {
      let rows = db.query(s)
      read.push(...rows.flatMap((r) => Object.values(r)))
      return rows
    },
  }
  let words = 'a burglar leaves home and meets a dragon'
  let ask = (excerpts?: boolean) =>
    meaning(heard, fields(shop), embedder, words, { limit: 2, excerpts })
  let told = () =>
    read.some((v) => typeof v == 'string' && v.includes('burglar'))
  let bare = await ask(false)
  assert(!told())
  let full = await ask()
  assert(told())
  assertEquals(bare, full.map((h) => ({ ...h, excerpt: '' })))
})
