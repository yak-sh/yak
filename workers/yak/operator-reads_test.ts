// A turn's words open the Reads whose titles they match in meaning, nearest
// first and two at most; words matching none open none, and a message signing
// someone up always opens the Read on signing up.
import { FLOORS } from './embedding.ts'
import { equal, test } from '@yaks/testing'
import { batched, type Embedder } from '@yaks/embedding'
import {
  opened,
  readNoteParts,
  SIGNING_UP,
  warmReads,
} from '@yaks/operator/operator-reads'

// Each text a point on the axes of the words it holds.
let AXES = ['voice', 'icon', 'text', 'app']
let embed: Embedder = {
  model: 'axes',
  embed: (t) => {
    let v = new Float32Array(AXES.map((a) => t.includes(a) ? 1 : 0))
    let n = Math.hypot(...v) || 1
    return v.map((x) => x / n)
  },
}
let read = (eid: string, title: string) => ({ entity: { eid }, doc: { title } })
let names = [
  read('voices', 'Your voice: what voices you can use'),
  read('icon', 'An app icon'),
  read(SIGNING_UP, 'Someone signing up'),
]
let eids = async (words: string, signup = false) =>
  (await opened(names, words, embed, FLOORS.floor, signup)).map((b) =>
    b.entity.eid
  )

test('words open the Read whose title they match, and none when they match none', async () => {
  equal(await eids('what voice can you use?'), ['voices'])
  equal(await eids('make the icon blue'), ['icon'])
  equal(await eids('hello there'), [])
})

test('a message signing someone up opens the Read on signing up', async () => {
  equal(await eids('hi, I am new here', true), [SIGNING_UP])
})

test('a stored Reads note projects a stable part for each document', () => {
  let header = 'Opened from your Reads for these words; follow it:\n\n'
  let voice =
    '# N-1 Voice\n\nVoice guidance.\n\n---\n\n# Examples\n\nSpeak plainly.'
  let icons = '# N-2 Icon\n\nIcon guidance.'
  equal(
    readNoteParts(header + voice + '\n\n---\n\n' + icons),
    [header + voice, header + icons],
  )
  equal(readNoteParts(header + icons), [header + icons])
})

test('a cold Reads lookup can batch the message and uncached titles together', async () => {
  let batches: string[][] = []
  let cold = batched('cold-reads', (texts) => {
    batches.push(texts)
    return Promise.all(texts.map((text) => embed.embed(text)))
  })
  equal(
    (await opened(names, 'what voice can you use?', cold, FLOORS.floor)).map((
      b,
    ) => b.entity.eid),
    ['voices'],
  )
  equal(batches, [[
    'what voice can you use?',
    ...names.map((b) => b.doc.title),
  ]])
  batches.length = 0
  equal(
    (await opened(names, 'make the icon blue', cold, FLOORS.floor)).map((b) =>
      b.entity.eid
    ),
    ['icon'],
  )
  equal(batches, [['make the icon blue']])
})

test('a warmed conversation embeds only the message when it opens a Read', async () => {
  let batches: string[][] = []
  let warm = batched('warm-reads', (texts) => {
    batches.push(texts)
    return Promise.all(texts.map((text) => embed.embed(text)))
  })
  await warmReads(names, warm)
  let found = await opened(names, 'make the icon blue', warm, FLOORS.floor)
  equal(found.map((read) => read.entity.eid), ['icon'])
  equal(batches, [names.map((read) => read.doc.title), ['make the icon blue']])
})
