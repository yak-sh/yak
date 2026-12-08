// What each part holds up, read from a bisection's attempts: halves left out,
// then quarters, each compared with the whole persona on each behavior.

import { equal, test } from '@yaks/testing'
import { bearing, hurting, idle, split, told } from './bearing.ts'

// `n` attempts of `variant` at `kase`, `k` of them passing.
let tries = (variant: string, kase: string, k: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    entity: { eid: `${variant}.${kase}.${i}` },
    writing: {
      variant,
      case: kase,
      output: { behavior: i < k ? 'pass' : 'missing' },
    },
  }))

// Two behaviors: `asks` checked by two cases, `kits` by one. Parts a–d; a
// holds up `asks`, nothing else holds up anything.
let all = [
  ...tries('whole', 'two-asks', 20, 20),
  ...tries('whole', 'ask-after-topic', 20, 20),
  ...tries('whole', 'kits-empty-state', 40, 40),
  ...tries('-ab', 'two-asks', 4, 20),
  ...tries('-ab', 'ask-after-topic', 6, 20),
  ...tries('-ab', 'kits-empty-state', 40, 40),
  ...tries('-cd', 'two-asks', 20, 20),
  ...tries('-cd', 'ask-after-topic', 20, 20),
  ...tries('-cd', 'kits-empty-state', 40, 40),
]
let drops = new Map([['-ab', ['a', 'b']], ['-cd', ['c', 'd']]])
let checks = new Map([
  ['two-asks', ['asks']],
  ['ask-after-topic', ['asks']],
])

test('a half that did worse on a behavior is cut again; one that did no worse is idle', () => {
  let calls = told({ all, against: 'whole', drops, checks, drop: 0.1 })
  equal(
    calls.map((t) => [t.variant, t.behavior, t.call, t.passes[0]]),
    [
      ['-ab', 'asks', 'worse', [10, 40]],
      ['-ab', 'kits-empty-state', 'no worse', [40, 40]],
      ['-cd', 'asks', 'no worse', [40, 40]],
      ['-cd', 'kits-empty-state', 'no worse', [40, 40]],
    ],
  )
  equal(split(calls), [['a'], ['b']])
  equal(idle(bearing(calls)), ['c', 'd'])
})

test('a behavior the whole persona never passes tells nothing of its parts', () => {
  let calls = told({
    all: [...tries('whole', 'kits', 0, 35), ...tries('-a', 'kits', 0, 35)],
    against: 'whole',
    drops: new Map([['-a', ['a']]]),
    checks: new Map(),
    drop: 0.1,
  })
  equal(calls, [])
})

test('the next round names the part that bears, alone', () => {
  let next = [
    ...all,
    ...tries('-a', 'two-asks', 3, 20),
    ...tries('-a', 'ask-after-topic', 5, 20),
    ...tries('-b', 'two-asks', 20, 20),
    ...tries('-b', 'ask-after-topic', 20, 20),
  ]
  let calls = told({
    all: next,
    against: 'whole',
    drops: new Map([...drops, ['-a', ['a']], ['-b', ['b']]]),
    checks,
    drop: 0.1,
  })
  let asks = bearing(calls).filter((b) => b.behavior == 'asks')
  equal(
    asks.map((b) => [b.part, b.holds, b.within ?? null]),
    [['a', 'bears', 1], ['b', 'idle', null], ['c', 'idle', null], [
      'd',
      'idle',
      null,
    ]],
  )
  // The round of quarters leaves nothing more to cut.
  equal(split(calls.filter((t) => t.parts.length == 1)), [])
})

test('with the bar reversed, a half the persona did better without is cut again until the part that hurts is alone', () => {
  let hurt = (rows: ReturnType<typeof tries>[], drops: [string, string[]][]) =>
    told({
      all: [...tries('whole', 'fix', 9, 16), ...rows.flat()],
      against: 'whole',
      drops: new Map(drops),
      checks: new Map(),
      drop: 0.1,
    })
  let halves = hurt(
    [tries('-ab', 'fix', 16, 16), tries('-cd', 'fix', 9, 16)],
    [['-ab', ['a', 'b']], ['-cd', ['c', 'd']]],
  )
  equal(split(halves, true), [['a'], ['b']])
  let alone = hurt(
    [tries('-a', 'fix', 16, 16), tries('-b', 'fix', 10, 16)],
    [['-a', ['a']], ['-b', ['b']]],
  )
  equal(split(alone, true), [])
  equal(hurting(alone), ['a'])
})
