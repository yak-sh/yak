// Qualitative cases: a result set against the case's standing best by
// trial_contest, tapped per dimension, judged once a judge passes, tallied,
// and adopted as the next best.

import { equal, ok, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { signed } from '@yaks/graph/provenance'
import { aliasDoc, aliases } from '@yaks/alias'
import { docDoc } from '@yaks/doc'
import { effects } from '@yaks/effects'
import { kernelDoc } from '@yaks/kernel/vocab'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import type { Model } from '@yaks/model'
import { modelDoc } from '@yaks/model/vocab'
import { personaDoc } from '@yaks/persona'
import { processDoc } from '@yaks/process'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { sessionDoc } from '@yaks/session'
import { taskDoc } from '@yaks/task/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { outcome, standing } from './contest.ts'
import { running } from './effects.ts'
import { find, gather, load } from './round.ts'
import { type Answering, asking } from './run.ts'
import type { RoundFile } from './skill.ts'
import { runs } from './tools.ts'
import { trialDoc } from './vocab.ts'
import suite from './suites/standing.json' with { type: 'json' }

// deno-lint-ignore no-explicit-any
type Any = any

let plain = (props: string[]) => ({
  component: true,
  type: 'object',
  properties: Object.fromEntries(props.map((p) => [p, { type: 'string' }])),
})
let vocab = loadVocab([
  kernelDoc,
  keyDoc,
  aliasDoc,
  docDoc,
  modelDoc,
  sessionDoc,
  processDoc,
  personaDoc,
  toolsDoc,
  trialDoc,
  taskDoc,
  {
    $defs: {
      created: plain(['by']),
      filed: plain(['assignee']),
    },
  },
], [keyKeywords])

// A judge that picks the grid, whichever side it is shown on.
let asked = 0
let model: Model = (req) => {
  asked++
  let text = (req.items[0] as { text: string }).text
  let a = text.split('\nB: ')[0].includes('Grid')
  return Promise.resolve({
    id: 'r',
    model: req.model,
    items: [{
      kind: 'assistant',
      text: `\`\`\`json\n{"chose": "${a ? 'A' : 'B'}", "why": "grid"}\n\`\`\``,
    }],
    usage: { input_tokens: 10, output_tokens: 5 },
    cost: 0.001,
  })
}
let answering: Answering = (names) =>
  Promise.resolve({
    model,
    name: names.model ?? 'f',
    price: { input: 1, output: 1 },
  })

let fx = effects(vocab)
let g = graph({
  storage: ram(vocab, { number: true }),
  vocab,
  plugins: [keys(vocab), aliases(), fx],
})
await g.install()
let going: Promise<unknown>[] = []
let handled = running(g, () => asking(g, answering))
fx.handle({
  round_run: (...args) => {
    let p = Promise.resolve(handled.round_run(...args))
    going.push(p)
    return p
  },
})
await load(g, suite as unknown as RoundFile)
let [jeff, first, next] = ['jeff', 'first', 'next']
await g.apply([
  { entity: { eid: jeff }, doc: { title: 'Jeff' } },
  { entity: { eid: first }, doc: { title: 'List of recipes' } },
  { entity: { eid: next }, doc: { title: 'Grid of recipes' } },
])

let tool = async (name: string, args: Record<string, unknown>) => {
  let out = await runs(undefined, {
    asking: () => asking(g, answering),
  })[name]!({
    entity: { eid: crypto.randomUUID() },
    call: { args },
    $actor: { by: jeff },
  }, g) as Bundle[]
  let rows = out.filter((b) => !b.output)
  if (rows.length) await g.apply(signed(rows, { by: jeff }))
  await Promise.all(going)
  return {
    said: String((out.find((b) => b.output)?.content as Any)?.body),
    rows,
  }
}
let kase = async () =>
  (await g.address(['case:standing:recipe-app'])).get(
    'case:standing:recipe-app',
  )!
let best = async () =>
  standing(await g.read(line`.best .best.case=${await kase()} *`))
let tap = async (round: string, question: string, chose: string | null) => {
  let all = await gather(g, round)
  let pair = all.find((p) => (p.pair as Any)?.question == question)!
  let { a, b } = pair.pair as Any
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
    preference: { first: a, second: b, chose, pair: pair.entity.eid },
    created: { by: jeff },
  }])
}

test('a case with a rubric loads from the suite, and a plan that runs it is refused', async () => {
  let [row] = await g.get([await kase()], ['rubric'])
  equal(Object.keys((row.rubric as Any).questions), [
    'looks',
    'ease',
    'clarity',
  ])
  let file = {
    ...suite,
    key: 'runs-it',
    plan: { variants: [], cases: ['recipe-app'], personas: [false] },
  }
  let refused = await load(g, file as unknown as RoundFile).catch((e) =>
    e.message
  )
  ok(String(refused).includes('recipe-app is a qualitative case'), refused)
})

test('the first result becomes the best, and the next is matched against it with a task for the person asked', async () => {
  let made = await tool('trial_contest', {
    case: 'recipe-app',
    candidate: first,
    ask: jeff,
  })
  ok(made.said.includes('had no best result yet'), made.said)
  equal(await best(), first)
  let { said, rows } = await tool('trial_contest', {
    case: 'recipe-app',
    candidate: next,
    ask: jeff,
    judge: { question: '$question\nA: $a\nB: $b', provider: 'p', model: 'f' },
  })
  ok(said.includes('one pair each for looks, ease, clarity'), said)
  let ask = rows.find((b) => b.task)!
  equal((ask.filed as Any).assignee, jeff)
  ok(
    (ask.doc as Any).body.includes('(/trial/recipe-app.next)'),
    (ask.doc as Any).body,
  )
  let all = await gather(g, await find(g, 'recipe-app.next'))
  equal(all.filter((b) => b.pair).length, 3)
  equal((all.find((b) => b.contest)!.contest as Any).best, first)
})

test('the outcome is per dimension, a judge counts once it passes on the taps, and a win is adopted', async () => {
  let round = await find(g, 'recipe-app.next')
  let read = async () => {
    let [kased] = await g.get([await kase()], ['rubric'])
    return outcome(await gather(g, round), kased.rubric as Any)
  }
  let calls = async () => (await read()).dimensions.map((d) => d.call)
  equal(await calls(), ['untold', 'untold', 'untold'])
  await tap(round, 'Which looks better?', next)
  await tap(round, 'Which is easier to use?', null)
  equal(await calls(), ['better', 'same', 'untold'])
  equal((await read()).win, false)
  ok(
    (await tool('trial_tally', { round: 'recipe-app.next' })).said.includes(
      'Not decided until',
    ),
  )
  await tap(round, 'Which is clearer?', next)
  equal((await read()).win, true)
  // The judge agrees with both known answers, but counts only once a
  // passing share is set: then it calls the dimension tapped neither.
  await tool('trial_cap', { round: 'recipe-app.next', cap: 1 })
  equal(asked, 6)
  equal(await calls(), ['better', 'same', 'better'])
  await tool('trial_pass', { round: 'recipe-app.next', share: 0.8 })
  equal(await calls(), ['better', 'better', 'better'])
  let tally = (await tool('trial_tally', { round: 'recipe-app.next' })).said
  ok(
    tally.includes('- looks: better, chosen in 3 of 3 picks, the best in 0'),
    tally,
  )
  ok(tally.includes('A win: trial_adopt recipe-app.next'), tally)
  await tool('trial_adopt', { round: 'recipe-app.next' })
  equal(await best(), next)
})
