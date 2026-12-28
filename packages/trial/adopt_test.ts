// A behavior round adopts its own win once it owes nothing: of the variants
// no worse than the setup its bar names, the one with the smallest
// instructions, recorded with the verdict that decided it, and only once. A
// variant's `sets` are written where the fleet reads them.

import { equal, ok, test } from '@yaks/testing'
import { link, relationIn } from '@yaks/edge'
import { type Graph, mint } from '@yaks/graph'
import { voice, wear } from '@yaks/persona'
import { ablated, instead } from './ablate.ts'
import { adopting, adoptWin } from './adopt.ts'
import { restoring, reverting } from './adoption.ts'
import { gather, load } from './round.ts'
import type { RoundFile } from './skill.ts'
import { open, vocab } from './testing.ts'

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

// Links each case to a behavior it checks, so one that passes is a regression
// case.
let checked = async (g: Graph) => {
  let behavior = mint()
  let cases = await g.read('.case')
  await g.apply([
    { entity: { eid: behavior }, behavior: {}, doc: { title: 'Reads first' } },
    ...cases.map((c) => ({
      entity: { eid: mint() },
      edge: { from: c.entity.eid, to: behavior },
      checks: {},
    })),
  ])
}

let adopt = async (
  arms: Record<string, Arm>,
  probe?: boolean,
  link = checked,
) => {
  let g = await open()
  let file = round(arms)
  if (probe) file.bar = { ...file.bar!, probe }
  let { round: eid } = await load(g, file)
  await link(g)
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

test("a round that owes attempts, whose variants are worse, or that is a bisection's probe adopts nothing", async () => {
  let short = 'x'.repeat(200)
  let owing = await adopt({
    now: { body: 'x'.repeat(400) },
    short: { body: short, said: 'p'.repeat(10) + '.' },
  })
  equal(owing.said, undefined)
  let worse = await adopt({
    now: { body: 'x'.repeat(400) },
    short: { body: short, said: 'px'.repeat(30) },
  })
  equal(worse.said, undefined)
  equal(await adoptions(worse.g), [])
  let probe = await adopt({
    now: { body: 'x'.repeat(400) },
    short: { body: short },
  }, true)
  equal(probe.said, undefined)
})

test('a win on cases that tell nothing, or short of one that does, is not adopted and says why', async () => {
  let arms = {
    now: { body: 'x'.repeat(400) },
    short: { body: 'x'.repeat(200) },
  }
  let idle = await adopt(arms, false, async () => {})
  ok(idle.said?.includes('no critical or regression case ran'), idle.said)
  equal(await adoptions(idle.g), [])
  // The current text also passes a case under the skill the round left out.
  let more = await adopt(arms, false, async (g) => {
    let other = round({ now: arms.now })
    other.key = 'other'
    other.bar = undefined
    other.cases = [{ key: 'c', title: 'Third', body: 'c', behavior }]
    other.attempts = other.attempts!.map((a) => ({ ...a, case: 'c' }))
    await load(g, other)
    await checked(g)
  })
  ok(more.said?.includes('it has yet to pass Third on sol'), more.said)
  equal(await adoptions(more.g), [])
})

test('a diagnostic of a pass or two adopts nothing', async () => {
  let { g, eid } = await adopt({
    now: { body: 'x'.repeat(400), said: 'pp' },
    short: { body: 'x'.repeat(200), said: 'pp' },
  })
  equal(await adoptWin(g, eid, 1), undefined)
  equal(await adoptions(g), [])
})

// Adopting changes what the fleet runs: an ablation's win takes the document
// off the persona as it is worn, and its revert puts it back.
test('an ablation win edits the persona as worn, and its revert restores it', async () => {
  let g = await open()
  let [p, a, b, ea, eb] = [mint(), mint(), mint(), mint(), mint()]
  await g.apply([
    {
      entity: { eid: p },
      persona: {},
      doc: { title: 'Tester', body: 'Be kind.' },
    },
    { entity: { eid: a }, doc: { title: 'Alpha', body: 'Alpha. '.repeat(80) } },
    { entity: { eid: b }, doc: { title: 'Beta', body: 'Beta.' } },
    { entity: { eid: ea }, edge: { from: p, to: a }, contains: {} },
    { entity: { eid: eb }, edge: { from: p, to: b }, contains: {} },
  ])
  let say = voice(vocab)
  let worn = async () => say((await wear(g.storage, vocab)(p))!)
  let { bar: _, ...suite } = round({})
  await load(g, suite)
  await checked(g)
  let file = ablated({
    worn: (await wear(g.storage, vocab)(p))!,
    say,
    id: (d) => String((d.doc as Any).title),
    edges: new Map([
      [a, [{ entity: { eid: ea }, edge: { from: p, to: a } }]],
      [b, [{ entity: { eid: eb }, edge: { from: p, to: b } }]],
    ]),
    cites: relationIn(vocab, 'cites'),
    version: 'Tester@1',
    suite,
    key: 'ablate',
    drop: 0.1,
    rise: 0.2,
  })
  file.plan = undefined
  file.attempts = file.variants!.flatMap((v) =>
    Array.from({ length: 60 }, (_, i) => ({
      key: `${v.key}.${i}`,
      case: i % 2 ? 'b' : 'a',
      variant: v.key,
      persona: false,
      run: Math.floor(i / 2) + 1,
      output: { behavior: 'pass' },
      usage: { input: 100, output: 0 },
    }))
  )
  let { round: r } = await load(g, file)
  ok((await adoptWin(g, r))?.includes('1 row written'))
  ok(!(await worn()).includes('Alpha.'))
  ok((await worn()).includes('Beta.'))
  let [adoption] = await adoptions(g)
  equal(adoption.adoption.restores, [{ entity: { eid: ea }, contains: {} }])
  await g.apply(reverting(adoption))
  ok((await worn()).includes('Alpha.'))
})

test('a replaced document gives its place to a new one that cites it, and keeps its words', async () => {
  let g = await open()
  let [p, base, a] = [mint(), mint(), mint()]
  await g.apply([
    { entity: { eid: p }, persona: {}, doc: { title: 'Tester', body: 'Hi.' } },
    { entity: { eid: base }, persona: {}, doc: { title: 'Base', body: 'Yo.' } },
    { entity: { eid: a }, doc: { title: 'Alpha', body: 'Said at length.' } },
    link(p, 'contains', base),
    link(p, 'contains', a),
    link(base, 'contains', a),
  ])
  let say = voice(vocab)
  let worn = async () => say((await wear(g.storage, vocab)(p))!)
  let rows = [p, base].map((from) => link(from, 'contains', a))
  let sets = [
    ...rows.map((e) => ({ entity: e.entity, contains: null })),
    ...instead(
      (await g.get([a]))[0],
      'Short.',
      rows,
      relationIn(vocab, 'cites'),
    ),
  ]
  let held = await g.get(sets.map((b) => b.entity.eid))
  await g.apply(sets)
  ok((await worn()).includes('Short.'))
  ok(!(await worn()).includes('Said at length.'))
  equal(((await g.get([a]))[0] as Any).doc.body, 'Said at length.')
  await g.apply(restoring(sets, held.filter((b) => b)))
  ok((await worn()).includes('Said at length.'))
  ok(!(await worn()).includes('Short.'))
})

test('a model win sets the model where the role reads it, and its revert puts the old one back', async () => {
  let g = await open()
  let [project, persona, sol, opus] = [mint(), mint(), mint(), mint()]
  await g.apply([{
    entity: { eid: project },
    helper: { persona, model: sol },
  }])
  let file = round({
    now: { body: 'x'.repeat(400) },
    next: { body: 'x'.repeat(400), model: 'opus' },
  })
  file.variants![1].sets = [{
    entity: { eid: project },
    helper: { model: opus, effort: 'low' },
  }]
  let { round: r } = await load(g, file)
  let made = await adopting(g, r, 'next')
  await g.apply(made.clear)
  await g.apply(made.rows)
  let helper = async () => ((await g.get([project]))[0] as Any).helper
  equal(await helper(), { persona, model: opus, effort: 'low' })
  let [adoption] = await adoptions(g)
  equal(adoption.adoption.what, 'model')
  await g.apply(reverting(adoption))
  equal(await helper(), { persona, model: sol })
})
