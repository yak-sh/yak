import { assertRejects } from '@std/assert'
import type { Reply } from '@yaks/model'
import type { Spark } from '@yaks/print/spark'
import { equal, ok, test } from '@yaks/testing'
import { redraw } from './printbound-redraw.ts'
import { brainstorm, type Calls, story } from './printbound-story.ts'

let chosen = 'A child shares a mitten between two hands.'
let preserve: Spark = ({ chosen }) =>
  Promise.resolve(chosen ? { premise: chosen } : { cues: 'rime on the window' })
let answer = (...lines: string[]): Reply => ({
  id: 'book',
  model: 'writer',
  items: lines.map((text) => ({ kind: 'assistant', text })),
})
let accepted = answer(JSON.stringify({ chosen }))

let panel = (words: string, scene: string) => ({ words, scene, acting: {} })
let draft = {
  world: 'A blue mitten with a white star.',
  cast: { Nell: 'Red boots.' },
  front: panel('Midge', 'Nell holds up a mitten.'),
  back: 'A scattering of stars.',
  pages: [
    panel('Brrr!', 'A bare left hand taps the right mitten.'),
    panel('“Midge?”', 'Two hands peek from a single blue cuff.'),
  ],
}

test('one idea reaches the writer intact and its script goes straight to the illustrator', async () => {
  let idea = 'A mitten for Nell.\nShe calls her left hand Midge.'
  let turns = 0
  let write: Calls = ({ items }) => {
    equal(items.filter((i) => i.kind == 'user'), [{ kind: 'user', text: idea }])
    if (!turns++) return Promise.resolve(accepted)
    let [instruction] = items
    ok(instruction.kind == 'instruction' && instruction.text.includes(chosen))
    return Promise.resolve(answer(JSON.stringify(draft)))
  }
  let book = await story(write, preserve, idea)
  equal(book, draft)
  let { pages } = redraw(book, '/book')
  equal(pages.map((p) => p.id), ['1', '2', 'wrap'])
  for (let [i, page] of [...draft.pages, draft.front].entries()) {
    let { prompt } = pages[i].page
    ok(prompt.includes(page.words) && prompt.includes(page.scene))
  }
})

test('a script can carry corrections without adding an image reference', () => {
  let page = {
    ...draft.pages[0],
    fixes: ['Restore the thumb.'],
    source: 'draft.png',
  }
  let { pages: [first] } = redraw({ ...draft, pages: [page] }, '/book')
  ok(first.fixes[0].prompt.includes(page.fixes[0]))
  equal(first.page.referenced_image_paths, [
    '/book/swatch.png',
    '/book/card.png',
    '/book/world.png',
  ])
})

test('words without a scene cannot become an illustration brief', async () => {
  let incomplete = { ...draft, pages: [{ words: 'Brrr!', acting: {} }] }
  let turns = 0
  let write = () =>
    Promise.resolve(turns++ ? answer(JSON.stringify(incomplete)) : accepted)
  await assertRejects(() => story(write, preserve, 'Nell'), Error, 'scene')
})

test('a repeated batch brings fresh observations to a new brainstorm before writing', async () => {
  let batches = [
    ['Moon garden', 'Moon meadow', 'Moon park', 'Moon farm'],
    ['Ice raft', 'Lost boots', 'Baker', 'Train'],
  ]
  let weather = ['Mist', 'Hail']
  let index = 0
  let spark: Spark = ({ premises }) => {
    if (!premises) return Promise.resolve({ cues: weather[index] })
    equal(premises, batches[index])
    return Promise.resolve(index++ ? { premise: premises[1] } : { retry: true })
  }
  let write: Calls = ({ items: [instruction] }) => {
    ok(
      instruction.kind == 'instruction' &&
        instruction.text.includes(weather[index]),
    )
    return Promise.resolve(answer(JSON.stringify({ premises: batches[index] })))
  }
  equal(await brainstorm(write, spark, 'A story for Nell.'), 'Lost boots')
})

test('the writer never hands a cut-off page to the illustrator', async () => {
  let turns = 0
  let write = () =>
    Promise.resolve(turns++ ? { ...answer('Then she'), cut: true } : accepted)
  await assertRejects(
    () => story(write, preserve, 'Nell'),
    Error,
    'no complete story',
  )
})
