// A person's newest messages are read from `knock.at`'s index, as many as
// asked: one read of every message they sent or got was 1,498 rows on each
// Updates line their page asked (T-5735).
import { equal, ok, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows, type Row } from './directory.ts'
import { messagesOf } from './friends.ts'

let vocab = platformVocab()
let id = (kind: number, i: number) =>
  `${kind}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
let ME = id(9, 0), YOU = id(8, 0)
let at = (i: number) =>
  new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()

// `n` messages back and forth, the oldest `unsaid` from before messages said
// when they were sent.
let talk = async (n: number, unsaid = 0) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  let dir = directoryRows({
    query: async (q) =>
      (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    apply: () => Promise.resolve([]),
  })
  await g.apply([
    { entity: { eid: ME }, person: {}, doc: { title: 'Me' } },
    { entity: { eid: YOU }, person: {}, doc: { title: 'You' } },
  ], { trusted: true })
  for (let i = 0; i < n; i += 100) {
    await g.apply(
      Array.from({ length: Math.min(100, n - i) }, (_, j) => {
        let k = i + j, mine = k % 2 == 0
        return {
          entity: { eid: id(1, k) },
          knock: {
            target: mine ? YOU : ME,
            from: mine ? ME : YOU,
            ...k < unsaid ? {} : { at: at(k) },
          },
          doc: { body: `m${k}` },
          created: { at: at(k), by: mine ? ME : YOU },
        }
      }),
      { trusted: true },
    )
  }
  driver.query({ t: 'analyze' })
  let before = steps()
  let said = await messagesOf(dir as never, ME, 40)
  return { said, steps: steps() - before }
}

test("a person's newest messages cost the page, not the history", async () => {
  let few = await talk(100), many = await talk(3000)
  equal(many.said.map((m) => m.words).slice(0, 3), ['m2999', 'm2998', 'm2997'])
  equal(many.said.length, 40)
  equal(many.said[0].name, 'You')
  equal([many.said[0].outgoing, many.said[1].outgoing], [false, true])
  ok(many.steps < few.steps * 2, `${few.steps} -> ${many.steps} steps`)
})

test('messages sent before they said when fill the page after those that do', async () => {
  let { said } = await talk(50, 30)
  equal(said.length, 40)
  equal(said.slice(19, 22).map((m) => m.words), ['m30', 'm29', 'm28'])
  equal(said.at(-1)?.words, 'm10')
})
