// What a home leaving its space hands the apps that borrow its words: each
// word to its first borrower, the next borrower using it there, and a word
// its own declaration lost recovered from the release that borrowed it.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { VocabDoc } from '@yaks/vocab'
import { handed, rehome } from './manifest.ts'

let marker = { component: true, properties: {} }
let note = { component: true, properties: { words: { type: 'string' } } }
let borrower = (slug: string, uses: Record<string, string>) => ({
  slug,
  vocab: { $defs: {} } as VocabDoc,
  uses,
})

test('a leaving home gives each word to its first borrower, and the next uses it there', () => {
  let [first, next] = rehome('home', { note }, [
    borrower('reader', { note: 'home' }),
    borrower('writer', { note: 'home', other: 'shelf' }),
  ])
  assertEquals([first.vocab.$defs, first.uses], [{ note }, {}])
  assertEquals([next.vocab.$defs, next.uses], [{}, {
    note: 'reader',
    other: 'shelf',
  }])
})

test("a word the home's declaration lost is recovered from its borrower's release", async () => {
  let users: { slug: string; uses: Record<string, string> }[] = [
    { slug: 'reader', uses: { marked_page: 'home' } },
    { slug: 'writer', uses: { marked_page: 'home', note: 'home' } },
  ]
  let asked: string[] = []
  let words = await handed('home', { note }, users, (user) => {
    asked.push(user.slug)
    return Promise.resolve({ $defs: { marked_page: marker } })
  })
  assertEquals(words, { note, marked_page: marker })
  // Read once, where the declaration was missing, and there for the next.
  assertEquals(asked, ['reader'])
  // A borrower whose release cannot be read hands nothing on.
  assertEquals(
    await handed('home', {}, users, () => Promise.resolve(null)),
    {},
  )
})
