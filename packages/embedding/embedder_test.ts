// The shipped embedder: same answer every time, shared words score high, and
// the hash names the model as well as the text.

import { clock, test } from '@yaks/testing'
import { assert, assertEquals, assertNotEquals } from '@std/assert'
import { hash, hashEmbedder, HEDGE, sharingText } from './embedder.ts'
import { cosine } from './vector.ts'

let e = hashEmbedder()
let vec = (t: string) => e.embed(t) as Float32Array

test('searches share one embedding for the same text and vector space', async () => {
  let share = sharingText('dragons')
  let asked: string[] = []
  let embed = (text: string) => (asked.push(text), vec(text))
  let first = share({ model: e.model, embed })
  let next = share({ model: e.model, embed })
  let other = share({ model: 'another-space', embed })
  let values = await Promise.all([
    first.embed('dragons'),
    next.embed('dragons'),
    next.embed('cooks'),
    other.embed('dragons'),
  ])
  assertEquals(values, ['dragons', 'dragons', 'cooks', 'dragons'].map(vec))
  assertEquals(asked.sort(), ['cooks', 'dragons', 'dragons'])
})

test('a shared embedding that stalls is asked for again, once for every search', async () => {
  let time = clock(), sent = 0
  let shared = sharingText('dragons', time)({
    model: e.model,
    embed: (text) => ++sent == 1 ? new Promise(() => {}) : vec(text),
  })
  let answers = Promise.all([shared.embed('dragons'), shared.embed('dragons')])
  await time.advance(HEDGE - 1)
  assertEquals(sent, 1)
  await time.advance(1)
  assertEquals(await answers, [vec('dragons'), vec('dragons')])
  assertEquals(sent, 2)
})

test('the same text always embeds to the same vector', () => {
  assertEquals([...vec('a burglar and a dragon')], [...vec(
    'a burglar and a dragon',
  )])
})

test('shared words are near, unshared words are not', () => {
  let dragon = vec('a burglar leaves home and meets a dragon')
  let flight = vec('a dragon meets a burglar who leaves home')
  let cook = vec('a cook writes what the nights are like')
  assert(cosine(dragon, flight) > 0.85, `${cosine(dragon, flight)}`)
  assert(cosine(dragon, cook) < 0.4, `${cosine(dragon, cook)}`)
})

test('a vector comes back at length 1 and in the named space', () => {
  let u = vec('dragons')
  assertEquals(u.length, 64)
  assert(Math.abs(Math.hypot(...u) - 1) < 1e-6)
  assertEquals(e.model, 'hash-64')
  assertEquals(hashEmbedder(32).model, 'hash-32')
})

test('text with no words embeds to nothing at all', () => {
  assertEquals([...vec('  ...  ')].filter((x) => x != 0), [])
})

test('the hash names the model too, so a model change invalidates', () => {
  assertEquals(hash('hash-64', 'dragons'), hash('hash-64', 'dragons'))
  assertNotEquals(hash('hash-64', 'dragons'), hash('hash-32', 'dragons'))
  assertNotEquals(hash('hash-64', 'dragons'), hash('hash-64', 'cooks'))
})
