import { equal, match, ok, test } from '@yaks/testing'
import type { Item } from '@yaks/model'
import { spacedAt } from '@yaks/operator/operator-root'
import { SUMMARIES } from '@yaks/operator/operator-summary-move'
import { ownCommits } from '@yaks/operator/operator-watches'
import {
  addFromPage,
  reviewTasks,
  tasksChanged,
} from '@yaks/operator/operator-tasks'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { owned } from '../../packages/directory/testing.ts'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel, promptOf } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { giving } from './channels-host.ts'
import { answerFor } from '@yaks/session/answer'
import { working } from '@yaks/operator/operator-work'

let operatorService = await hostedOperatorService()

let operatorMemory = await hostedOperatorMemory()

let { env } = platform('operator-task-review')
let person = crypto.randomUUID()
let dir = directoryOf(env.STORE)
let space = await owned({ dir, person }, 'choir')
let title = 'Print extra copies for last Sunday'
let reason = 'The service has already ended.'
let report = 'Closed the outdated printing request.'
let brief = ''
let call = (name: string, args: object): Item => ({
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
})
let replies: Item[] = []
let service = operatorService(
  env,
  { person, space, role: 'owner' },
  operatorModel((req) => {
    brief ||= promptOf(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [replies.shift() ?? { kind: 'assistant', text: report }],
    })
  }),
)
let { store } = service
let [task] = await working(store, { person, member: true }, 'task_new', {
  title,
})
let id = task.entity.eid
replies.push(
  call('tool_load', { names: ['task_update'] }),
  call('task_update', { task: id, status: 'cancelled', reason }),
)
// The space this store is, as its first session names it.
await store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  session: {},
  operator_session: { person, space },
}], { trusted: true })
let review = { g: store.g, marks: new Map([[SUMMARIES, 'done']]) }
spacedAt(review, space)
await reviewTasks(
  review,
  (eid) => dir.asked({ eid }),
  giving(service.operator, env),
)
await service.drain()

test('the background review sees the open task and its source', () => {
  ok(brief.includes(title))
  ok(brief.includes(id))
})

test('the Operator can cancel stale work with a reason during review', async () => {
  let [row] = await store.g.get([id])
  match(row, {
    task: { status: 'cancelled' },
    cancelled: { reason, by: space },
  })
})

let reviews = await store.g.read('.channel.name=tasks&.intake&*')
let answer = await answerFor(
  store.g,
  (reviews[0].entry as { session: string }).session,
  reviews[0].entity.eid,
)
let notices = await store.g.read('(.mail | .text | .notification)')

test('a task review keeps its report in the conversation without messaging the person', () => {
  equal(reviews.length, 1)
  equal(answer?.text, report)
  equal(notices, [])
})

let inbox = operatorMemory()
let state = { g: inbox.g, marks: new Map([[SUMMARIES, 'done']]) }
spacedAt(state, space)
let at = 1, due = 0
inbox.g.use(ownCommits((changes) => {
  due = tasksChanged(state, changes, at) ?? due
}))
let check = (now: number) =>
  reviewTasks(
    state,
    () => Promise.resolve(person),
    (_, words) => Promise.resolve(!!asks.push(words)),
    now,
  )
let asks: string[] = []
let requests = () => [...asks]
let pass = async () => {
  at = due
  await check(at)
  return requests()
}
let write = (tool: string, args: object) =>
  working(inbox, { person, member: true }, tool, args)
let make = (title: string) => write('task_new', { title })

await check(at)
await addFromPage(inbox, { space, person, role: 'owner' }, {
  id: crypto.randomUUID(),
  title: 'Already delivered in chat',
})
let direct = await pass()
let [held] = await write('task_new', {
  title: 'Waiting',
  blocked: 'Waiting for access',
})
let [one] = await make('First')
let [two] = await make('Second')
let [after] = await write('task_new', {
  title: 'After first',
  requires: [one.entity.eid],
})
let early = await check(at)
let batch = await pass()
let again = await pass()
await write('task_update', { task: one.entity.eid, status: 'done' })
let released = await pass()
await write('task_update', {
  task: two.entity.eid,
  status: 'cancelled',
  reason,
})
let closed = await pass()
await write('task_update', { task: two.entity.eid, status: 'open' })
let reopened = await pass()
let aside = (snoozed: { until: string } | null) =>
  inbox.g.apply([{ entity: { eid: two.entity.eid }, snoozed }], {
    trusted: true,
  })
await aside({ until: '2100-01-01T00:00:00.000Z' })
let snoozed = await pass()
await aside(null)
let resurfaced = await pass()

test('ordinary task writes wake once per burst, apart from the page’s own chat', () => {
  equal(direct, [])
  ok(early && early > 1)
  equal(batch.length, 1)
  let body = JSON.stringify(batch)
  ok(body.includes(one.entity.eid))
  ok(body.includes(two.entity.eid))
  ok(!body.includes(after.entity.eid))
  ok(!body.includes(held.entity.eid))
  equal(again, batch)
})

test('finishing a prerequisite and reopening a task release work, closing alone stays quiet', () => {
  equal(released.length, 2)
  ok(JSON.stringify(released).includes(after.entity.eid))
  equal(closed, released)
  equal(reopened.length, 3)
})

test('a snoozed task is left alone, and handed over again once it is back', () => {
  equal(snoozed, reopened)
  equal(resurfaced.length, reopened.length + 1)
  ok(resurfaced.at(-1)!.includes(two.entity.eid))
})

// A store that has yet to name its summaries shows a member no shared task.
let owing = operatorMemory(), owed = new Map<string, string>()
let late: string[] = []
spacedAt({ g: owing.g, marks: owed }, space)
let [unseen] = await working(owing, { person, member: true }, 'task_new', {
  title: 'Order new hymnals',
})
let lateReview = (now: number) =>
  reviewTasks(
    { g: owing.g, marks: owed },
    () => Promise.resolve(person),
    (_, words) => Promise.resolve(!!late.push(words)),
    now,
  )

test('a task waits for its review until the store can show it', async () => {
  let again = await lateReview(1)
  equal(late, [])
  ok(again != null && again > 1)
  owed.set(SUMMARIES, 'done')
  await lateReview(again!)
  equal(late.length, 1)
  ok(late[0].includes(unseen.entity.eid))
})
