import { assertRejects } from '@std/assert'
import type { Reply } from '@yaks/model'
import type { Spark } from '@yaks/print/spark'
import { equal, ok, test } from '@yaks/testing'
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

test('one idea goes to the writer intact and the complete manuscript comes back in order', async () => {
  let idea = 'A mitten for Nell.\nShe calls her left hand Midge.'
  let turns = 0
  let write: Calls = ({ items }) => {
    equal(items.filter((i) => i.kind == 'user'), [{ kind: 'user', text: idea }])
    if (!turns++) return Promise.resolve(accepted)
    let [instruction] = items
    ok(instruction.kind == 'instruction' && instruction.text.includes(chosen))
    return Promise.resolve(answer('Midge', '1. Brrr!\n2. “Midge?”'))
  }
  equal(await story(write, preserve, idea), 'Midge\n\n1. Brrr!\n2. “Midge?”')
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
