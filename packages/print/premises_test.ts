import { assertRejects } from '@std/assert'
import { graph, mint } from '@yaks/graph'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { store } from '@yaks/store'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { type Embed, select } from './premises.ts'
import { printDoc } from './vocab.ts'

let vocab = loadVocab({
  $defs: { story_premise: printDoc.$defs!.story_premise },
})
let books = () => {
  let g = graph({ vocab, storage: ram(vocab) })
  g.install()
  return store({
    async fetch(path, init) {
      let q = new URL(path, 'https://books.example').searchParams.get('q')
      return Response.json(
        q
          ? await g.read(whole(q))
          : await g.apply(JSON.parse(String(init?.body)).entities),
      )
    },
  })
}

let ferry = 'A tugboat captain ferries a crossing guard to school.'
let echo = 'A school patrol officer travels aboard a towboat.'
let soup = 'A cook paints a portrait in hot soup.'
let related = 'A ship delivers a lunchbox to the docks.'
let chosen = 'A hedgehog runs a post office in a moon garden.'
let plots: Record<string, number[]> = {
  [ferry]: [1, 0, 0],
  [echo]: [9, 1, 0],
  [related]: [1, 2, 1],
  [soup]: [0, 1, 0],
  [chosen]: [0, 1, 0],
}
let embed: Embed = (texts) =>
  Promise.resolve(texts.map((text) => plots[text] ?? [0, 0, 1]))

let library = books()
await select(library, embed, { chosen: ferry })
test('the writer’s first fresh plot wins even when another is more distant', async () => {
  equal(await select(library, embed, { premises: [echo, related, soup] }), {
    premise: related,
  })
  equal(await select(library, embed, { premises: [echo, related] }), {
    retry: true,
  })
})

let newShelf = books()
test('a first book can already be too close to a sample', async () => {
  let premises = ['Glowing blossoms open under starlight.', chosen]
  equal(await select(newShelf, embed, { premises }), { retry: true })
  equal(await newShelf.query('.story_premise'), [])
})

let authored = books()
test('the author can ask for the same plot and the store remembers it once', async () => {
  equal(await select(authored, embed, { chosen }), { premise: chosen })
  await select(authored, embed, {
    chosen: chosen.toUpperCase().replace(' ', '  '),
  })
  equal((await authored.query('.story_premise')).length, 1)
})

let migrated = books()
await select(migrated, () => Promise.resolve([[1, 0]]), { chosen: ferry })
test('a change in embedding width retains the earlier book in comparisons', async () => {
  equal(await select(migrated, embed, { premises: [echo] }), { retry: true })
})

let empty = books()
test('an incomplete embedding response cannot mark a premise as fresh', async () => {
  await assertRejects(() =>
    select(empty, () => Promise.resolve([]), { premises: [soup] })
  )
  equal(await empty.query('.story_premise'), [])
})

let shelves = books()
await shelves.apply(Array.from({ length: 65 }, (_, i) => ({
  entity: { eid: mint() },
  story_premise: {
    text: String(i),
    vector: i === 32 ? plots[ferry] : [0, 0, 1],
  },
})))
test('a distant shelf still counts when the library outgrows one read', async () => {
  equal(await select(shelves, embed, { premises: [echo] }), { retry: true })
})
