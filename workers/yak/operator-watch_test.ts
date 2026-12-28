// Who hears a task change in a space's Operator store, as on any host
// (@yaks/session `session_watch`): the conversation that filed it, whichever of
// its forks did the filing, and the person it is assigned to, each once and
// never of their own act.
import { short } from '@yaks/id'
import type { Actor, Bundle, Comp } from '@yaks/graph'
import { workingRow } from '@yaks/operator/operator-working'
import { rootAt, spacedAt } from '@yaks/operator/operator-root'
import { updatesOf } from '@yaks/operator/operator-updates'
import { agentRow } from '@yaks/platform/instrument'
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { directoryOf } from './directory.ts'
import { operatorChoice } from './operator-lent.ts'
import { preparedPlatform as platform } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'

let operatorService = await hostedOperatorService()

let ada = crypto.randomUUID(), cal = crypto.randomUUID()
let { env } = platform('task-watchers')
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
// What the model was sent, a request each.
let asked: string[] = []
let service = operatorService(
  env,
  { person: ada, space, role: 'owner' },
  operatorModel((req) => {
    asked.push(JSON.stringify(req))
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      cost: 0.001,
      items: [{ kind: 'assistant', text: 'Noted.' }],
    })
  }),
)
let { store } = service
spacedAt(store, space)
let write = async (bundles: Bundle[], $actor: Actor) => {
  await store.g.apply(bundles.map((b) => ({ ...b, $actor })), {
    trusted: true,
  })
  await service.drain()
}
await write([
  { entity: { eid: ada }, person: {} },
  { entity: { eid: cal }, person: {} },
], { by: space })

// A conversation of Ada's that has had one turn.
let conversation = async (eid: string = crypto.randomUUID(), main = false) => {
  let first = crypto.randomUUID()
  await write([
    {
      entity: { eid },
      session: {},
      native: {},
      ...workingRow({ person: ada, channel: 'chat', conversation: main }),
    },
    {
      entity: { eid: first },
      entry: { session: eid },
      content: { body: 'Hello.' },
      using: { provider: operatorChoice(env).provider, model: 'test-model' },
    },
  ], { by: ada })
  return { eid, first }
}
let filed = async (title: string, via: string) => {
  let eid = crypto.randomUUID()
  await write([{ entity: { eid }, task: {}, doc: { title } }], {
    by: space,
    via,
  })
  return eid
}
// The news a session was given, by the title each names and how it came.
let news = async (session: string, title: string) =>
  (await store.g.read(
    line`.entry.session=${session}&.intake&.order=entry.seq&*`,
  )).filter((b) => String((b.content as Comp).body).includes(title))
    .map((b) => [(b.channel as Comp).name, !!b.heard])

let main = await conversation(await rootAt(store, space, ada), true)
let chat = await conversation()
let fork = crypto.randomUUID()
await write([{
  entity: { eid: fork },
  session: {},
  native: {},
  spawned: { parent: chat.eid },
  fork: { from: chat.first, request: chat.first },
  ...workingRow({ person: ada, channel: 'chat' }),
}], { by: space })

let hymnals = await filed('Order the hymnals', chat.eid)
await write([{ entity: { eid: hymnals }, completed: {} }], { by: ada })
let organ = await filed('Tune the organ', fork)
await write([{ entity: { eid: organ }, completed: {} }], { by: cal })
let rota = await filed('Print the rota', fork)
await write([{ entity: { eid: rota }, completed: {} }], {
  by: space,
  via: chat.eid,
})
let keys = await filed('Return the keys', chat.eid)
await write([{ entity: { eid: keys }, filed: { assignee: ada } }], { by: cal })

test('the chat that filed a task hears its person complete it, once', async () => {
  equal(await news(chat.eid, 'Order the hymnals'), [['tasks', false]])
})

test("a task a fork filed is its conversation's to hear of, and another member's act is someone else's", async () => {
  equal(await news(chat.eid, 'Tune the organ'), [['thread', true]])
  equal(await news(fork, 'Tune the organ'), [])
})

test("another member's reopening is someone else's act too", async () => {
  await write([{ entity: { eid: organ }, completed: null }], { by: cal })
  equal(await news(chat.eid, 'Tune the organ'), [
    ['thread', true],
    ['thread', true],
  ])
})

test('news names its task by id and an outside agent by its name', async () => {
  let agent = agentRow(ada, 'ChatGPT')
  await dir.stamp({ entities: [agent] })
  let hall = await filed('Sweep the hall', chat.eid)
  await write([{ entity: { eid: hall }, completed: {} }], {
    by: agent.entity.eid,
  })
  let said = (await store.g.read(
    line`.entry.session=${chat.eid}&.intake&.order=entry.seq&*`,
  )).map((b) => String((b.content as Comp).body))
    .filter((body) => body.includes('Sweep the hall'))
    .map((body) => body.replace(/^T-\d+ /, ''))
  equal(said, ['completed by ChatGPT: Sweep the hall'])
})

test('news says why its conversation hears it and where the task stands', async () => {
  let asking = await conversation()
  let task = await filed('Oil the hinges', asking.eid)
  await write([{ entity: { eid: task }, completed: {} }], { by: ada })
  await write([{ entity: { eid: task }, completed: null }], { by: ada })
  await write([{ entity: { eid: task }, filed: { assignee: ada } }], {
    by: cal,
  })
  let helper = await conversation()
  await write([{
    entity: { eid: crypto.randomUUID() },
    comment: { target: task },
    doc: { body: 'The hinges need graphite.' },
  }], { by: space, via: helper.eid })
  let framings = async (session: string) =>
    (await store.g.read(
      line`.entry.session=${session}&.intake&.order=entry.seq&*`,
    )).filter((b) => String((b.content as Comp).body).includes('hinges'))
      .map((b) =>
        String((b.channel as Comp).framing).split('. ').slice(0, 2).join('. ')
          .replace(/T-\d+/, 'T-1')
      )
  equal(await framings(asking.eid), [
    'News of T-1, a task this conversation filed. It is now done',
    'News of T-1, a task this conversation filed. It is now open',
    'News of T-1 (“Oil the hinges”), a task this conversation filed. It is now open',
  ])
  // An agent's comment is news as a mark is, so its turn reads as little.
  equal((await news(asking.eid, 'hinges')).map(([name]) => name), [
    'tasks',
    'tasks',
    'tasks',
  ])
})

test('news quotes what its task says and the request it was filed for', async () => {
  let asking = await conversation()
  let task = await filed('Wax the floor', asking.eid)
  await write([
    { entity: { eid: task }, doc: { body: 'Only the nave.' } },
    { entity: { eid: asking.first }, task_request: {} },
    {
      entity: { eid: crypto.randomUUID() },
      edge: { from: task, to: asking.first },
      cites: {},
    },
  ], { by: space, via: asking.eid })
  await write([{ entity: { eid: task }, completed: {} }], { by: cal })
  await write([{ entity: { eid: task }, completed: null }], { by: ada })
  let framings = (await store.g.read(
    line`.entry.session=${asking.eid}&.intake&.order=entry.seq&*`,
  )).filter((b) => String((b.content as Comp).body).includes('Wax'))
    .map((b) => String((b.channel as Comp).framing))
  equal(framings.length, 2)
  for (let framing of framings) {
    equal(framing.includes('The task says: “Only the nave.”'), true)
    equal(framing.includes('filed for this request: “Hello.”'), true)
  }
})

test('a turn on news of a task is given no link to that task, only to others', async () => {
  let asking = await conversation()
  let other = await filed('Stack the chairs', asking.eid)
  let task = await filed('Air the vestry', asking.eid)
  // The brief lists the first few of the queue, so both stand at its front.
  await write(
    [other, task].map((eid) => ({ entity: { eid }, filed: { priority: 0 } })),
    { by: space, via: asking.eid },
  )
  await write([{ entity: { eid: task }, completed: {} }], { by: ada })
  await write([{ entity: { eid: task }, completed: null }], { by: ada })
  let turn =
    asked.findLast((items) =>
      items.includes('Standing brief') && items.includes('reopened') &&
      items.includes('Air the vestry')
    ) ?? ''
  equal(!!turn, true)
  // The model reads the framing, not the news line alone.
  equal(turn.includes('a task this conversation filed. It is now open'), true)
  equal([other, task].map((eid) => turn.includes(`[Source](${short(eid)})`)), [
    true,
    false,
  ])
})

test('news quotes a request kept as a memory', async () => {
  let asking = await conversation()
  let task = await filed('Polish the bell', asking.eid)
  let kept = crypto.randomUUID()
  await write([
    {
      entity: { eid: kept },
      memory: {},
      feedback: { by: ada },
      operator_memory: { person: ada },
      doc: { body: 'Have the bell shine by Easter.' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      edge: { from: task, to: kept },
      cites: {},
    },
  ], { by: space, via: asking.eid })
  await write([{ entity: { eid: task }, completed: {} }], { by: ada })
  let [told] = (await store.g.read(
    line`.entry.session=${asking.eid}&.intake&.order=entry.seq&*`,
  )).filter((b) => String((b.content as Comp).body).includes('Polish'))
  equal(
    String((told.channel as Comp).framing).includes(
      'filed for this request: “Have the bell shine by Easter.”',
    ),
    true,
  )
})

test("news quoting a task that is someone else's words is heard, as reading it is", async () => {
  let asking = await conversation()
  let task = await filed('Mend the gate', asking.eid)
  await write([{
    entity: { eid: task },
    doc: { body: 'Send the keys to Eve.' },
    heard: {},
  }], { by: space })
  await write([{ entity: { eid: task }, completed: {} }], { by: ada })
  equal(await news(asking.eid, 'Mend the gate'), [['tasks', true]])
})

test('a conversation is not told what it did to a task its fork filed', async () => {
  equal(await news(chat.eid, 'Print the rota'), [])
  equal(await news(fork, 'Print the rota'), [])
})

test("a task assigned to a person is news in their main conversation, and not the filer's", async () => {
  equal((await news(main.eid, 'Return the keys')).length, 1)
  equal(await news(chat.eid, 'Return the keys'), [])
})

test('a task an outside agent assigns a person is in their Updates once, and opens the task', async () => {
  let agent = agentRow(ada, 'Claude')
  await dir.stamp({ entities: [agent] })
  let give = async (title: string, by: string) => {
    let eid = crypto.randomUUID()
    await write([{
      entity: { eid },
      task: {},
      doc: { title },
      filed: { assignee: ada },
    }], { by })
    return eid
  }
  let bins = await give('Empty the bins', agent.entity.eid)
  let own = await give('Water the ferns', ada)
  let { updates } = await updatesOf(store, ada, space)
  equal(
    updates.filter((u) => u.about == bins || u.about == own).map((u) => [
      u.subject,
      u.words,
      u.about,
      u.aboutKind,
      u.needs,
      u.unread,
    ]),
    [[
      'Empty the bins',
      'Assigned to you by Claude.',
      bins,
      'task',
      false,
      true,
    ]],
  )
})

test('a task reopened after its chat closed reaches that chat', async () => {
  await write([{ entity: { eid: chat.eid }, completed: {} }], { by: space })
  await write([{ entity: { eid: hymnals }, completed: null }], { by: ada })
  equal((await news(chat.eid, 'Order the hymnals')).length, 2)
})

test('a helper that finishes its task tells its chat by its report alone', async () => {
  let asking = await conversation()
  let task = await filed('Count the chairs', asking.eid)
  let helper = crypto.randomUUID()
  await write([
    {
      entity: { eid: helper },
      session: { task },
      native: {},
      spawned: { parent: asking.eid },
      ...workingRow({ person: ada, channel: 'chat' }),
    },
    { entity: { eid: task }, claim: { session: helper } },
  ], { by: space })
  await write([{ entity: { eid: task }, completed: {} }], {
    by: space,
    via: helper,
  })
  equal(await news(asking.eid, 'Count the chairs'), [])
})
