// Drawing a conversation's newest lines, or a step's frame, costs what those
// lines cost, however many came before them.
import { ok, test } from '@yaks/testing'
import { storage } from '@yaks/sqlite'
import { sessionDerived } from '@yaks/session/status'
import { TAKE } from '@yaks/ux/conversation'
import { stepping } from '../../packages/sqlite/testing.ts'
import { conversationOf, frameOf } from '@yaks/operator/operator-host'
import { NUMBERS, operatorVocab } from './operator-store.ts'
import { operatorMemory } from './operator-testing.ts'

let { driver, steps } = stepping()
let sqlite = storage(driver, operatorVocab, {
  number: NUMBERS,
  derived: sessionDerived(operatorVocab),
})
sqlite.install()
let store = operatorMemory(sqlite)
let to = crypto.randomUUID()

// `n` earlier replies, then a run of steps longer than a read holds, so the
// read goes back to the words before the run and asks what came before them.
let talk = async (n: number) => {
  let session = crypto.randomUUID()
  let entry = (seq: number, parts: Record<string, unknown>) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq },
    ...parts,
  })
  await store.g.apply([
    { entity: { eid: session }, session: {} },
    ...Array.from(
      { length: n },
      (_, i) => entry(i + 1, { content: { body: `Reply ${i}` }, output: {} }),
    ),
    ...Array.from(
      { length: TAKE + 10 },
      (_, i) => entry(n + i + 1, { call: { to, args: {} } }),
    ),
  ], { trusted: true })
  return session
}

// `n` steps and no words at all, as a helper's run of calls is: nothing before
// the run says anything, so only the newest lines may be drawn (bug 37504d3f).
let silent = async (n: number) => {
  let session = crypto.randomUUID()
  let entry = (seq: number) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq },
    call: { to, args: {} },
  })
  await store.g.apply([
    { entity: { eid: session }, session: {} },
    ...Array.from({ length: n }, (_, i) => entry(i + 1)),
  ], { trusted: true })
  return session
}

let cost = async (session: string) => {
  await conversationOf(store, '/chat', session)
  let before = steps()
  await conversationOf(store, '/chat', session)
  return steps() - before
}

// A step's frame from a `from` far behind the newest lines: `told` is not moved
// when nobody watches a session, so the next frame starts from a stale sequence.
let framed = async (session: string, from: number) => {
  await frameOf(store, session, from)
  let before = steps()
  await frameOf(store, session, from)
  return steps() - before
}

let short = await cost(await talk(100))
let long = await cost(await talk(3000))
let quiet = await cost(await silent(1000))
let quieter = await cost(await silent(3000))
let near = await framed(await talk(300), 0)
let far = await framed(await talk(3000), 0)

test('a conversation is drawn at the cost of its newest lines, not its length', () => {
  ok(long < short * 1.2, `${short} steps for 100 replies, ${long} for 3000`)
})

test('a run of steps with no words is drawn at the cost of its newest lines', () => {
  ok(
    quieter < quiet * 1.2,
    `${quiet} steps for 1000 silent lines, ${quieter} for 3000`,
  )
})

test('a frame from far behind draws the newest lines, not the gap', () => {
  ok(far < near * 1.2, `${near} steps for a 300-reply session, ${far} for 3000`)
})
