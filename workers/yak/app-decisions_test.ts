// Who a workflow's question is asked of in the Operator store (D-467): the
// person named, or, when the Operator wrote the step as its space, the
// person whose Operator session wrote it.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { askAppDecision, keepAppAnswer } from '@yaks/operator/app-decision'
import { answerAs } from '@yaks/task'
import { operatorStore } from './operator-store.ts'
import { durable } from '../../packages/durable-object/testing.ts'

let space = crypto.randomUUID(), ada = crypto.randomUUID()
let session = crypto.randomUUID()
let { g } = await operatorStore(durable())
await g.apply([
  { entity: { eid: ada }, person: {} },
  {
    entity: { eid: session },
    session: {},
    operator_session: { space, person: ada },
  },
])

let asked = async (to: string, via?: string) => {
  let row = crypto.randomUUID()
  await askAppDecision(g, {
    to,
    ...(via ? { via } : {}),
    app: crypto.randomUUID(),
    row,
    title: 'Which voice?',
    decision: { question: 'Which voice?', choices: [] },
  })
  let [copy] = await g.read(line`.app_decision.row=${row}&.filed`)
  return (copy.filed as Comp).assignee
}

test('a question is asked of the person its step names or its Operator session served', async () => {
  let bo = crypto.randomUUID()
  assertEquals(await asked(ada), ada)
  assertEquals(await asked(space, session), ada)
  assertEquals(await asked(bo, crypto.randomUUID()), bo)
  assertEquals(await asked(space), space)
})

test("an app's own answer takes the place of one given here at the same time", async () => {
  let app = crypto.randomUUID(), row = crypto.randomUUID()
  await askAppDecision(g, {
    to: ada,
    app,
    row,
    title: 'Which voice?',
    decision: { question: 'Which voice?', choices: [] },
  })
  let copy = async () => (await g.read(line`.app_decision.row=${row}&*`))[0]
  await g.apply(
    answerAs((await copy()).entity.eid, 'Low', { by: ada }),
    { trusted: true },
  )
  let decided = { choice: 'High', by: ada, at: '2026-12-24T12:00:00.000Z' }
  await keepAppAnswer(g, { app, row, decided })
  let { choice, by, at } = (await copy()).decided as Comp
  assertEquals({ choice, by, at }, decided)
})

test('a question an app wrote carelessly still reaches its person, and closes', async () => {
  let at = { app: crypto.randomUUID(), row: crypto.randomUUID() }
  let copy = async () => (await g.read(line`.app_decision.row=${at.row}&*`))[0]
  let bus = { label: 'Bus', description: 'Spend less' }
  let ask = (decision: Comp) =>
    askAppDecision(g, { ...at, to: ada, title: 'Which route?', decision })
  await ask({ question: 'Which route?', choices: [bus], recommended: 'Bus' })
  await ask({
    question: ' ',
    choices: [{ label: 'Train', description: 'Arrive earlier' }, {
      label: 'Train',
      description: 'Again',
    }],
    recommended: 'Walk',
  })
  let { question, choices, recommended } = (await copy()).decision as Comp
  assertEquals(question, 'Which route?')
  assertEquals((choices as Comp[]).map((c) => c.label), ['Train'])
  assertEquals(recommended ?? null, null)
  await keepAppAnswer(g, { ...at, decided: { by: ada } })
  assertEquals(!!(await copy()).cancelled, true)
  await keepAppAnswer(g, { ...at, decided: { choice: 'Train', by: ada } })
  let row = await copy()
  assertEquals((row.decided as Comp).choice, 'Train')
  assertEquals(row.cancelled ?? null, null)
})
