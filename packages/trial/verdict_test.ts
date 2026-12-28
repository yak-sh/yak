// A behavior round's verdict against the setup its bar names as current,
// read from rows a file loads, and the bar a changed file states again.

import { equal, ok, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { find, gather, load } from './round.ts'
import { owed } from './run.ts'
import type { RoundFile } from './skill.ts'
import { open } from './testing.ts'
import { verdictTally } from './verdict.ts'

let behavior = {
  tools: [{
    name: 'guide',
    description: 'Read a guide',
    parameters: { type: 'object' },
    fixtures: [],
  }],
  require: [{ label: 'read', action: { tool: 'guide' } }],
}

// A round of `now` against `next` on two cases: each variant's results, as
// `p` for a pass and `x` for a miss, run after run on each case in turn.
let round = (
  results: Record<string, string>,
  o: { drop?: number; at?: string; tokens?: Record<string, number> } = {},
): RoundFile => ({
  key: 'r',
  title: 'R',
  skill: 'standing',
  output: ['behavior'],
  behavior: true,
  using: { provider: 'codex', model: 'sol' },
  bar: { against: 'now', drop: o.drop ?? 0.1, rise: 0.2 },
  variants: [
    { key: 'now', title: 'Now', body: 'x'.repeat(400) },
    {
      key: 'next',
      title: 'Next',
      body: 'x'.repeat(200),
      using: { provider: 'claude', model: 'opus', effort: 'high' },
    },
  ],
  cases: ['a', 'b'].map((key) => ({ key, title: key, body: key, behavior })),
  attempts: Object.entries(results).flatMap(([variant, said]) =>
    [...said].map((r, i) => ({
      key: `${variant}.${i}`,
      case: i % 2 ? 'b' : 'a',
      variant,
      persona: false,
      run: Math.floor(i / 2) + 1,
      ...o.at ? { at: o.at } : {},
      output: { behavior: r == 'p' ? 'pass' : 'missing read' },
      usage: { input: o.tokens?.[variant] ?? 100, output: 0 },
    }))
  ),
})

let verdict = async (file: RoundFile) => {
  let g = await open()
  let { round: eid } = await load(g, file)
  let all = await gather(g, eid, true)
  let head = all.find((b) => b.entity.eid == eid)!
  let title = (e: string) =>
    String((all.find((b) => b.entity.eid == e)?.doc as Bundle)?.title ?? e)
  return verdictTally(head, all, title).split('\n').slice(1)
}

test('a variant that passes as often is no worse only once the attempts can tell', async () => {
  equal(await verdict(round({ now: 'pppppppppp', next: 'pppppppppp' })), [
    "Next — passes can't tell: 10/10 (up to 26% may miss) against 10/10 (up to 26% may miss)",
    '  needs more runs at: a, b',
    '  tokens no worse: +0% per attempt; instructions 50 tokens against 100',
  ])
  let many = 'p'.repeat(60)
  equal(
    (await verdict(round({ now: many, next: many })))[0],
    'Next — passes no worse: 60/60 (up to 5% may miss) against 60/60 (up to 5% may miss)',
  )
})

test('a variant that passes less often, or spends more, is worse, and says on which case', async () => {
  equal(
    await verdict(
      round({ now: 'p'.repeat(40), next: 'px'.repeat(20) }, {
        tokens: { next: 130 },
      }),
    ),
    [
      'Next — passes worse: 20/40 (up to 64% may miss) against 40/40 (up to 7% may miss)',
      '  worse at: b',
      '  tokens worse: +30% per attempt; instructions 50 tokens against 100',
    ],
  )
})

test('a bar stated after attempts returned gives no verdict', async () => {
  let [line, ...rest] = await verdict(
    round({ now: 'pp', next: 'pp' }, { at: '2020-01-01T00:00:00.000Z' }),
  )
  ok(line.startsWith('The bar was set after attempts returned ('), line)
  ok(line.endsWith('): no verdict.'), line)
  equal(rest, [])
})

test('a variant asks its own model, and a changed bar is stated again', async () => {
  let g = await open()
  let file = round({})
  let { round: eid } = await load(g, {
    ...file,
    attempts: [],
    plan: { variants: ['now', 'next'], cases: ['a'], personas: [false] },
  })
  let calls = await owed(g, eid)
  let models = await g.get(calls.map((c) => String(c.using.model)), ['model'])
  equal(
    calls.map((
      c,
      i,
    ) => [c.label, (models[i].model as Bundle).name, c.using.effort]),
    [['a.Now.blank.1', 'sol', undefined], ['a.Next.blank.1', 'opus', 'high']],
  )
  let bar = async () =>
    (await g.get([await find(g, 'r')], ['bar']))[0].bar as Comp
  let first = await bar()
  await load(g, { ...file, attempts: [] })
  equal(await bar(), first)
  await new Promise((r) => setTimeout(r, 2))
  await load(g, { ...file, attempts: [], bar: { ...file.bar!, drop: 0.2 } })
  let again = await bar()
  equal(again.drop, 0.2)
  ok(String(again.at) > String(first.at))
})

test('a recall score counts its questions beside the behavior attempts, and its own runner asks it', async () => {
  let file = round({ now: 'pp', next: 'pp' })
  let recall = {
    key: 'recall',
    title: 'recall',
    body: 'Use search.',
    benchmark: { name: 'longmemeval_s', few: 5 },
  }
  let scored = (variant: string, passed: number) => ({
    key: `${variant}.recall`,
    case: 'recall',
    variant,
    persona: false,
    run: 1,
    output: { passed, total: 30 },
    usage: { input: 3000, output: 0 },
  })
  equal(
    await verdict({
      ...file,
      cases: [...file.cases!, recall],
      attempts: [...file.attempts!, scored('now', 27), scored('next', 15)],
    }),
    [
      'Next — passes worse: 17/32 (up to 63% may miss) against 29/32 (up to 22% may miss)',
      '  worse at: recall',
      '  needs more runs at: a, b',
      '  tokens no worse: +0% per attempt; instructions 50 tokens against 100',
    ],
  )
  let g = await open()
  let { round: eid } = await load(g, {
    ...file,
    cases: [...file.cases!, recall],
    attempts: [],
    plan: { variants: ['now'], cases: ['a', 'recall'], personas: [false] },
  })
  equal((await owed(g, eid)).map((c) => c.label), ['a.Now.blank.1'])
})
