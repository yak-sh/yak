// What each part holds up, read from attempts across rounds and models:
// halves left out, then the parts alone, each beside the text it came from.

import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { bearing, bisected, hurting, idle, split, told } from './bearing.ts'
import { standings } from './cases.ts'
import { evidence } from './evidence.ts'
import { load } from './round.ts'
import type { RoundFile } from './skill.ts'
import { open } from './testing.ts'

let behavior = {
  tools: [],
  require: [{ label: 'read', action: { tool: 'guide' } }],
}
let [a, b, c, d] = [mint(), mint(), mint(), mint()]
let names = new Map([[a, 'a'], [b, 'b'], [c, 'c'], [d, 'd']])

// One round on `model`: each variant's passed of tried at each case.
let round = (
  key: string,
  model: string,
  runs: Record<string, Record<string, [number, number]>>,
  effort?: string,
): RoundFile => ({
  key,
  title: key,
  skill: 'standing',
  output: ['behavior'],
  behavior: true,
  using: { provider: 'claude', model, ...effort ? { effort } : {} },
  bar: { against: 'whole', drop: 0.1 },
  variants: [
    { key: 'whole', title: 'Whole', body: 'abcd' },
    { key: 'bare', title: 'No instructions', body: '' },
    { key: '-ab', title: 'cd', body: 'cd', from: 'whole', edits: [a, b] },
    { key: '-cd', title: 'ab', body: 'ab', from: 'whole', edits: [c, d] },
    { key: '-a', title: 'bcd', body: 'bcd', from: 'whole', edits: [a] },
    { key: '-b', title: 'acd', body: 'acd', from: 'whole', edits: [b] },
  ].map(({ edits, ...v }) => ({
    ...v,
    ...edits ? { edits: edits.map((part) => ({ part })) } : {},
  })),
  cases: ['asks', 'kits'].map((key) => ({
    key,
    title: key,
    body: key,
    behavior,
  })),
  attempts: Object.entries(runs).flatMap(([variant, cases]) =>
    Object.entries(cases).flatMap(([kase, [k, n]]) =>
      Array.from({ length: n }, (_, i) => ({
        key: `${variant}.${kase}.${i}`,
        case: kase,
        variant,
        persona: false,
        run: i + 1,
        output: { behavior: i < k ? 'pass' : 'missing read' },
      }))
    )
  ),
})

let g = await open()
// The whole text runs in the first round only; the second reads it from there.
let first = await load(
  g,
  round('r1', 'haiku', {
    whole: { asks: [16, 16], kits: [16, 16] },
    '-ab': { asks: [2, 3], kits: [16, 16] },
    '-cd': { asks: [16, 16], kits: [16, 16] },
  }),
)
let halved = await bisected(g, first.round)
let second = await load(
  g,
  round('r2', 'haiku', { '-a': { asks: [0, 1] }, '-b': { asks: [16, 16] } }),
)
// A bigger model needs neither half, and at high effort nothing has told.
await load(
  g,
  round('r3', 'opus', { whole: { asks: [16, 16] }, '-a': { asks: [16, 16] } }),
)
await load(g, round('r4', 'opus', { '-a': { asks: [0, 1] } }, 'high'))
// Tried against no instructions, the whole text is one part.
await load(
  g,
  round('r5', 'sonnet', { whole: { kits: [16, 16] }, bare: { kits: [0, 1] } }),
)
let alone = await bisected(g, second.round)
let all = await evidence(g)
let calls = told(all)
let say = (part: string) => names.get(part) ?? part

test('a half that missed is cut again; one that passed is idle', () => {
  equal(split(halved.latest).map((p) => p.map(say)), [['a'], ['b']])
  equal(idle(halved.rows).map(say), ['c', 'd'])
})

test('the next round names the part that bears, alone, against the runs of the round before', () => {
  equal(split(alone.latest), [])
  let title = new Map(
    alone.rows.map((r) => [r.case, r.passes![1][1]] as const),
  )
  equal([...title.values()], [16, 16])
  equal(
    alone.rows.filter((r) => r.holds == 'bears').map((r) => [
      say(r.part),
      r.within,
      r.passes,
    ]),
    [['a', 1, [[0, 1], [16, 16]]]],
  )
})

test('a part is read per model and effort', () => {
  let at = bearing(calls).filter((r) => r.part == a)
  equal(
    at.map((r) => [r.model, r.holds]).toSorted(),
    [['haiku', 'bears'], ['haiku', 'idle'], ['opus', 'idle']],
  )
})

test('a case that flips is critical on the model it flips on', () => {
  let critical = standings(all, calls).filter((s) => s.stands == 'critical')
  equal(critical.map((s) => s.on).toSorted(), [['haiku'], ['sonnet']])
})

test('with the bar reversed, a part the text did better without is found alone', () => {
  let cell = (variant: string, k: number, n: number) => ({
    variant,
    case: 'fix',
    model: 'm',
    runs: [k, n] as [number, number],
    rounds: new Set<string>(),
  })
  let edit = (...parts: string[]) => ({ from: 'whole', parts, swapped: [] })
  let hurt = told({
    cells: [
      cell('whole', 3, 4),
      cell('-ab', 16, 16),
      cell('-cd', 1, 2),
      cell('-a', 16, 16),
    ],
    edits: new Map([
      ['-ab', edit('a', 'b')],
      ['-cd', edit('c', 'd')],
      ['-a', edit('a')],
    ]),
    bare: new Set(),
  })
  equal(split(hurt, true), [['a'], ['b']])
  equal(hurting(hurt), ['a'])
})
