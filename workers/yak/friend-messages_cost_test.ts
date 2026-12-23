// A person's newest messages are read from `knock.at`'s index, as many as
// asked: one read of every message they sent or got was 1,498 rows on each
// Updates line their page asked (T-5735).
import { type Row } from '@yaks/platform/directory-row'
import { equal, ok, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows } from './directory.ts'
import {
  friendUpdates,
  messagesOf,
  messageUpdates,
} from '@yaks/platform/friend-acts'

let vocab = platformVocab()
let id = (kind: number, i: number) =>
  `${kind}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
let ME = id(9, 0), YOU = id(8, 0)
let at = (i: number) =>
  new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()

// `n` messages back and forth.
let talk = async (n: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  let asked: string[] = []
  let dir = directoryRows({
    query: async (q) =>
      (asked.push(q), await g.read(q) as Row[]).map((row) => ({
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
            at: at(k),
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
  return { said, steps: steps() - before, g, dir, asked }
}

test("a person's newest messages cost the page, not the history", async () => {
  let few = await talk(100), many = await talk(3000)
  equal(many.said.map((m) => m.words).slice(0, 3), ['m2999', 'm2998', 'm2997'])
  equal(many.said.length, 40)
  equal(many.said[0].name, 'You')
  equal([many.said[0].outgoing, many.said[1].outgoing], [false, true])
  ok(many.steps < few.steps * 2, `${few.steps} -> ${many.steps} steps`)
})

// Every Updates page and dashboard asks for its space's share; only the
// person's own space shows their friends' requests and messages.
test("another space's Updates read none of a person's friends", async () => {
  let { g, dir, asked } = await talk(300)
  let seat = (slug: string, own: boolean) => [
    { entity: { eid: id(7, own ? 1 : 2) }, space: { slug, store: slug } },
    {
      entity: { eid: id(6, own ? 1 : 2) },
      member: { person: ME, space: id(7, own ? 1 : 2), role: 'owner', own },
    },
  ]
  await g.apply([...seat('home', true), ...seat('shop', false)], {
    trusted: true,
  })
  let [home, shop] = await Promise.all(['home', 'shop'].map(dir.space))
  let who = { person: ME, role: 'owner' as const }
  asked.length = 0
  equal(await messageUpdates(dir as never, shop!, who), [])
  equal(await friendUpdates(dir as never, shop!, who), [])
  equal(asked.filter((q) => /knock|relationship/.test(q)), [])
  equal(
    (await messageUpdates(dir as never, home!, who)).map((u) => u.subject),
    ['Message from You'],
  )
})
