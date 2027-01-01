import { line, sub } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { type Comp, graph, mint, Refused } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { projectDoc } from '@yaks/project'
import { callDoc, runner, toolDoc, toolEid } from '@yaks/tools'
import { answer, showing, shown } from './decision.ts'
import { taskDoc } from './comp.ts'
import { tasks } from './plugin.ts'
import { openDeps } from './deps.ts'
import { statusOf } from './words.ts'
import { runs } from './tools.ts'

let agent = '00000000-0000-4000-8000-000000000001'
let session = '00000000-0000-4000-8000-000000000002'

let ask = {
  question: 'Which route?',
  choices: [
    { label: 'Train', description: 'Arrive earlier' },
    { label: 'Bus', description: 'Spend less' },
  ],
  recommended: 'Train',
}
let world = async () => {
  let vocab = loadVocab(
    [
      kernelDoc,
      provenanceDoc,
      docDoc,
      edgeDoc,
      taskDoc,
      projectDoc,
      callDoc,
      toolDoc,
    ],
    [kernelKeywords, edgeKeywords],
  )
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [kernel(), edges(vocab), tasks()],
  })
  let r = runner(g, { tools: loadTools(taskDoc, runs()) })
  await r.ensure()
  await g.apply([{ entity: { eid: 'person' }, doc: { title: 'Reader' } }])
  let call = (name: string, args: Record<string, unknown>, by: string) =>
    r.call({
      entity: { eid: mint() },
      call: { to: toolEid(name), args },
      $actor: { by, via: by },
    })
  let row = async (eid: string) => (await g.get([eid]))[0]
  return { g, call, row }
}

test('a decision has a title and a body, however they were given', async () => {
  let told = { title: 'Which route?', body: 'The bridge is closed.' }
  for (
    let given of [
      { question: told.title, body: told.body },
      { question: `${told.body} ${told.title}` },
    ]
  ) {
    let { g, call } = await world()
    await call('decision_new', { ...ask, ...given }, agent)
    let [asked] = await g.read('.decision&*')
    assertEquals([asked.doc, asked.decision], [told, ask])
  }
})

for (let choice of ['Bus', 'Walk together']) {
  test(`asking and answering ${choice} releases requiring work as the answerer`, async () => {
    let { g, call, row } = await world()
    await call('decision_new', { ...ask, assignee: 'person' }, agent)
    let [asked] = await g.read('.decision&*')
    let eid = asked.entity.eid
    assertEquals(asked.decision, ask)
    assertEquals((asked.created as Comp).by, agent)
    assertEquals((asked.filed as Comp).assignee, 'person')
    await g.apply([
      { entity: { eid: 'work' }, task: {} },
      link('work', 'requires', eid),
    ])
    assertEquals(await openDeps(g, 'work'), 1)
    await call('decision_answer', { decision: eid, choice }, 'person')
    let answered = await row(eid)
    assertEquals((answered.decided as Comp).choice, choice)
    assertEquals((answered.decided as Comp).by, 'person')
    assertEquals((answered.decided as Comp).via, 'person')
    assertEquals(typeof (answered.decided as Comp).at, 'string')
    assertEquals((answered.completed as Comp).by, 'person')
    assertEquals(statusOf(g.vocab, answered), 'done')
    assertEquals(await openDeps(g, 'work'), 0)
    assertEquals(
      (await g.read('.task.status=open&*')).map((b) => b.entity.eid),
      ['work'],
    )
    let refused = await call('decision_answer', {
      decision: eid,
      choice: 'Train',
    }, agent)
    assertEquals(refused.some((b) => b.refusal), true)
    assertEquals((await row(eid)).decided, answered.decided)
  })
}

test('direct answers use server stamps and keep approval verdicts independent', async () => {
  let { g, call, row } = await world()
  await call('decision_new', ask, agent)
  let [asked] = await g.read('.decision&*')
  let eid = asked.entity.eid
  await assertRejects(
    async () =>
      await g.apply([{
        ...answer(eid, 'Train')[0],
        decided: { choice: 'Train', by: 'owner', at: 'forged' },
        $actor: { by: agent, via: session },
      }]),
    Refused,
    'decided.by is server-owned',
  )
  assertEquals((await row(eid)).decided, undefined)
  assertEquals((await row(eid)).completed, undefined)
  await g.apply(
    answer(eid, 'Train').map((b) => ({
      ...b,
      $actor: { by: agent, via: session },
    })),
  )
  assertEquals(
    (await row(eid)).decided && ((await row(eid)).decided as Comp).by,
    agent,
  )
  assertEquals(((await row(eid)).decided as Comp).via, session)
  await g.apply([{
    entity: { eid: 'proposal' },
    task: {},
    proposed: {},
    decided: { verdict: 'approved' },
  }])
  assertEquals(statusOf(g.vocab, await row('proposal')), 'open')
})

test('invalid asks and cancelled or blank answers refuse atomically', async () => {
  let { g, call, row } = await world()
  for (
    let invalid of [
      { ...ask, choices: [ask.choices[0]] },
      { ...ask, choices: [ask.choices[0], ask.choices[0]] },
      { ...ask, recommended: 'Walk' },
      { ...ask, question: ' ' },
    ]
  ) {
    let result = await call('decision_new', invalid, agent)
    assertEquals(result.some((b) => b.refusal), true)
  }
  assertEquals(await g.read('.decision&*'), [])
  await call('decision_new', ask, agent)
  let [asked] = await g.read('.decision&*')
  let eid = asked.entity.eid
  let rejected = await call(
    'decision_answer',
    { decision: eid, choice: ' ' },
    'person',
  )
  assertEquals(rejected.some((b) => b.refusal), true)
  assertEquals((await row(eid)).completed, undefined)
  await g.apply([{ entity: { eid }, cancelled: {} }])
  rejected = await call(
    'decision_answer',
    { decision: eid, choice: 'Bus' },
    'person',
  )
  assertEquals(rejected.some((b) => b.refusal), true)
  assertEquals((await row(eid)).decided, undefined)
  await assertRejects(async () => {
    await g.apply([{ entity: { eid }, decision: { recommended: 'Walk' } }])
  })
})

let written = await world()
test('a decision written directly may leave out its choices or its recommendation, never contradict itself', async () => {
  let { g, row } = written
  let { question, choices } = ask
  let write = (eid: string, decision: Comp) =>
    g.apply([{ entity: { eid }, task: {}, decision }])
  await write('open', { question })
  await write('approval', { question, choices })
  for (
    let bad of [
      { choices },
      { question, choices: [choices[0], choices[0]] },
      { question, choices, recommended: 'Walk' },
      { question, recommended: 'Train' },
    ]
  ) await assertRejects(async () => await write('bad', bad), Refused)
  await g.apply(answer('approval', 'Bus'))
  assertEquals(((await row('approval')).decided as Comp).choice, 'Bus')
})

let replaced = await world()
await replaced.g.apply([{ entity: { eid: 'd' }, task: {}, decision: ask }])
await replaced.g.apply(answer('d', 'Train'))
test('an answer is replaced only by a write that takes the old one back', async () => {
  let { g, row } = replaced
  await assertRejects(async () => await g.apply(answer('d', 'Bus')), Refused)
  await g.apply([
    { entity: { eid: 'd' }, decided: null },
    ...answer('d', 'Bus'),
  ])
  assertEquals(((await row('d')).decided as Comp).choice, 'Bus')
})

test('a choice that shows an entity is drawn from a shows edge carrying its label', async () => {
  let { g, call } = await world()
  await g.apply([{ entity: { eid: 'sketch' }, doc: { title: 'Sketch' } }])
  await call('decision_new', {
    ...ask,
    choices: [{ ...ask.choices[0], shows: 'sketch' }, ask.choices[1]],
  }, agent)
  let [asked] = await g.read('.decision&*')
  assertEquals(asked.decision, ask)
  let edges = await g.read(line`${sub(showing(asked.entity.eid))}&*`)
  assertEquals(shown(edges), new Map([['Train', ['sketch']]]))
  await g.apply([{ entity: { eid: 'sketch' }, $delete: true }])
  assertEquals(await g.read(showing(asked.entity.eid)), [])
})
