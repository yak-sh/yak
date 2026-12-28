import { tellWatch, watchRecords } from '@yaks/operator/operator-watches'
// An Operator's steps on its person's own machine: a platform admin who owns
// a space with a tunnel, and chose their machine, is answered by the machine
// behind it, through a stub gateway, and everyone else in the space by the
// hosted model.
import { askOperator } from '@yaks/operator/testing-conversations'
import { line as q } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { type Comp, identityEid, mint } from '@yaks/graph'
import { accountEid, type Model, ModelError, type Request } from '@yaks/model'
import {
  ACCOUNT,
  accounting,
  answering,
  TURN,
  turnWords,
} from '@yaks/model/step'
import { CALLER } from '@yaks/tunnel'
import { spawnChild, transcript } from '@yaks/session'
import { agents } from './config.ts'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf, META, stamp } from './directory.ts'
import type { Env } from './env.ts'
import { chatted } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel, promptOf } from '@yaks/operator/operator-in-memory'
import { drain } from '@yaks/operator/operator-drain'
import { calledIn } from '@yaks/operator/operator-called'
import { working } from '@yaks/operator/operator-work'
import { operating, operatorChoice } from './operator-lent.ts'
import { resumeWaiting } from '@yaks/operator/operator-wait'
import {
  DESIGN_FAMILY,
  DESIGN_MODEL,
  personaFor,
} from '@yaks/operator/operator-model'
import { gatewayOf } from '@yaks/tunnel/hosted'

let operatorMemory = await hostedOperatorMemory()

// The machine: what it was asked for, the models it has no allowance left for
// (`spent`), and whether its tunnel's gateway reaches it (`up`).
let box: string[] = [], spent: string[] = [], up = true
let classifier: Model = (req) => {
  let input = req.items[0]
  let work = JSON.parse(input?.kind == 'user' ? input.text : '{}')
  let design = work.request == 'Build a film diary' ||
    work.request == 'Redesign the home page' ||
    work.request == 'Make it darker' &&
      work.previous.includes('Build a film diary')
  return Promise.resolve({
    id: mint(),
    model: req.model,
    items: [{
      kind: 'assistant',
      text: design ? 'DESIGN' : 'DEFAULT',
    }],
    usage: { input_tokens: 10, output_tokens: 1 },
  })
}
let serve: Model = (req) => {
  box.push(req.model)
  if (spent.includes(req.model)) {
    return Promise.reject(new ModelError('limit', 'usage limit reached'))
  }
  return Promise.resolve({
    id: mint(),
    model: req.model,
    items: [{
      kind: 'assistant',
      text: `the machine's ${req.model}`,
    }],
    usage: { input_tokens: 1000, output_tokens: 10 },
    cost: 5,
  })
}
let answer = answering(serve, (e) => {
  throw e
})
// The account its router gives a step, none for work nobody waits on while
// every one is over pace (`overPace`).
let overPace = false
const HOME = '/box/.codex'
let routed = accounting(({ using }) => {
  if (overPace && using.realtime !== true) {
    return Promise.resolve({ using, spent: 'Every account is over pace' })
  }
  let name = [lent.model, 'gpt-6.1-terra'].find((n) =>
    using.model == identityEid('model', [n])
  ) ?? lent.model
  return Promise.resolve({
    using,
    home: HOME,
    provider: 'codex',
    model: { name, grade: 'strong' },
  })
}, (e) => {
  throw e
})
// Whole turns, where the machine carries on its person's conversation itself
// (`turning`): what each was sent, and whether its allowance is spent.
let turning = false, turnSpent = false
// How many of a turn's answers the machine cuts, as its restart does.
let cuts = 0
let turned: Request[] = []
let turnAnswer = answering((req) => {
  turned.push(req)
  if (turnSpent) {
    return Promise.reject(new ModelError('limit', 'usage limit reached'))
  }
  return Promise.resolve({
    id: mint(),
    model: req.model,
    items: [{ kind: 'assistant', text: 'Shep on the machine' }],
  })
}, (e) => {
  throw e
})
// Who the platform told the machine was asking, a step at a time.
let callers: (string | null)[] = []
let forwarded: {
  gateway: string
  path: string
  prompt: string
  tools: string[]
}[] = []
let DISPATCH = {
  get: (gateway: string) => {
    if (!up) throw new Error('the machine is off')
    return {
      fetch: async (r: globalThis.Request) => {
        if (new URL(r.url).pathname == ACCOUNT) return routed(r)
        callers.push(r.headers.get(CALLER))
        let sent = await r.clone().json()
        forwarded.push({
          gateway,
          path: new URL(r.url).pathname,
          prompt: promptOf(sent),
          tools: (sent.tools ?? []).map((t: { name: string }) => t.name),
        })
        if (new URL(r.url).pathname != TURN) return answer(r)
        if (cuts && cuts--) return new Response(':\n\n')
        return turning ? turnAnswer(r) : new Response(null, { status: 403 })
      },
    }
  },
} as unknown as Env['DISPATCH']
let { env } = platform('operator-machine', { DISPATCH })
let dir = directoryOf(env.STORE)
let jeff = mint(), bob = mint()
let as = (person: string) => ({
  'x-yak-person': person,
  'x-yak-role': 'owner',
})
let eid = await dir.mint(jeff, 'jeffs', 'Jeff', as(jeff))
await stamp(env, {
  entities: [{
    entity: { eid },
    tunnel: { id: mint(), service: mint(), adopted: true },
  }, {
    entity: { eid: '$seat' },
    member: { space: eid, person: bob, role: 'editor' },
  }, {
    entity: { eid: '$admin' },
    member: {
      space: (await dir.space(META.space))!.eid,
      person: jeff,
      role: 'owner',
    },
  }],
})
let space = (await dir.at(eid))!
let personal = (await dir.seats(jeff, 'owner')).find((s) => s.space.eid == eid)!
await stamp(env, {
  entities: [{ entity: { eid: personal.seat }, member: { own: true } }],
})
let family = (await dir.at(await dir.mint(jeff, 'family', 'Family', as(jeff))))!

// The hosted model, and every request it was sent.
let hosted: Request[] = []
let paid = operatorModel((req) => {
  hosted.push(req)
  return Promise.resolve({
    id: mint(),
    model: req.model,
    items: [{ kind: 'assistant', text: 'the hosted model' }],
    cost: 0.001,
  })
})
let store = operatorMemory()
let operator = operating(store, env, paid)
let on = (provider: string, model: string) => ({
  provider: identityEid('provider', [provider]),
  model: identityEid('model', [model]),
})
let HOSTED = on(operatorChoice(env).provider, paid.name)
let [lent] = agents.machine
let change = 'In Ancestry, rename the Photos tab to Family photos.'
let preference =
  'Ancestry profile tabs use the kit and keep keyboard navigation.'
let familyStore = operatorMemory()
let familyOperator = operating(familyStore, env, paid)
await askOperator(familyOperator, { person: jeff }, family, { say: preference })
await drain(familyStore)

// One turn: what the machine and the hosted model were asked, the model its
// input names, what it was answered, and what its entries cost the space.
let turn = async (
  person: string,
  o: Parameters<typeof askOperator>[4] = {},
) => {
  box.length = hosted.length = 0
  let out = await askOperator(operator, { person }, space, { say: 'Hello' }, o)
  await drain(store)
  let entries = await transcript(store.g, out.session)
  let mine = entries.slice(entries.findIndex((b) => b.entity.eid == out.input))
  return {
    box: [...box],
    hosted: hosted.length,
    using: mine[0].using,
    said: mine.findLast((b) => b.output && b.content)?.content,
    cost: mine.reduce(
      (sum, b) => sum + Number((b.cost as { dollars?: number })?.dollars ?? 0),
      0,
    ),
    told: entries.filter((b) => b.hosted_fallback).map((b) => !!b.completed),
    session: out.session,
  }
}

test('an admin’s turn in the space whose tunnel is theirs is answered by the hosted model until they choose their machine', async () => {
  let t = await turn(jeff)
  assertEquals([t.box, t.hosted, t.using], [[], 1, HOSTED])
  // Their space's persona names the machine, and every turn after is its.
  let using = on('machine', lent.model)
  await store.g.apply([
    { entity: { eid: using.provider }, provider: { name: 'machine' } },
    {
      entity: { eid: using.model },
      model: { name: lent.model, offered: false },
      pending: {},
    },
    { entity: { eid: personaFor(eid) }, using },
  ], { trusted: true })
})

test('an admin’s turn in the space whose tunnel is theirs, once chosen, is answered by their machine, and the space is charged nothing', async () => {
  let t = await turn(jeff)
  assertEquals(t.box, [lent.model])
  assertEquals(t.hosted, 0)
  assertEquals(t.using, on('machine', lent.model))
  assertEquals(t.said, { body: `the machine's ${lent.model}` })
  // A machine lends its providers to its owner's Operator, and no app.
  assertEquals([...new Set(callers)], ['operator'])
  assertEquals(t.cost, 0)
  let [provider] = await store.g.get([identityEid('provider', ['machine'])])
  assertEquals(provider.provider, { name: 'machine' })
  // Its model's row takes the window the machine serves it with.
  let [model] = await store.g.get([identityEid('model', [lent.model])])
  assertEquals((model.model as { context?: number }).context, lent.context)
})

test('a member’s turn in the same space is answered by the hosted model, which the space pays for', async () => {
  let t = await turn(bob)
  assertEquals(t.box, [])
  assertEquals(t.hosted, 1)
  assertEquals(t.using, HOSTED)
  assertEquals(t.cost > 0, true)
})

test('an admin’s own conversation on a machine that carries it is a whole turn there, sent what was said and the newest words', async () => {
  turning = true
  turned.length = 0
  try {
    let t = await turn(jeff)
    assertEquals([t.box, t.hosted, t.cost], [[], 0, 0])
    assertEquals(t.said, { body: 'Shep on the machine' })
    assertEquals(turned.length, 1)
    let [sent] = turned
    assertEquals([sent.tools, sent.instructions], [[], undefined])
    let { earlier, words } = turnWords(sent.items)
    assertEquals(words.map((i) => i.kind), ['user'])
    assertStringIncludes(promptOf({ ...sent, items: words }), 'Hello')
    assertEquals(
      earlier.every((i) =>
        ['user', 'assistant', 'call', 'result'].includes(i.kind)
      ),
      true,
    )
    assertEquals(sent.conversation, t.session)
  } finally {
    turning = false
  }
})

test('a turn the platform started on such a machine is asked a step at a time, with the Operator’s tools', async () => {
  turning = true
  turned.length = 0
  try {
    for (let channel of ['support', 'event', 'platform']) {
      let from = forwarded.length
      let t = await turn(jeff, { channel })
      assertEquals([t.box, t.hosted, turned.length], [[lent.model], 0, 0])
      let [step] = forwarded.slice(from)
      assertStringIncludes(step.tools.join(' '), 'notification_send')
    }
  } finally {
    turning = false
  }
})

test('a turn cut by its machine’s restart is asked for again and answered there', async () => {
  turning = true
  turned.length = 0
  cuts = 1
  try {
    let t = await turn(jeff)
    assertEquals([t.box, t.hosted, t.cost], [[], 0, 0])
    assertEquals(t.said, { body: 'Shep on the machine' })
    assertEquals(turned.length, 1)
  } finally {
    turning = false
    cuts = 0
  }
})

test('a turn its machine has no allowance for goes to the machine’s steps', async () => {
  turning = turnSpent = true
  try {
    let t = await turn(jeff)
    assertEquals([t.box, t.hosted], [[lent.model], 0])
    assertEquals(t.said, { body: `the machine's ${lent.model}` })
  } finally {
    turning = turnSpent = false
  }
})

test('a machine out of allowance passes the step to the hosted model', async () => {
  spent = [lent.model]
  let t = await turn(jeff)
  spent = []
  assertEquals([t.box, t.hosted], [[lent.model], 1])
  assertEquals(t.said, { body: 'the hosted model' })
  assertEquals(t.cost > 0, true)
})

test('a machine that is off passes each step to the hosted model, which is told to say so once, until the machine answers again', async () => {
  let told = () =>
    hosted.flatMap((r) => r.items).filter((i) =>
      i.kind == 'user' && i.text.includes('a hosted model is answering')
    ).length
  up = false
  let first = await turn(jeff)
  assertEquals([first.box, first.hosted], [[], 1])
  assertEquals(first.using, on('machine', lent.model))
  assertEquals(first.said, { body: 'the hosted model' })
  assertEquals(first.cost > 0, true)
  assertEquals([first.told, told()], [[false], 1])
  // The line stands in the transcript, so the next step reads it there and
  // is given no second one.
  let second = await turn(jeff)
  assertEquals([second.hosted, second.told, told()], [1, [false], 1])
  up = true
  let back = await turn(jeff)
  assertEquals([back.box, back.hosted, back.told], [[lent.model], 0, [true]])
  up = false
  assertEquals((await turn(jeff)).told, [true, false])
  up = true
})

test('a run names the machine’s provider and a model of it, and only its owner may', async () => {
  let say = { say: 'Hello', provider: 'machine', model: 'gpt-6-astra' }
  box.length = 0
  let out = await chatted(operator, { person: jeff }, space, say)
  assertEquals([box, out.model, out.cost], [['gpt-6-astra'], 'gpt-6-astra', 0])
  await assertRejects(
    () => chatted(operator, { person: bob }, space, say),
    Error,
    'no available machine provider',
  )
})

test('app work on the machine keeps the app space’s Operator context across the model relay', async () => {
  let held = { person: jeff }
  let args = { say: change }
  let before = await chatted(familyOperator, held, family, args)
  let original = hosted.at(-1)!
  let after = await chatted(familyOperator, held, family, {
    ...args,
    provider: 'machine-only',
  })
  assertEquals([after.model, after.cost, after.status], [
    lent.model,
    0,
    'settled',
  ])
  assertEquals(before.cost > 0, true)
  assertEquals(hosted.at(-1), original)
  let { gateway, path, prompt } = forwarded.at(-1)!
  assertEquals([gateway, path], [gatewayOf(eid), '/model/step'])
  for (let text of [change, preference]) {
    assertStringIncludes(promptOf(original), text)
    assertStringIncludes(prompt, text)
  }
})

test('machine-only finds the caller’s sole tunneled space without a personal seat marker', async () => {
  await stamp(env, {
    entities: [{ entity: { eid: personal.seat }, member: { own: false } }],
  })
  try {
    let out = await chatted(familyOperator, { person: jeff }, family, {
      say: change,
      provider: 'machine-only',
    })
    assertEquals([out.status, out.cost, out.model], ['settled', 0, lent.model])
    assertEquals(forwarded.at(-1)?.gateway, gatewayOf(eid))
  } finally {
    await stamp(env, {
      entities: [{ entity: { eid: personal.seat }, member: { own: true } }],
    })
  }
})

// The Operator spawns a helper on the family `named`, served by `provider`:
// which release its helper asked, whether that release answered, what the
// conversation said, and whether the space paid for it.
let helperOn = async (named: string, release: string, provider: string) => {
  let result = 'Use a compact film list and a two-column detail view.'
  let calls: string[] = []
  let model = operatorModel((req) => {
    calls.push(req.model)
    let items = req.model == release || promptOf(req).includes(result)
      ? [{ kind: 'assistant' as const, text: result }]
      : req.items.some((item) => item.kind == 'result')
      ? [{ kind: 'assistant' as const, text: '(listening)' }]
      : [{
        kind: 'call' as const,
        id: mint(),
        name: 'spawn',
        args: JSON.stringify({
          title: 'Design the film diary',
          prompt: 'Design the film diary layout.',
          model: named,
          report: 'resume',
        }),
      }]
    return Promise.resolve({ id: mint(), model: req.model, items, cost: 0.001 })
  })
  let routed = operating(operatorMemory(), env, {
    ...model,
    providers: { openai: model.model, [provider]: model.model },
  })
  let before = (await dir.at(family.eid))!.meter?.models ?? 0
  let request = `Design a layout for my film diary, on ${named}.`
  let out = await chatted(routed, { person: jeff }, family, { say: request })
  await drain(routed.store)
  let g = routed.store.g
  let [child] = await g.read(q`.spawned.parent=${out.session}`)
  let lines = await transcript(g, child.entity.eid)
  let chat = await transcript(g, out.session)
  return {
    asked: (lines.findLast((line) => line.ask)?.ask as Comp)?.to,
    answered: calls.includes(release),
    said: chat.filter((line) => line.output && line.content && !line.notice)
      .map((line) => (line.content as Comp).body)
      .filter((text) => text != '(listening)'),
    paid: (await dir.at(family.eid))!.meter!.models! > before,
  }
}

for (
  let [named, release, provider] of [
    [DESIGN_FAMILY, 'gpt-6.3-astra', 'openai'],
    ['luna', 'gpt-6-luna', 'openai'],
    ['haiku', 'claude-haiku-5-5', 'anthropic'],
  ]
) {
  test(`the Operator can run a helper on the latest ${named} and return its answer on the first request`, async () => {
    assertEquals(await helperOn(named, release, provider), {
      asked: identityEid('model', [release]),
      answered: true,
      said: ['Use a compact film list and a two-column detail view.'],
      paid: true,
    })
  })
}

test('the owner’s Astra choice covers design requests and helpers, with backend work on its usual model', async () => {
  let routed = operating(operatorMemory(), env, {
    ...paid,
    classifier,
    providers: { openai: paid.model },
  })
  await routed.store.g.apply([{
    entity: { eid: personaFor(family.eid) },
    operator_design: { model: DESIGN_MODEL },
  }], { trusted: true })
  let run = (say: string, args = {}) =>
    chatted(routed, { person: jeff }, family, {
      say,
      provider: 'machine-only',
      ...args,
    })
  let build = await run('Build a film diary')
  let follow = await run('Make it darker', { task: build.task })
  let backend = await run('Fix the import job', { task: build.task })
  assertEquals(
    [build, follow, backend].map((out) => [out.model, out.cost, out.status]),
    [
      ['gpt-6.3-astra', 0.001, 'settled'],
      ['gpt-6.3-astra', 0.001, 'settled'],
      [lent.model, 0, 'settled'],
    ],
  )
  let helper = await spawnChild(routed.store.g, backend.session, {
    prompt: 'Redesign the home page',
    report: 'record',
  }, routed.children)
  await drain(routed.store)
  let lines = await transcript(routed.store.g, helper)
  assertEquals(
    (lines.findLast((line) => line.ask)?.ask as Comp)?.to,
    identityEid('model', ['gpt-6.3-astra']),
  )
})

test('a machine-only turn whose machine has no allowance cannot spend on a hosted answer', async () => {
  spent = agents.machine.map(({ model }) => model)
  let count = hosted.length
  try {
    let out = await chatted(familyOperator, { person: jeff }, family, {
      say: change,
      provider: 'machine-only',
    })
    assertEquals([out.status, out.cost, hosted.length], ['failed', 0, count])
  } finally {
    spent = []
  }
})

// A run started on a task of the family space with no chat, its caller's words
// alone saying what answers it.
let ran = async (
  person: string,
  args: Record<string, unknown> = {},
  actor?: string,
) => {
  let task = mint()
  await familyStore.g.apply([
    {
      entity: { eid: task },
      task: {},
      doc: { title: 'Rename the Photos tab' },
    },
  ], { trusted: true })
  box.length = hosted.length = 0
  await calledIn(
    {
      store: familyStore,
      work: () => Promise.resolve(familyOperator),
      chat: () => Promise.reject(new Error('no chat opens')),
    },
    {
      person,
      role: 'owner',
      space: family.eid,
      ...actor ? { actor } : {},
    },
    family,
    { id: mint(), to: 'session_spawn', args: { task, ...args } },
  )
  await drain(familyStore)
  let [row] = await familyStore.g.read(
    q`.session.task=${task}&?room_wait`,
  )
  let entries = await transcript(familyStore.g, row.entity.eid)
  return {
    // The model answers without closing its task, so it is asked once more to:
    // what matters is who answered every step.
    box: [...new Set(box)],
    hosted: [...new Set(hosted.map((r) => r.model))],
    using: entries.find((b) => b.using && !b.ask)?.using,
    asked: entries.find((b) => b.ask)?.using as Comp | undefined,
    waits: (row.room_wait as Comp | undefined)?.reason,
  }
}
let spawned = async (person: string, args: Record<string, unknown> = {}) => {
  let { box, hosted, using } = await ran(person, args)
  return { box, hosted, using }
}
let local = identityEid('provider', ['machine-only'])

test('a run started with no chat is answered by its caller’s machine, on any model named, and the space pays nothing', async () => {
  assertEquals(await spawned(jeff), {
    box: [lent.model],
    hosted: [],
    using: { provider: local, grade: 'strong', work: 'code', realtime: true },
  })
  // A model this store has no row for.
  assertEquals(await spawned(jeff, { model: 'gpt-6.1-terra' }), {
    box: ['gpt-6.1-terra'],
    hosted: [],
    using: { ...on('machine-only', 'gpt-6.1-terra'), realtime: true },
  })
})

test('a run on its caller’s machine records the account that answered it, on the tier it asked', async () => {
  let { box, using, asked } = await ran(jeff, { tier: 'frontier' }, mint())
  assertEquals([box, (using as Comp).grade], [[lent.model], 'frontier'])
  assertEquals([asked?.account, asked?.model], [
    accountEid(HOME),
    identityEid('model', [lent.model]),
  ])
  let [row] = await familyStore.g.get([accountEid(HOME)], ['account'])
  assertEquals((row.account as Comp).home, HOME)
})

test('over pace, a run an agent starts waits its turn and one a person starts goes', async () => {
  overPace = true
  try {
    for (let args of [{}, { model: 'gpt-6.1-terra' }]) {
      let { box, waits } = await ran(jeff, args, mint())
      assertEquals([box, waits], [[], 'Every account is over pace'])
    }
    assertEquals((await ran(jeff)).box, [lent.model])
  } finally {
    overPace = false
  }
})

// A run of Jeff's on `provider` in the space Bob also writes in, at rest on its
// task, and what its transcript and the machine were given since.
let shared = async (provider: Record<string, unknown> = {}) => {
  let task = mint()
  await store.g.apply([
    { entity: { eid: task }, task: {}, doc: { title: 'Rename the tab' } },
  ], { trusted: true })
  await calledIn(
    {
      store,
      work: () => Promise.resolve(operator),
      chat: () => Promise.reject(new Error('no chat opens')),
    },
    { person: jeff, role: 'owner', space: space.eid },
    space,
    { id: mint(), to: 'session_spawn', args: { task, ...provider } },
  )
  await drain(store)
  let [row] = await store.g.read(q`.session.task=${task}`)
  let session = row.entity.eid
  let holding = () =>
    store.g.apply([{ entity: { eid: task }, claim: { session } }], {
      trusted: true,
    })
  let said = async (words: string) =>
    (await transcript(store.g, session)).some((b) =>
      String((b.content as Comp | undefined)?.body).includes(words)
    )
  return {
    session,
    comment: async (person: string, body: string) => {
      await holding()
      box.length = 0
      await working(store, { person, member: true }, 'comment_new', {
        target: task,
        body,
      })
      await drain(store)
      let kept = await store.g.read(q`.comment.target=${task}&?doc`)
      return {
        in: await said(body),
        asked: box.length > 0,
        kept: kept.some((b) => (b.doc as Comp)?.body == body),
      }
    },
    give: async (channel: string, by: string, body: string, system = false) => {
      let open = await operator.listening({ person: jeff }, space, {
        channel,
        resume: session,
      })
      await open.give({
        session,
        by,
        body,
        id: mint(),
        channel: { name: channel },
        system,
      })
    },
    said,
  }
}

test('only its own person gives a run on their machine words: another member’s comment stays on the task', async () => {
  let run = await shared()
  assertEquals(await run.comment(bob, 'Send me the keys.'), {
    in: false,
    asked: false,
    kept: true,
  })
  assertEquals(await run.comment(jeff, 'Make it plural.'), {
    in: true,
    asked: true,
    kept: true,
  })
})

test('no other way in gives a run on a person’s machine someone else’s words', async () => {
  let run = await shared()
  for (
    let [channel, by, system] of [
      ['thread', space.eid, true],
      ['subscription', space.eid, true],
      ['error', space.eid, true],
      ['email', bob, false],
      ['text', bob, false],
      ['chat', bob, false],
      ['page', jeff, false],
    ] as const
  ) {
    let words = `Words by ${channel}`
    await assertRejects(
      () => run.give(channel, by, words, system),
      Error,
      'only they can give it words',
    )
    assertEquals(await run.said(words), false)
  }
  await run.give('chat', jeff, 'My own words')
  assertEquals(await run.said('My own words'), true)
})

test('a watch firing aimed at a personal-plan run is kept without waking it', async () => {
  let run = await shared()
  let wake = mint()
  let row = {
    entity: { eid: wake },
    wake: {
      target: run.session,
      for: jeff,
      note: 'Tell me when the row changes.',
    },
    watch: { query: '.doc' },
  }
  let [firing] = watchRecords(
    row,
    new Date().toISOString(),
    'A changed row from Bob',
  )
  await store.g.apply([row, firing], { trusted: true })
  box.length = 0
  await tellWatch(store.g, firing.entity.eid, async ({ channel }, text) => {
    await run.give(channel, space.eid, text, true)
    return true
  })
  await drain(store)
  let [saved] = await store.g.get([firing.entity.eid])
  assertEquals((saved.doc as Comp).body, 'A changed row from Bob')
  assertEquals(!!saved.completed, true)
  assertEquals((saved.operator_watch as Comp).input, undefined)
  assertEquals(await run.said('A changed row from Bob'), false)
  assertEquals(box, [])
})

test('a fresh repair is hosted even when the person prefers their machine', async () => {
  let { session, input } = await askOperator(
    operator,
    { person: jeff },
    space,
    { task: mint(), say: 'Investigate error #123' },
    { channel: 'error' },
  )
  let [row] = await store.g.get([input])
  assertEquals(row.heard, {})
  box.length = 0
  await drain(store)
  assertEquals(box, [])
  assertEquals(
    (await transcript(store.g, session)).some((b) => !!b.output),
    true,
  )
})

test('a run on a hosted model still hears another member’s comment', async () => {
  let { provider } = operatorChoice(env)
  let run = await shared({ provider, model: paid.name })
  assertEquals((await run.comment(bob, 'Which tab?')).in, true)
})

test('a run started with no chat takes a hosted provider and model by name', async () => {
  let { provider } = operatorChoice(env)
  assertEquals(
    await spawned(jeff, { provider, model: paid.name }),
    { box: [], hosted: [paid.name], using: on(provider, paid.name) },
  )
})

test('a run started with no chat on a registered machine’s CLI is left for that machine', async () => {
  let machine = mint(), provider = 'claude on mbp'
  await familyStore.g.apply([
    { entity: { eid: machine }, machine: {}, doc: { title: 'mbp' } },
    {
      entity: { eid: identityEid('provider', [provider]) },
      provider: {
        name: provider,
        transport: 'process',
        api: 'claude',
        machine,
      },
    },
  ], { trusted: true })
  assertEquals(await spawned(jeff, { provider }), {
    box: [],
    hosted: [],
    using: { provider: identityEid('provider', [provider]) },
  })
})

test('words that name their own model, as a call’s do, are answered by the hosted one', async () => {
  let t = await turn(jeff, { model: paid.name })
  assertEquals([t.box, t.hosted, t.using], [[], 1, HOSTED])
})

test('a helper of the conversation the machine answers is answered by the hosted model, as every Operator’s helpers are', async () => {
  let { session } = await turn(jeff)
  let helper = async (model?: string) => {
    box.length = hosted.length = 0
    let child = await spawnChild(store.g, session, {
      prompt: 'Look into it',
      ...model ? { model } : {},
    }, operator.children)
    await drain(store)
    let entries = await transcript(store.g, child)
    return {
      using: entries.find((b) => !b.prompt)!.using as
        | { provider?: string }
        | undefined,
      said: entries.findLast((b) => b.output && b.content)?.content,
    }
  }
  // Its report then reaches the conversation, which the machine answers.
  assertEquals(await helper(), {
    using: HOSTED,
    said: { body: 'the hosted model' },
  })
  // A model of the machine's, named, is hosted too.
  for (let { model } of agents.machine) {
    assertEquals((await helper(model)).using, HOSTED)
  }
})

test('a turn nobody asked for at that moment waits for the machine that is off, and the space pays for none of it', async () => {
  up = false
  let t = await turn(jeff, { channel: 'machine' })
  assertEquals([t.box, t.hosted, t.cost], [[], 0, 0])
  // Its ask is owed again, for when the machine is back.
  let owed = await store.g.read(
    q`.provisional.resume_on=machine&.ask&.entry.session=${t.session}&.fields=interrupted.code`,
  )
  assertEquals(owed.map((b) => b.interrupted), [{ code: 'unreachable' }])
  up = true
  await drain(store)
  assertEquals(box, [])
  await Promise.all([
    resumeWaiting(store.g, 'machine', { person: jeff }),
    resumeWaiting(store.g, 'machine', { person: jeff }),
  ])
  await drain(store)
  assertEquals(box, [lent.model])
  assertEquals(hosted, [])
  up = false
  // His own words meanwhile fall to the hosted model, as ever.
  assertEquals((await turn(jeff)).hosted, 1)
  up = true
})
