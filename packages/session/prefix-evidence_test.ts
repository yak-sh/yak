import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { fingerprint, type PrefixAttempt } from '@yaks/model'
import { type KeptAttempt, prefixEvidence } from './prefix-evidence.ts'

let request = async (
  texts: string[],
  more: Comp = {},
): Promise<PrefixAttempt> => ({
  prefix: await fingerprint(
    JSON.stringify({
      model: 'test',
      system: 'same',
      messages: [{
        role: 'user',
        content: texts.map((text, i) => ({
          type: 'text',
          text,
          ...i == texts.length - 1 ? { cache_control: {} } : {},
        })),
      }],
      ...more,
    }),
    'serialized',
    'messages',
  ),
})
// Asks in order, each following the one before it, over rows kept in memory.
let transcript = () => {
  let rows = new Map<string, Bundle>()
  let last: Bundle | undefined
  let g = {
    get: (ids: string[]) => Promise.resolve(ids.flatMap((i) => rows.get(i)!)),
  }
  return async (...observed: PrefixAttempt[]) => {
    let kept = await prefixEvidence(g, last, observed)
    last = { entity: { eid: `ask ${rows.size}` }, prefix_evidence: kept }
    rows.set(last.entity.eid, last)
    return kept as { before?: string; attempts: KeptAttempt[] }
  }
}
let said = Array.from({ length: 40 }, (_, i) => `line ${i}`)
let whole = await Promise.all(
  said.map((_, i) => request(said.slice(0, i + 1))),
)

test('an ask keeps only the blocks it added, however long the transcript', async () => {
  let ask = transcript()
  let kept = []
  for (let one of whole) kept.push((await ask(one)).attempts[0])
  assertEquals(kept.map((a) => a.prefix!.tail.length).slice(1), [
    ...Array(39).fill(1),
  ])
  assertEquals(kept.at(-1)!.comparison.relation, 'same')
})

test('a block changed long ago is found in the ask that first sent it', async () => {
  let ask = transcript()
  for (let one of whole) await ask(one)
  let edited = said.with(7, 'edited')
  let { attempts: [{ comparison, prefix }] } = await ask(await request(edited))
  assertEquals([comparison.relation, comparison.first, comparison.section], [
    'changed',
    8,
    'message',
  ])
  assertEquals(prefix!.kept, 8)
  let next = await ask(await request([...edited, 'more']))
  assertEquals(next.attempts[0].comparison.relation, 'same')
})

test('a request that continues a message, or sent nothing, leaves the whole one before it to compare with', async () => {
  let ask = transcript()
  let part = await request(['found'], { thread: { type: 'continue' } })
  let step = await ask(
    { ...whole[0], message: 'one', usage: { cached_tokens: 10 } },
    { ...part, message: 'two', usage: { cached_tokens: 20 } },
  )
  assertEquals(
    step.attempts.map((a) => [a.comparison.relation, a.usage?.cached_tokens]),
    [['unknown', 10], ['continued', 20]],
  )
  await ask()
  let next = await ask(whole[1])
  assertEquals([next.before, next.attempts[0].comparison.relation], [
    'ask 0',
    'same',
  ])
})
