// A behavior round adopts its own win once it owes nothing: of the variants
// no worse than the setup its bar names, the one with the smallest
// instructions, recorded with the verdict that decided it, and only once.

import { equal, ok, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { adoptWin } from './adopt.ts'
import { gather, load } from './round.ts'
import type { RoundFile } from './skill.ts'
import { open } from './testing.ts'

// deno-lint-ignore no-explicit-any
type Any = any

let behavior = {
  tools: [{
    name: 'guide',
    description: 'Read a guide',
    parameters: { type: 'object' },
    fixtures: [],
  }],
  require: [{ label: 'read', action: { tool: 'guide' } }],
}

type Arm = { body: string; said?: string; model?: string }

// A round of `now` against the others, each with its text and results (`p`
// a pass, `x` a miss, `.` not yet returned), sixty a side unless said.
let round = (arms: Record<string, Arm>): RoundFile => ({
  key: 'r',
  title: 'R',
  skill: 'standing',
  output: ['behavior'],
  behavior: true,
  using: { provider: 'codex', model: 'sol' },
  bar: { against: 'now', drop: 0.1, rise: 0.2 },
  variants: Object.entries(arms).map(([key, a]) => ({
    key,
    title: key,
    body: a.body,
    ...a.model ? { using: { provider: 'claude', model: a.model } } : {},
  })),
  cases: ['a', 'b'].map((key) => ({ key, title: key, body: key, behavior })),
  attempts: Object.entries(arms).flatMap(([variant, a]) =>
    [...a.said ?? 'p'.repeat(60)].map((r, i) => ({
      key: `${variant}.${i}`,
      case: i % 2 ? 'b' : 'a',
      variant,
      persona: false,
      run: Math.floor(i / 2) + 1,
      ...r == '.' ? {} : {
        output: { behavior: r == 'p' ? 'pass' : 'missing read' },
        usage: { input: 100, output: 0 },
      },
    }))
  ),
})

let adopt = async (arms: Record<string, Arm>) => {
  let g = await open()
  let { round: eid } = await load(g, round(arms))
  return { g, eid, said: await adoptWin(g, eid) }
}

let adoptions = (g: Graph) => g.read('.adoption *') as Promise<Any[]>

test('the smallest variant no worse is adopted, with its verdict, once', async () => {
  let now = 'x'.repeat(400)
  let { g, eid, said } = await adopt({
    now: { body: now },
    short: { body: 'x'.repeat(200) },
    shorter: { body: 'x'.repeat(100), said: 'px'.repeat(30) },
    long: { body: 'x'.repeat(300) },
  })
  ok(said?.startsWith('A win against the bar: short is now'), said)
  let [a] = await adoptions(g)
  let rows = await gather(g, eid)
  let key = (e: string) =>
    rows.find((b) => b.entity.eid == e)?.doc as { title: string }
  equal(
    [a.adoption.what, key(a.adoption.from).title, key(a.adoption.to).title],
    ['persona', 'now', 'short'],
  )
  equal([a.adoption.before, a.adoption.after], [now, 'x'.repeat(200)])
  equal(a.adoption.verdict.passes, { arm: [60, 60], against: [60, 60] })
  equal(a.adoption.verdict.size, [50, 100])
  let [skill] = await g.get([a.adoption.target]) as Any[]
  equal(skill.content.body, 'x'.repeat(200))
  equal(await adoptWin(g, eid), undefined)
  equal((await adoptions(g)).length, 1)
})

test('a model no worse that spends no fewer tokens is no win; a smaller one is, as a model change', async () => {
  let same = 'x'.repeat(400)
  let none = await adopt({
    now: { body: same },
    next: { body: same, model: 'opus' },
  })
  equal(none.said, undefined)
  let { g } = await adopt({
    now: { body: same },
    next: { body: 'x'.repeat(200), model: 'opus' },
  })
  equal((await adoptions(g)).map((a) => a.adoption.what), ['model'])
})

test('a round that owes attempts, or whose variants are worse, adopts nothing', async () => {
  let short = 'x'.repeat(200)
  let owing = await adopt({
    now: { body: 'x'.repeat(400) },
    short: { body: short, said: 'p'.repeat(59) + '.' },
  })
  equal(owing.said, undefined)
  let worse = await adopt({
    now: { body: 'x'.repeat(400) },
    short: { body: short, said: 'px'.repeat(30) },
  })
  equal(worse.said, undefined)
  equal(await adoptions(worse.g), [])
})
