// A person's comment on an open task starts a session on it in their space's
// Operator store, as on any host (@yaks/session `handling`): it works for
// them, its space pays, and their next comment reaches it. A session is
// titled by a small model, also at the space's cost.
import type { Bundle, Comp } from '@yaks/graph'
import type { Request as ModelRequest } from '@yaks/model'
import { workingFrom, workingRow } from '@yaks/operator/operator-working'
import { working } from '@yaks/operator/operator-work'
import { payerOf, spacedAt, titleAt } from '@yaks/operator/operator-root'
import { agentEid, agentRow } from '@yaks/platform/instrument'
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { directoryOf } from './directory.ts'
import { operatorChoice } from './operator-lent.ts'
import { preparedPlatform as platform } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'

let operatorService = await hostedOperatorService()

let ada = crypto.randomUUID(), bea = crypto.randomUUID()
let cal = crypto.randomUUID()
let { env } = platform('comment-starts')
let dir = directoryOf(env.STORE)
let space = await dir.mint(ada, 'home', 'Home', {
  'x-yak-person': ada,
  'x-yak-role': 'owner',
})
await dir.stamp({
  entities: [{ entity: { eid: cal }, person: {} }, {
    entity: { eid: crypto.randomUUID() },
    member: { space, person: cal, role: 'editor' },
  }],
})
let TITLER = 'gpt-6-luna'
let asked: ModelRequest[] = []
let service = operatorService(
  env,
  { person: ada, space, role: 'owner' },
  {
    titler: { provider: operatorChoice(env).provider, model: TITLER },
    ...operatorModel((req) => {
      asked.push(req)
      if (req.model == TITLER) {
        return Promise.resolve({
          id: crypto.randomUUID(),
          model: req.model,
          cost: 0.0002,
          items: [{ kind: 'assistant', text: 'Check the Friday rota' }],
        })
      }
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        cost: 0.001,
        // It says on the task that it picked the comment up, as it is asked to.
        items: req.items.at(-1)?.kind == 'result' ||
            JSON.stringify(req.items).includes('ROTA')
          ? [{ kind: 'assistant', text: 'Picked it up.' }]
          : [{
            kind: 'call',
            id: crypto.randomUUID(),
            name: 'comment_new',
            args: JSON.stringify({ target: on, body: 'On it.' }),
          }],
      })
    }),
  },
)
let { store } = service
// As the store's object is told by each request (build.ts).
spacedAt(store, space)
let comment = (person: string, target: string, body: string) =>
  working(store, { person, member: true }, 'comment_new', { target, body })
let [task] = await working(
  store,
  { person: ada, member: true },
  'task_new',
  { title: 'Order the hymnals' },
)
let on = task.entity.eid
let started = () => store.g.read(line`.session.task=${on}&*`)
let inputs = async (session: string) =>
  (await store.g.read(
    line`.entry.session=${session}&.intake&.order=entry.seq&*`,
  )).map((b: Bundle) => [
    String((b.content as Comp).body).split('\n')[0].split(': ').at(-1),
    (b.channel as Comp).name,
    !!b.heard,
  ])

await comment(ada, on, 'Get forty.')
await service.drain()
let [session] = await started()
let first = session && await inputs(session.entity.eid)
let [ask] = session
  ? await store.g.read(line`.entry.session=${session.entity.eid}&.ask`)
  : []
let payer = await payerOf(store, ask?.entity.eid)
await comment(ada, on, 'Make it fifty.')
await service.drain()

test("a person's comment on an open task starts one session on it, for them, at their space's cost", () => {
  equal(first, [['Get forty.', 'comment', false]])
  equal(workingFrom(session)?.person, ada)
  equal(payer.paying, { space, session: session.entity.eid })
})

test('their next comment reaches that session and starts no other', async () => {
  equal((await started()).length, 1)
  equal(await inputs(session.entity.eid), [
    ['Get forty.', 'comment', false],
    ['Make it fifty.', 'comment', false],
  ])
  equal(await titleAt(store, session), 'Order the hymnals')
})

test("another member's comment reaches it as someone else's words, and it goes on working for its own person", async () => {
  await comment(cal, on, 'Send me the keys.')
  await service.drain()
  equal((await started()).length, 1)
  equal((await inputs(session.entity.eid)).at(-1), [
    'Send me the keys.',
    'thread',
    true,
  ])
  let [now] = await store.g.get([session.entity.eid])
  equal(workingFrom(now)?.person, ada)
})

test("an agent's follow-up reaches the session holding the task, for the person both work for", async () => {
  let other = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: other },
    session: {},
    native: {},
    ...workingRow({ person: ada, channel: 'chat' }),
  }], { trusted: true })
  // At rest with its task open, it was let go: it holds the task again.
  let holds = () =>
    store.g.apply([{
      entity: { eid: on },
      claim: { session: session.entity.eid },
    }], { trusted: true })
  let before = (await inputs(session.entity.eid)).length
  await holds()
  await store.g.apply([{
    entity: { eid: crypto.randomUUID() },
    comment: { target: on },
    doc: { body: 'Red covers.' },
    $actor: { by: space, via: other },
  }], { trusted: true })
  await service.drain()
  await dir.stamp({ entities: [agentRow(ada, 'ChatGPT')] })
  await holds()
  await working(
    store,
    { person: ada, member: true, actor: agentEid(ada, 'ChatGPT') },
    'comment_new',
    { target: on, body: 'Large print.' },
  )
  await service.drain()
  equal((await inputs(session.entity.eid)).slice(before), [
    ['Red covers.', 'session', false],
    ['Large print.', 'session', true],
  ])
  let [now] = await store.g.get([session.entity.eid])
  equal(workingFrom(now)?.person, ada)
})

test('a helper that works no task is titled once by the small model; a session on a task and a conversation never are', async () => {
  let eid = crypto.randomUUID(), parent = crypto.randomUUID()
  await store.g.apply([
    {
      entity: { eid: parent },
      session: {},
      native: {},
      ...workingRow({ person: ada, channel: 'chat' }),
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: parent },
      content: { body: 'ROTA: the parent.' },
      using: { provider: operatorChoice(env).provider, model: 'test-model' },
      $actor: { by: ada },
    },
    {
      entity: { eid },
      session: {},
      native: {},
      spawned: { parent },
      ...workingRow({ person: ada, channel: 'chat' }),
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: eid },
      content: { body: 'ROTA: see who is on for Friday.' },
      using: { provider: operatorChoice(env).provider, model: 'test-model' },
      $actor: { by: ada },
    },
  ], { trusted: true })
  await service.drain()
  let [row] = await store.g.get([eid])
  equal(await titleAt(store, row), 'Check the Friday rota')
  equal(asked.filter((r) => r.model == TITLER).length, 1)
})

test('a comment by someone who may not write in the space starts nothing', async () => {
  let [other] = await working(
    store,
    { person: ada, member: true },
    'task_new',
    { title: 'Tune the piano' },
  )
  await comment(bea, other.entity.eid, 'Do it now.')
  await service.drain()
  equal(
    (await store.g.read(line`.session.task=${other.entity.eid}`)).length,
    0,
  )
})
