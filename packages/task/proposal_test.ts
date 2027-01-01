import { equal, test } from '@yaks/testing'
import type { Bundle, Graph } from '@yaks/graph'
import { whole } from '@yaks/query'
import { teamGraph } from './testing.ts'
import { runs } from './tools.ts'
import { ready } from './ready.ts'
import { statusOf } from './words.ts'
import { taskItem } from './rows.ts'
import { asksOf } from './queries.ts'
import { views } from './views.ts'
import { render } from '@yaks/text'

let tools = runs()
let call = async (g: Graph, name: string, args: Record<string, unknown>) =>
  await g.apply(
    await tools[name]!(
      { entity: { eid: 'c1' }, call: { args } },
      g,
    ) as Bundle[],
  )
let ids = (rows: Bundle[]) => rows.map((b) => b.entity.eid).sort()

// An idea `a`, an idea `b`, and work somebody asked for.
let seeded = () => {
  let { g } = teamGraph()
  g.install()
  g.apply([
    { entity: { eid: 'a' }, task: {}, proposed: {} },
    { entity: { eid: 'b' }, task: {}, proposed: {} },
    { entity: { eid: 'work' }, task: {}, doc: { title: 'Bake bread' } },
  ])
  return g
}
let [waits, accepted, declined, begun, page] = Array.from({ length: 5 }, seeded)
let { g: filing } = teamGraph()
filing.install()

test('task_new marks every task and step proposed, but the row that says not', async () => {
  let made = await call(filing, 'task_new', {
    title: 'Idea',
    proposed: true,
    steps: ['One', { title: 'Two', proposed: false }],
  })
  equal(
    made.filter((b) => b.task).map((b) => !!b.proposed),
    [true, true, false],
  )
})

test('a proposal is neither ready nor listed as open work', async () => {
  equal(ids(await ready(waits)), ['work'])
  let listed = await tools.task_list!(
    { entity: { eid: 'c1' }, call: { args: {} } },
    waits,
  ) as Bundle[]
  equal(ids(listed), ['work'])
})

test('accepting several at once makes them ready', async () => {
  await call(accepted, 'task_decide', { tasks: ['a', 'b'] })
  equal(ids(await ready(accepted)), ['a', 'b', 'work'])
})

test('declining cancels, and accepting it after all reopens it', async () => {
  let status = async () =>
    statusOf(declined.vocab, (await declined.get(['a']))[0])
  await call(declined, 'task_decide', { tasks: ['a'], verdict: 'declined' })
  equal(await status(), 'cancelled')
  await call(declined, 'task_decide', { tasks: ['a'] })
  equal(await status(), 'open')
})

test('starting a proposal accepts it', async () => {
  await call(begun, 'task_update', { task: 'a', status: 'wip' })
  let [row] = await begun.get(['a'])
  equal((row.decided as { verdict: string }).verdict, 'approved')
  await call(begun, 'task_update', { task: 'a', status: 'open' })
  equal(ids(await ready(begun)), ['a', 'work'])
})

test('the Tasks page asks for proposals apart from its open work', async () => {
  // Without filing, whose `queue` ranking @yaks/ram does not have.
  let asks = asksOf((name) => name != 'filed' && !!page.vocab.comp(name))
  equal(ids(await page.read(whole(asks.tasks))), ['work'])
  let proposals = await page.read(whole(asks.proposals))
  equal(ids(proposals), ['a', 'b'])
  equal(taskItem(proposals[0], 'me')?.state, 'Proposed')
})

test('a printed status says proposed until the task is accepted', () => {
  let idea = { entity: { eid: 'a' }, task: {}, proposed: {} }
  let printed = (b: Bundle) => render(views, b, 'Status', page.vocab)
  equal(printed(idea), 'proposed')
  equal(printed({ ...idea, decided: { verdict: 'approved' } }), 'open')
})
