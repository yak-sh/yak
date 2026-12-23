// What an Operator ask carries before the person's words: its instructions
// and the schemas of the tools it is sent. The tools most turns use go whole
// and the rest by a line each until a turn loads them (@yaks/session
// `tool_load`), so a tool the platform gains costs every ask a line, not a
// schema. The ceiling is the estimate compaction uses: four characters a
// token.
import { receive } from '@yaks/platform/operator-receive'
import { askOperator } from './operator-testing.ts'
import { equal, ok, test } from '@yaks/testing'
import { line } from '@yaks/query'
import type { Item, Request as Ask } from '@yaks/model'
import { platform } from './directory-rows-probe.ts'
import { owned } from './directory-fixture.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory, operatorModel, promptOf } from './operator-testing.ts'
import { drain } from './operator-store.ts'
import { operating } from './operator.ts'
import { handleChannels } from './operator-channels.ts'
import { connected } from './located.ts'
import { BROWSER_ZONE } from '@yaks/platform/local-time'
import { CHANNEL as PLATFORM, SPEAKS } from '@yaks/platform/platform-news'
import { answering } from './operator-host.ts'
import type { Ctx } from './tools.ts'

let CEILING = 10_000

let store = operatorMemory()
let { env } = platform('operator-request')
let person = crypto.randomUUID()
let ctx: Ctx = { env, dir: directoryOf(env.STORE), person }
let space = await owned(ctx, 'request-home')

let asked: Ask[] = []
let call = (name: string, args: object): Item[] => [
  { kind: 'call', id: crypto.randomUUID(), name, args: JSON.stringify(args) },
]
let operator = operating(
  store,
  env,
  operatorModel((req) => {
    asked.push(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: asked.length == 1
        ? call('tool_load', { names: ['number_find', 'app_files'] })
        : [{ kind: 'assistant', text: 'Found one.' }],
      cost: 0.001,
    })
  }),
)
handleChannels(operator, env, { chat: () => Promise.resolve({}) })
await receive(store, {
  space,
  person,
  channel: 'chat',
}, 'Find me a phone number and add it to my app.')
await drain(store)

test('platform news says who is speaking, and its reply stays in the Operator record', async () => {
  let read = ''
  let privateStore = operatorMemory()
  let reply = 'I kept the changes with the app.'
  let operator = operating(
    privateStore,
    env,
    operatorModel((req) => {
      read = promptOf(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: reply }],
      })
    }),
  )
  handleChannels(operator, env)
  let id = await receive(
    privateStore,
    { space, person, channel: PLATFORM },
    'The platform guide changed.',
  )
  await drain(privateStore)

  let [answer] = await answering(privateStore, await privateStore.g.get([id]))
  ok(read.includes(SPEAKS + 'The platform guide changed.'))
  equal((answer.operator_answer as { text?: string })?.text, reply)
  ok(answer.delivered)
  equal(await privateStore.g.read('(.mail | .text | .notification)'), [])
})

let tokens = (req: Ask) =>
  Math.ceil(
    (JSON.stringify(req.tools).length + String(req.instructions).length) / 4,
  )
let names = (req: Ask) => req.tools.map((t) => t.name)

test(`an Operator ask carries under ${CEILING} tokens before the person's words`, () => {
  let [first] = asked
  ok(tokens(first) < CEILING, `${tokens(first)} tokens`)
})

test('an Operator ask carries code_mode whole, so a script needs no tool_load first', () => {
  let [first] = asked
  ok(names(first).includes('code_mode'))
})

test('a turn whose answer alerts nobody holds notification_send from its first ask', async () => {
  let untold = operatorMemory()
  let sent: Ask[] = []
  let operator = operating(
    untold,
    env,
    operatorModel((req) => {
      sent.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Noted.' }],
      })
    }),
  )
  handleChannels(operator, env, { chat: () => Promise.resolve({}) })
  let holds = async (channel: string) => {
    let from = sent.length
    await receive(untold, { space, person, channel }, 'T-7 was assigned.')
    await drain(untold)
    return names(sent[from]).includes('notification_send')
  }

  // Chat first: a conversation keeps sending what it was once sent.
  ok(!await holds('chat'))
  ok(await holds('machine'))
})

test('the Operator is sent tools it loads with the next ask, and lists the rest', () => {
  let [first, next] = asked
  for (let name of ['number_find', 'app_files']) {
    ok(!names(first).includes(name))
    ok(names(next).includes(name))
  }
  ok(
    first.turnContext?.some((item) =>
      item.kind == 'instruction' &&
      item.text.includes('- number_find: Find a phone number')
    ),
  )
  equal(
    names(next).filter((n) => !names(first).includes(n)),
    ['app_files', 'number_find'],
  )
})

test("each Operator ask carries a meter line: its window, and spend as a share of the space's budget", () => {
  let meter = (req: Ask) =>
    req.turnContext?.flatMap((i) =>
      i.kind == 'instruction' && i.text.includes('Meter:') ? [i.text] : []
    ) ?? []
  equal(asked.map((r) => meter(r).length), asked.map(() => 1))
  let [line] = meter(asked[1])
  for (
    let said of [
      'context window',
      "of request-home's model budget is left this month",
      'this conversation has spent',
    ]
  ) ok(line.includes(said), line)
  ok(!line.includes('$'), line)
})

test('an Operator ends a turn that keeps repeating the same refused tool call', async () => {
  let store = operatorMemory()
  let requests = 0
  let operator = operating(
    store,
    env,
    operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: ++requests < 8
          ? call('graph_query', { self: true, q: 42 })
          : [{ kind: 'assistant', text: 'Model fallback.' }],
        cost: 0.001,
      })
    ),
  )
  let home = (await ctx.dir.at(space))!
  let { session } = await askOperator(operator, { person }, home, {
    say: 'Look it up.',
  })
  await drain(store)
  let rows = await store.g.read(
    line`.entry.session=${session} * .order=entry.seq`,
  )
  equal(requests, 5)
  ok(rows.some((row) => JSON.stringify(row).includes('I stopped after')))
})

test('a new turn gets the person’s latest browser clock and relevant-zone guidance', async () => {
  let { env, dir } = platform('operator-local-time')
  let person = crypto.randomUUID()
  await dir.stamp({ entities: [{ entity: { eid: person }, person: {} }] })
  let space = (await dir.at(await owned({ dir, person }, 'clock-home')))!
  let store = operatorMemory()
  let turns: Ask[] = []
  let operator = operating(
    store,
    env,
    operatorModel((req) => {
      turns.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Here is the time.' }],
      })
    }),
  )
  for (let zone of ['Asia/Kathmandu', 'Pacific/Auckland']) {
    let req = new Request('https://yaks.app', {
      headers: { [BROWSER_ZONE]: zone },
    })
    await connected(env, person, req)
    await askOperator(operator, { person }, space, {
      say: 'What time is it for me?',
    })
    await drain(store)
    let context = turns.at(-1)?.turnContext?.flatMap((item) =>
      item.kind == 'instruction' && item.text.includes('current local time')
        ? [item.text]
        : []
    ).join('\n') ?? ''
    ok(context.includes(`(${zone})`))
    ok(
      turns.at(-1)?.instructions?.includes(
        'even if you already named the city',
      ),
    )
  }
})

test('the words carry their browser clock to the turn that answers them, before the directory keeps it', async () => {
  let { env, dir } = platform('operator-said-time')
  let person = crypto.randomUUID()
  await dir.stamp({ entities: [{ entity: { eid: person }, person: {} }] })
  let space = await owned({ dir, person }, 'said-time-home')
  let store = operatorMemory()
  let turns: Ask[] = []
  let operator = operating(
    store,
    env,
    operatorModel((req) => {
      turns.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Here is the time.' }],
      })
    }),
  )
  handleChannels(operator, env, { chat: () => Promise.resolve({}) })
  await receive(
    store,
    { space, person, channel: 'chat', zone: 'Asia/Kathmandu' },
    'What time is it for me?',
  )
  await drain(store)
  ok(JSON.stringify(turns.at(-1)?.turnContext).includes('(Asia/Kathmandu)'))
})

test('a turn carries the address of a person who gave no name, and the name they give follows them', async () => {
  let { env, dir } = platform('operator-person-name')
  let person = crypto.randomUUID()
  let store = operatorMemory()
  await dir.stamp({
    entities: [{
      entity: { eid: person },
      person: {},
      email: { address: 'seedling@example.com' },
      doc: { title: 'seedling' },
    }],
  })
  let space = await dir.own(person)
  let turns: Ask[] = []
  let operator = operating(
    store,
    env,
    operatorModel((req) => {
      turns.push(req)
      let names = req.tools.map((t) => t.name)
      let saved = req.items.some((item) =>
        item.kind == 'call' && item.name == 'name_set'
      )
      let items: Item[] =
        saved || !JSON.stringify(req.items).includes('I go by Dana')
          ? [{ kind: 'assistant', text: 'I can help with that.' }]
          : names.includes('name_set')
          ? call('name_set', { name: 'Dana' })
          : call('tool_load', { names: ['name_set'] })
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items,
      })
    }),
  )
  handleChannels(operator, env, { chat: () => Promise.resolve({}) })
  let say = async (text: string) => {
    let start = turns.length
    await receive(store, { space: space.eid, person, channel: 'chat' }, text)
    await drain(store)
    return JSON.stringify(
      turns.slice(start).flatMap((r) => r.turnContext ?? []),
    )
  }
  await say('Can you help with my garden?')
  ok((await say('I want to grow peas.')).includes('seedling@example.com'))
  await say('I go by Dana')
  equal(await dir.nameAt(person), 'Dana')
  ok((await say('When do I sow?')).includes('Their saved display name is'))
})
