// Drawing a conversation's newest lines costs what those lines cost, however
// many came before them.
import { ok, test } from '@yaks/testing'
import { storage } from '@yaks/sqlite'
import { TAKE } from '@yaks/ux/conversation'
import { stepping } from '../../packages/sqlite/testing.ts'
import { conversationOf } from './operator-host.ts'
import { NUMBERS, operatorVocab } from './operator-store.ts'
import { operatorMemory } from './operator-testing.ts'

let { driver, steps } = stepping()
let sqlite = storage(driver, operatorVocab, {
  number: NUMBERS,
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
let cost = async (session: string) => {
  await conversationOf(store, '/chat', session)
  let before = steps()
  await conversationOf(store, '/chat', session)
  return steps() - before
}
let short = await cost(await talk(100))
let long = await cost(await talk(3000))

test('a conversation is drawn at the cost of its newest lines, not its length', () => {
  ok(long < short * 1.2, `${short} steps for 100 replies, ${long} for 3000`)
})
