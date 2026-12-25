// What a home leaving its space hands the apps that borrow its words: each
// word to its first borrower, the next borrower using it there, and a word
// its own declaration lost recovered from the release that borrowed it.
import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import type { VocabDoc } from '@yaks/vocab'
import { handed, manifest, rehome, repairManifest } from './manifest.ts'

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

test('a rule is read as declared, without the markers of a component', () => {
  let waters = {
    rule: true,
    description: 'A plant whose wake has fired is watered',
    match: '.plant, .fired, +!watered',
  }
  let read = (rule: Record<string, unknown>) =>
    manifest({ $defs: { note, waters: rule } }).$defs!
  assertEquals(read(waters).waters, waters)
  assertEquals(read(waters).note.component, true)
  // A release kept from before rules were told apart marks each a component.
  assertEquals(
    read({
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      ...waters,
    }).waters,
    waters,
  )
  let ordered = { ...waters, before: ['feeds'] }
  assertEquals(read(ordered).waters, ordered)
})

test('a repair takes component declarations and nothing else', () => {
  let words = { $defs: { bread: { properties: { name: { type: 'string' } } } } }
  assertEquals(JSON.parse(repairManifest(JSON.stringify(words))), words)
  let tool = { $defs: { bread: { ...words.$defs.bread, tool: true } } }
  for (
    let source of [
      '{',
      '{}',
      JSON.stringify({ ...words, kinds: {} }),
      JSON.stringify(tool),
    ]
  ) assertThrows(() => repairManifest(source))
})
