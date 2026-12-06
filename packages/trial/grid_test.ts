// The grid of every attempt by its inputs: rows grouped by skill, case and
// inputs, passes read from a behavior grade or a judge's, the best per case
// ranked by the share it can claim, and the skill's latest adopted variant.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { grid } from './grid.ts'

let n = 0
// An attempt at `kase` under `variant` on `model`: `p` passed, `f` failed,
// `i` incomplete, `-` returned ungraded, `?` planned (not yet returned).
let attempt = (
  kase: string,
  variant: string,
  model: string,
  said: string,
  more: Record<string, unknown> = {},
): Bundle => ({
  entity: { eid: `w${++n}` },
  writing: {
    round: 'r1',
    case: kase,
    variant,
    model,
    run: n,
    at: new Date(Date.UTC(2026, 11, 6) + n * 1000).toISOString(),
    ...said == '?' ? {} : said == '-' ? { output: { headline: 'x' } } : {
      output: { behavior: { p: 'pass', f: 'fail', i: 'incomplete' }[said] },
    },
    ...more,
  },
  ...said == '?' ? {} : {
    usage: { input_tokens: 900, output_tokens: 100 },
    cost: { dollars: 0.01 },
  },
})
let attempts = (kase: string, variant: string, model: string, s: string) =>
  [...s].map((c) => attempt(kase, variant, model, c))
let rounds = [{ entity: { eid: 'r1' }, round: { skill: 'standing' } }]
let shape = (rows: ReturnType<typeof grid>[number]['cases'][number]['rows']) =>
  rows.map((r) =>
    `${r.variant}/${r.model} ${r.passed}/${r.graded} of ${r.runs.length}`
  )

test('a case lists its inputs best first, by the share they can claim', () => {
  let [s] = grid({
    writings: [
      ...attempts('c', 'now', 'sol', 'pp'),
      ...attempts('c', 'next', 'sol', 'ppppppppfp'),
      ...attempts('c', 'now', 'opus', 'fi?'),
    ],
    rounds,
  })
  equal(s.skill, 'standing')
  equal(shape(s.cases[0].rows), [
    'next/sol 9/10 of 10',
    'now/sol 2/2 of 2',
    'now/opus 0/2 of 2',
  ])
  equal(s.cases[0].best?.variant, 'next')
  equal(s.cases[0].rows[0].tokens, 10_000)
  equal(+s.cases[0].rows[0].dollars.toFixed(2), 0.1)
})

test('the overall rows add every case; one graded row names no best', () => {
  let [s] = grid({
    writings: [
      ...attempts('a', 'now', 'sol', 'pf'),
      ...attempts('b', 'now', 'sol', 'p'),
      ...attempts('b', 'now', 'opus', '--'),
    ],
    rounds,
  })
  equal(shape(s.overall), ['now/sol 2/3 of 3', 'now/opus 0/0 of 2'])
  equal(s.cases.map((c) => [c.case, !!c.best]), [['b', false], ['a', false]])
})

test('a judge grades a benchmark attempt; every grade must pass', () => {
  let [a, b, c] = attempts('q', 'plain', 'opus', '???').map((w) => ({
    ...w,
    usage: { input_tokens: 1, output_tokens: 1 },
  }))
  let grade = (attempt: string, passed: boolean) => ({
    entity: { eid: `g${++n}` },
    grade: { attempt, passed },
  })
  let [s] = grid({
    writings: [a, b, c],
    grades: [
      grade(a.entity.eid, true),
      grade(b.entity.eid, true),
      grade(b.entity.eid, false),
    ],
  })
  equal([s.skill, s.round], [undefined, 'r1'])
  equal(s.cases[0].rows[0].runs.map((r) => r.passed), [true, false, undefined])
})

test('inputs differ by persona and tools as well as variant and model', () => {
  let [s] = grid({
    writings: [
      attempt('c', 'v', 'm', 'p', { tools: ['search', 'graph_show'] }),
      attempt('c', 'v', 'm', 'p', { tools: ['graph_show', 'search'] }),
      attempt('c', 'v', 'm', 'p', { persona: 'N-1' }),
    ],
    rounds,
  })
  equal(
    s.cases[0].rows.map((r) => [r.runs.length, r.persona, r.tools]),
    [[2, undefined, ['graph_show', 'search']], [1, 'N-1', undefined]],
  )
})

test("a skill's text is its latest adopted variant", () => {
  let adopted = (eid: string, at: string) => ({
    entity: { eid },
    adopted: { skill: 'standing', at },
  })
  let [s] = grid({
    writings: attempts('c', 'v2', 'm', 'p'),
    rounds,
    adopted: [adopted('v2', '2026-12-05'), adopted('v1', '2026-12-01')],
  })
  equal(s.adopted, 'v2')
})

test("a case's standing best result is its best row", () => {
  let runs = [...attempts('c', 'a', 'm', '--'), ...attempts('c', 'b', 'm', '-')]
  let best = (eid: string, at: string) => ({
    entity: { eid },
    best: { case: 'c', at },
  })
  let [s] = grid({
    writings: runs,
    rounds,
    bests: [
      best(runs[2].entity.eid, '2026-12-06'),
      best(runs[0].entity.eid, '2026-12-01'),
    ],
  })
  equal(s.cases[0].best?.variant, 'b')
})

test("a recall run's score counts each of its questions, in passes and in tokens", () => {
  let [s] = grid({
    writings: [
      ...attempts('recall', 'now', 'sol', 'p'),
      attempt('recall', 'next', 'sol', '-', {
        output: { passed: 21, total: 30 },
      }),
    ],
    rounds,
  })
  equal(shape(s.cases[0].rows), ['next/sol 21/30 of 1', 'now/sol 1/1 of 1'])
  let next = s.cases[0].rows[0]
  equal([next.runs[0].passed, next.tokens / next.used], [undefined, 1000 / 30])
})
