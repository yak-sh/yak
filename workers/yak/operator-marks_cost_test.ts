// The input a reply answers is found at the cost of the lines near it, however
// many inputs the conversation held before.
import { equal, ok, test } from '@yaks/testing'
import { storage } from '@yaks/sqlite'
import { chatMarks } from '@yaks/operator/operator-replies'
import { stepping } from '../../packages/sqlite/testing.ts'
import { NUMBERS, operatorVocab } from './operator-store.ts'
import { operatorMemory } from './operator-testing.ts'

let { driver, steps } = stepping()
let sqlite = storage(driver, operatorVocab, { number: NUMBERS })
sqlite.install()
let store = operatorMemory(sqlite)
let to = crypto.randomUUID()

// `n` exchanges, each an input, a line of work, an ask through it and its
// reply; `wake` puts a scheduled turn after the last input.
let talk = async (n: number, wake = false) => {
  let session = crypto.randomUUID()
  let seq = 0
  let entry = (parts: Record<string, unknown>) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq: ++seq },
    ...parts,
  })
  let inputs: string[] = [], replies: string[] = []
  let rows = Array.from({ length: n }, (_, i) => {
    let input = entry({
      intake: { source: 'x' },
      content: { body: `Ask ${i}` },
    })
    let work = entry(
      wake && i == n - 1
        ? { channel: { name: 'wake' }, content: { body: 'Time' } }
        : { content: { body: `Working ${i}` }, output: {} },
    )
    let ask = entry({ ask: { to, through: work.entity.eid } })
    let reply = entry({
      content: { body: `Reply ${i}` },
      output: { source: ask.entity.eid },
    })
    inputs.push(input.entity.eid)
    replies.push(reply.entity.eid)
    return [input, work, ask, reply]
  }).flat()
  await store.g.apply([{ entity: { eid: session }, session: {} }, ...rows], {
    trusted: true,
  })
  return { inputs, replies }
}

let marked = async (replies: string[]) => {
  let entries = await store.g.get(replies)
  let marks = await chatMarks(store.g, entries)
  return replies.map((id) => marks[id]?.to)
}
let cost = async (replies: string[]) => {
  await marked(replies)
  let before = steps()
  await marked(replies)
  return steps() - before
}

let few = await talk(30)
let many = await talk(1000)
let woken = await talk(3, true)
let short = await cost(few.replies.slice(-5))
let long = await cost(many.replies.slice(-5))

test("a reply's input is found at the cost of the lines near it", () => {
  ok(long < short * 1.2, `${short} steps after 30 inputs, ${long} after 1000`)
})

test('each reply names the input its own ask was sent through', async () => {
  equal(await marked(few.replies), few.inputs)
})

test('a reply to a scheduled turn names no input before it', async () => {
  equal(await marked(woken.replies), [...woken.inputs.slice(0, 2), undefined])
})
