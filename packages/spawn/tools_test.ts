import { system } from '@yaks/fp'
import { line } from '@yaks/query'
import { clock, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { eidOf, graph, identityEid, mint } from '@yaks/graph'
import { edgeDoc, edgeKeywords, link, relation } from '@yaks/edge'
import { loadTools } from '@yaks/graph/tools'
import { loadVocab } from '@yaks/vocab'
import { human, idDoc } from '@yaks/id'
import { nameKeywords } from '@yaks/names'
import { kernelDoc, kernelKeywords, spineDoc } from '@yaks/kernel'
import { ids } from '@yaks/id/graph'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { contextDoc } from '@yaks/context/vocab'
import { docDoc } from '@yaks/doc'
import { taskDoc } from '@yaks/task'
import { projectDoc } from '@yaks/project/vocab'
import { notifyDoc } from '@yaks/notify'
import { provenanceDoc } from '@yaks/provenance'
import { accountEid, limitEid, modelDoc } from '@yaks/model'
import { personaDoc } from '@yaks/persona'
import {
  actorOf,
  carrying,
  planWait,
  planWaits,
  queued,
  reported,
  running,
  sessionDoc,
  sessions,
  startedBy,
  statusOf,
  wake,
} from '@yaks/session'
import {
  NATIVE_SUBSCRIPTIONS,
  subscriptionUsing,
} from '@yaks/session/subscription'
import { toolsDoc } from '@yaks/tools/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { fileDoc } from '@yaks/file/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { answerOf, faulted, runner, toolEid, worded } from '@yaks/tools'
import { processDoc, processes } from '@yaks/process'
import { runs } from './tools.ts'
import { spawnDoc } from './vocab.ts'
import { counting, filler, transcriptGraph } from '../session/testing.ts'

let comp = (b: Bundle | undefined, name: string) =>
  (b?.[name] ?? undefined) as Comp | undefined

// A host with every word a managed session touches, composed the way `yak
// serve` composes one: the transcript's rules, the process's, and the human
// ids every door takes.
let host = (time?: ReturnType<typeof clock>) => {
  let vocab = loadVocab(
    [
      kernelDoc,
      idDoc,
      sessionDoc,
      toolsDoc,
      modelDoc,
      fileDoc,
      machineDoc,
      personaDoc,
      processDoc,
      docDoc,
      contextDoc,
      taskDoc,
      projectDoc,
      ...time ? [effectDoc] : [],
      spawnDoc,
      edgeDoc,
      notifyDoc,
      provenanceDoc,
      wakeDoc,
    ],
    [kernelKeywords, nameKeywords, edgeKeywords],
  )
  let fx = effects(vocab, {
    clock: time && { ...system, now: time.now },
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g: Graph = graph({
    storage: ram(vocab, { number: true }),
    vocab,
    clock: time,
    plugins: [ids(vocab), sessions(), processes(), fx],
  })
  return { g, fx }
}

let P = identityEid('provider', ['fake'])
let M = identityEid('model', ['fake-1'])

// The shelf a request names: who runs it, what it serves, and the work.
let shelf = [
  { entity: { eid: P }, provider: { name: 'fake', transport: 'process' } },
  { entity: { eid: M }, model: { name: 'fake-1' } },
  {
    entity: { eid: 'the-task' },
    task: {},
    doc: { title: 'ship it', body: 'Keep the owner’s exact requirement.' },
  },
  { ...link(P, 'serves', M), serves: { name: 'fake-1' } },
]

let asked = (g: Graph, args: Record<string, unknown>): [Bundle, Graph] => [
  { entity: { eid: mint() }, call: { args } },
  g,
]

let tools = runs({}, { poll: 5 })

// A call the way a host makes one: through the runner, which resolves every
// argument the declaration marks a reference before the tool is handed it.
let through = async (
  g: Graph,
  name: string,
  args: Record<string, unknown>,
  doors = tools,
): Promise<Bundle[]> => {
  let r = runner(g, { tools: loadTools(spawnDoc, doors) })
  await r.ensure()
  let id = mint()
  let records = await r.call({
    entity: { eid: id },
    call: { to: toolEid(name), args },
  })
  if (faulted(records, id)) throw new Error(worded(answerOf(records, id)))
  return answerOf(records, id)
}

let body = (bundles: Bundle[]) =>
  String(comp(bundles[0], 'content')?.body ?? '')

test('a burst with an explicit model shares five-hour headroom across its offered accounts', async () => {
  let { g } = host()
  let claude = identityEid('provider', ['claude'])
  let codex = identityEid('provider', ['codex'])
  let bob = accountEid('/u/.claude-bob')
  let jeff = accountEid('/u/.claude-jeff')
  let openai = accountEid('/u/.codex')
  let model = identityEid('model', ['comparison'])
  let tasks = ['one', 'two', 'three', 'four'].map(() => mint())
  await g.apply([
    { entity: { eid: model }, model: { name: 'comparison' } },
    ...[claude, codex].map((p) => ({
      ...link(p, 'serves', model),
      serves: { name: 'comparison' },
    })),
    ...[claude, codex].map((eid, i) => ({
      entity: { eid },
      provider: { name: i ? 'codex' : 'claude', transport: 'process' },
    })),
    ...[
      [bob, claude, '/u/.claude-bob', 35],
      [jeff, claude, '/u/.claude-jeff', 0],
      [openai, codex, '/u/.codex', 5],
    ].flatMap(([eid, provider, home, used]) => [
      {
        entity: { eid: String(eid) },
        account: { provider, home, offered: true },
      },
      {
        entity: { eid: mint() },
        rate_limit: { account: eid, provider, used, window: 300 },
      },
    ]),
    ...tasks.map((eid) => ({ entity: { eid }, task: {} })),
  ])
  let spawn = async (task: string, provider?: string) => {
    await through(g, 'session_spawn', {
      task,
      model,
      ...provider ? { provider } : {},
    })
    let [row] = await g.get([task], ['claim'])
    let session = comp(row, 'claim')!.session
    let [request] = await g.read(
      line`.entry.session=${String(session)} .using *`,
    )
    return {
      session: String(session),
      account: comp(request, 'using')?.account,
    }
  }
  let first = await spawn(tasks[0], claude)
  assertEquals(first.account, jeff)
  let burst = await Promise.all(tasks.slice(1, 3).map((task) => spawn(task)))
  assertEquals(burst.map((res) => res.account).sort(), [jeff, openai].sort())
  await g.apply([{ entity: { eid: first.session }, session: { ended: true } }])
  assertEquals((await spawn(tasks[3], claude)).account, jeff)
})

test('work names a grade, and the plan with room runs its newest model of it', async () => {
  let { g } = host()
  let claude = identityEid('provider', ['claude'])
  let codex = identityEid('provider', ['codex'])
  let model = (name: string) => identityEid('model', [name])
  let served = [
    [claude, 'opus-5', 'strong', '2026-10-01'],
    [claude, 'opus-5-5', 'strong', '2026-11-06'],
    [claude, 'fable', 'frontier', '2026-11-13'],
    [codex, 'sol', 'strong', '2026-11-19'],
    [codex, 'astra', 'frontier', '2026-11-19'],
    [codex, 'astra-new', 'frontier', '2026-12-11'],
  ] as const
  let now = Date.now()
  let at = new Date(now - 60_000).toISOString()
  let resets = new Date(now + 80 * 3_600_000).toISOString()
  let reading = (
    provider: string,
    home: string,
    used: number,
    model?: string,
  ) => ({
    account: accountEid(home),
    provider,
    window: 10080,
    used,
    resets,
    at,
    ...model ? { model } : { overage: false, overage_at: at },
  })
  let cap = limitEid(claude, 10080, accountEid('/u/.claude'), model('fable'))
  await g.apply([
    {
      entity: { eid: claude },
      provider: { name: 'claude', transport: 'process' },
    },
    {
      entity: { eid: codex },
      provider: { name: 'codex', transport: 'process' },
    },
    ...served.flatMap(([provider, name, grade, at]) => [
      { entity: { eid: model(name) }, model: { name, grade } },
      {
        ...link(
          provider,
          name == 'astra-new' ? relation(modelDoc, 'serves') : 'serves',
          model(name),
        ),
        serves: { name },
        created: { at },
      },
    ]),
    ...[[claude, '/u/.claude', 35], [codex, '/u/.codex', 10]].flatMap((
      [provider, home, used],
    ) => [
      {
        entity: { eid: accountEid(String(home)) },
        account: { provider, home, offered: true },
      },
      {
        entity: {
          eid: limitEid(String(provider), 10080, accountEid(String(home))),
        },
        rate_limit: reading(String(provider), String(home), Number(used)),
      },
    ]),
    {
      entity: { eid: cap },
      rate_limit: reading(claude, '/u/.claude', 90, model('fable')),
    },
  ], { trusted: true })
  let spawn = async (args: Record<string, unknown>) => {
    let task = mint()
    await g.apply([{ entity: { eid: task }, task: {} }])
    await through(g, 'session_spawn', { task, ...args })
    let [row] = await g.get([task], ['claim'])
    let session = String(comp(row, 'claim')?.session)
    let [request] = await g.read(line`.entry.session=${session} .using *`)
    let using = comp(request, 'using')!
    return [using.provider, using.model]
  }
  // Coding asks a strong model, of the plan with the most room.
  assertEquals(await spawn({}), [codex, model('sol')])
  assertEquals(await spawn({ tier: 'frontier' }), [codex, model('astra-new')])
  assertEquals(
    await spawn({ provider: codex, tier: 'frontier' }),
    [codex, model('astra-new')],
  )
  assertEquals(
    await spawn({ provider: codex, model: model('astra-new') }),
    [codex, model('astra-new')],
  )
  // Design goes only where it is taken, on the frontier.
  assertEquals(await spawn({ work: 'design' }), [
    claude,
    model('fable'),
  ])
  await g.apply([{ entity: { eid: cap }, rate_limit: { used: 100 } }])
  assertEquals(await spawn({ work: 'design' }), [claude, model('opus-5-5')])
  // Security goes only to a model whose row takes it, never the newest by default.
  await assertRejects(
    () => spawn({ work: 'security' }),
    Error,
    'No subscription has verified room',
  )
  await g.apply([{
    entity: { eid: model('opus-5') },
    model: { work: ['code', 'design', 'security'] },
  }])
  assertEquals(await spawn({ work: 'security' }), [claude, model('opus-5')])
  assertEquals(await spawn({ provider: claude, work: 'security' }), [
    claude,
    model('opus-5'),
  ])
  // A named provider runs its newest model of the grade.
  assertEquals(await spawn({ provider: claude }), [
    claude,
    model('opus-5-5'),
  ])
  // A model named overrides the grade.
  assertEquals(
    await spawn({ provider: claude, tier: 'frontier', model: model('opus-5') }),
    [claude, model('opus-5')],
  )
  await assertRejects(
    () => spawn({ grade: 'small' }),
    Error,
    'No subscription has verified room',
  )
})

test('spawns skip spent windows, and an automatic spawn queues when all are exhausted', async () => {
  let { g } = host()
  let claude = identityEid('provider', ['claude'])
  let codex = identityEid('provider', ['codex'])
  let task = mint(), other = mint()
  let model = identityEid('model', ['routed'])
  let now = Date.now()
  let at = new Date(now - 60_000).toISOString()
  let resets = (h: number) => new Date(now + h * 3_600_000).toISOString()
  let plans = [
    { provider: claude, home: '/u/.claude-bob', window: 300, used: 100 },
    { provider: claude, home: '/u/.claude-jeff', window: 10080, used: 100 },
    { provider: codex, home: '/u/.codex', window: 10080, used: 30 },
  ]
  let meters = plans.map(({ provider, window, home }) =>
    limitEid(provider, window, accountEid(home))
  )
  await g.apply([
    { entity: { eid: model }, model: { name: 'routed', grade: 'strong' } },
    ...[claude, codex].map((p) => ({
      ...link(p, 'serves', model),
      serves: { name: 'routed' },
    })),
    ...[claude, codex].map((eid, i) => ({
      entity: { eid },
      provider: { name: i ? 'codex' : 'claude', transport: 'process' },
    })),
    ...plans.flatMap(({ provider, home, window, used }, i) => [
      {
        entity: { eid: accountEid(home) },
        account: { provider, home, offered: true },
      },
      {
        entity: { eid: meters[i] },
        rate_limit: {
          account: accountEid(home),
          provider,
          used,
          window,
          at,
          resets: resets(window == 300 ? 2 : 48),
          overage: provider == codex,
          overage_at: at,
        },
      },
    ]),
    ...[task, other, 'named', 'by-model'].map((eid) => ({
      entity: { eid },
      task: {},
    })),
  ])
  let spawn = (args: Record<string, unknown>) =>
    through(g, 'session_spawn', args)
  // One naming its provider and account waits for that one, claimed.
  assertStringIncludes(
    body(
      await spawn({
        task: 'named',
        provider: claude,
        account: '.claude-jeff',
      }),
    ),
    'queued for capacity (#1',
  )
  let [held] = await g.get(['named'], ['claim'])
  let [ask] = await g.read(
    line`.entry.session=${String(comp(held, 'claim')?.session)} .using *`,
  )
  assertEquals(
    [comp(ask, 'using')?.provider, comp(ask, 'using')?.only],
    [claude, true],
  )
  assertEquals((await g.get([task], ['claim']))[0].claim, undefined)
  await spawn({ task })
  let [claimed] = await g.get([task], ['claim'])
  let session = String(comp(claimed, 'claim')?.session)
  let [request] = await g.read(line`.entry.session=${session} .using *`)
  assertEquals(comp(request, 'using')?.account, accountEid('/u/.codex'))
  await g.apply([{ entity: { eid: meters[2] }, rate_limit: { used: 100 } }])
  assertStringIncludes(
    body(await spawn({ task: other })),
    'queued for capacity (#1',
  )
  assert((await g.get([other], ['claim']))[0].claim)
  assertStringIncludes(
    body(await spawn({ task: 'by-model', model })),
    'queued for capacity',
  )
})

let capacity = async () => {
  let time = clock(Date.now())
  let { g, fx } = host(time)
  let codex = identityEid('provider', ['codex'])
  let model = identityEid('model', ['routed'])
  let home = '/u/.codex'
  let account = accountEid(home)
  let meter = limitEid(codex, 10080, account)
  let started: string[] = []
  fx.handle(running(g, {
    holder: 'worker',
    clock: { ...system, now: time.now },
    tools: [],
    account: (using) =>
      subscriptionUsing(g, using!, NATIVE_SUBSCRIPTIONS, time.now()),
    model: (request) => {
      started.push(JSON.stringify(request.items))
      return Promise.resolve({
        id: mint(),
        model: request.model,
        items: [{ kind: 'assistant', text: 'done' }],
      })
    },
  }))
  await g.apply([
    { entity: { eid: 'worker' }, process: {} },
    {
      entity: { eid: codex },
      provider: { name: 'codex', transport: 'process' },
    },
    { entity: { eid: model }, model: { name: 'routed', grade: 'strong' } },
    { ...link(codex, 'serves', model), serves: { name: 'routed' } },
    {
      entity: { eid: account },
      account: { provider: codex, home, offered: true },
    },
    {
      entity: { eid: meter },
      rate_limit: {
        provider: codex,
        account,
        window: 10080,
        used: 95,
        at: new Date(time.now()).toISOString(),
        resets: new Date(time.now() + 48 * 3_600_000).toISOString(),
        overage: false,
      },
    },
    ...[1, 0].map((priority) => ({
      entity: { eid: `task-${priority}` },
      task: {},
      filed: { priority },
      doc: { title: `Priority ${priority}`, body: `Run P${priority} work.` },
    })),
  ])
  let doors = runs({}, { clock: time })
  let call = (name: string, args: Record<string, unknown>) =>
    through(g, name, args, doors)
  let spawn = async (priority: number) =>
    body(await call('session_spawn', { task: `task-${priority}` }))
  let work = async (ms = 0) => {
    await time.advance(ms)
    await fx.work(g)
    await fx.idle()
  }
  let free = () =>
    g.apply([{ entity: { eid: meter }, rate_limit: { used: 10 } }])
  let line = () => queued(g, time.now())
  return { g, call, spawn, work, free, started, line }
}

let priority = await capacity()
test('a new P0 starts before the P1 already waiting when subscription capacity frees', async () => {
  let { spawn, work, free, started, line } = priority
  assertStringIncludes(await spawn(1), 'queued for capacity (#1')
  await work()
  assertStringIncludes(await spawn(0), 'queued for capacity (#1')
  await work()
  assertEquals(started, [])
  assertEquals((await line()).map((w) => w.urgency), [2, 3])
  await free()
  await work(60_001)
  if (started.length < 2) await work(5_001)
  assertEquals(started.length, 2)
  assertStringIncludes(started[0], 'Run P0 work.')
  assertStringIncludes(started[1], 'Run P1 work.')
})

let stoppedWait = await capacity()
test('asking for a waiting task again keeps one place, and stop gives it up', async () => {
  let { call, spawn, work, free, started, line } = stoppedWait
  let first = await spawn(0)
  let [wait] = await line()
  assertEquals(await spawn(0), first)
  assertEquals(await line(), [wait])
  await call('session_stop', { session: wait.session })
  assertEquals(await line(), [])
  await free()
  await work(60_001)
  assertEquals(started, [])
})

let cancelledWait = await capacity()
test('cancelling a waiting task withdraws its start even if the claim was released first', async () => {
  let { g, spawn, work, free, started, line } = cancelledWait
  await spawn(0)
  await work()
  await g.apply([{ entity: { eid: 'task-0' }, cancelled: {}, claim: null }], {
    trusted: true,
  })
  await free()
  await work(60_001)
  assertEquals(await line(), [])
  assertEquals(started, [])
})

test('a forced spawn starts over pace as realtime work, never past a limit', async () => {
  let { g } = host()
  let claude = identityEid('provider', ['claude'])
  let model = identityEid('model', ['routed'])
  let task = mint(), other = mint()
  let home = '/u/.claude-jeff'
  let account = accountEid(home)
  let meter = limitEid(claude, 10080, account)
  let now = Date.now()
  let week = (used: number) => ({
    entity: { eid: meter },
    rate_limit: {
      account,
      provider: claude,
      used,
      window: 10080,
      at: new Date(now - 60_000).toISOString(),
      resets: new Date(now + 48 * 3_600_000).toISOString(),
      overage: false,
    },
  })
  await g.apply([
    { entity: { eid: model }, model: { name: 'routed', grade: 'strong' } },
    { ...link(claude, 'serves', model), serves: { name: 'routed' } },
    {
      entity: { eid: claude },
      provider: { name: 'claude', transport: 'process' },
    },
    {
      entity: { eid: account },
      account: { provider: claude, home, offered: true },
    },
    week(90),
    ...[task, other, 'plain', 'child', 'asked'].map((eid) => ({
      entity: { eid },
      task: {},
    })),
  ])
  let spawn = (args: Record<string, unknown>) =>
    through(g, 'session_spawn', { provider: claude, ...args })
  assertStringIncludes(body(await spawn({ task: 'plain' })), 'queued')
  let parent = mint()
  await g.apply([{ entity: { eid: parent }, session: {} }])
  let [call] = asked(g, { task: 'child', provider: claude, force: true })
  assertStringIncludes(
    body(await tools.session_spawn!({ ...call, $actor: { via: parent } }, g)),
    'queued',
  )
  await spawn({ task, force: true })
  // What the operator's live session starts is for the person it talks with.
  let live = mint()
  await g.apply([{ entity: { eid: live }, session: { operator: true } }])
  let [theirs] = asked(g, { task: 'asked', provider: claude, force: true })
  await tools.session_spawn!({ ...theirs, $actor: { via: live } }, g)
  for (let on of [task, 'asked']) {
    let session = String(
      comp((await g.get([on], ['claim']))[0], 'claim')?.session,
    )
    let [request] = await g.read(line`.entry.session=${session} .using *`)
    assertEquals(comp(request, 'using')?.realtime, true)
  }
  await g.apply([week(100)])
  await assertRejects(
    () => spawn({ task: other, force: true }),
    Error,
    'plan capacity',
  )
})

test('a spawn lands the session, the request and the lease', async () => {
  let { g } = host()
  await g.apply(shelf)
  let said = await through(g, 'session_spawn', {
    task: 'T-1',
    provider: P,
    model: M,
    effort: 'high',
  })

  let [session] = await g.read('.session&*')
  assertStringIncludes(body(said), 'spawned')
  // The request is the `using` on the transcript's first entry, and the
  // instruction says which work it is.
  let [entry] = await g.read('.using&*')
  assertEquals(comp(entry, 'using'), {
    provider: P,
    model: M,
    effort: 'high',
  })
  assertEquals(comp(entry, 'entry')?.session, session.entity.eid)
  assertEquals(comp(session, 'session')?.operator, false)
  let source = String(comp(session, 'session')?.source)
  let [request] = await g.get([source])
  assertEquals(comp(request, 'call')?.to, toolEid('session_spawn'))
  assertStringIncludes(String(comp(entry, 'content')?.body), 'ship it')
  assertStringIncludes(
    String(comp(entry, 'content')?.body),
    'Keep the owner’s exact requirement.',
  )
  // And the lease: the board says who is doing it.
  let [held] = await g.read('.claim&*')
  assertEquals(held.entity.eid, 'the-task')
  assertEquals(comp(held, 'claim')?.session, session.entity.eid)
})

let filedHost = host()
await filedHost.g.apply(shelf)

test('a spawn given a title files the task and starts its run in one write', async () => {
  let { g } = filedHost
  let said = await through(g, 'session_spawn', {
    title: 'Fix the parser',
    body: 'It drops the last token.',
    provider: P,
    model: M,
  })
  let [task] = await g.read('.claim&*')
  let [session] = await g.read('.session&*')
  let id = human(g.vocab)
  assertEquals(body(said), `${id(session)} spawned on ${id(task)}`)
  assertEquals(comp(task, 'doc')?.title, 'Fix the parser')
  assertEquals(comp(task, 'claim')?.session, session.entity.eid)
  let [entry] = await g.read('.using&*')
  assertStringIncludes(
    String(comp(entry, 'content')?.body),
    'It drops the last token.',
  )
  // Its report goes to the task, though the call that started it named none.
  await g.apply([{ entity: { eid: task.entity.eid }, claim: null }])
  assertEquals((await reported(g, session.entity.eid)).tasks, [
    task.entity.eid,
  ])
})

let chatting = host()
await chatting.g.apply([
  ...shelf,
  { entity: { eid: 'chat' }, session: {}, native: {} },
  { entity: { eid: 'outside' }, session: {} },
  {
    entity: { eid: 'said' },
    entry: { session: 'chat' },
    content: { body: 'Ship it.' },
    using: { provider: P, model: M },
  },
])

test('a spawn naming a chat starts a child of it on the task, on the chat’s own model', async () => {
  let { g } = chatting
  let [answer] = await through(g, 'session_spawn', {
    task: 'the-task',
    chat: 'chat',
    report: 'record',
  })
  let value = comp(answer, 'output')?.value as Comp
  assertEquals(value.parent, 'chat')
  let [run] = await g.get([String(value.session)])
  assertEquals(comp(run, 'spawned')?.parent, 'chat')
  assertEquals(comp(run, 'spawned')?.report, 'record')
  let [task] = await g.get(['the-task'], ['claim'])
  assertEquals(comp(task, 'claim')?.session, value.session)
  let [request] = await g.read(
    line`.entry.session=${String(value.session)} .using *`,
  )
  assertEquals(comp(request, 'using')?.model, M)
  assertStringIncludes(
    String(comp(request, 'content')?.body),
    'Keep the owner’s exact requirement.',
  )
})

test('a spawn refuses a chat it cannot report to, and what only a chat takes', async () => {
  let { g } = chatting
  for (
    let args of [
      { title: 'New', chat: 'outside' },
      { title: 'New', chat: 'chat', provider: P },
      { title: 'New', chat: 'chat', machine: 'laptop' },
      { chat: 'chat' },
      { title: 'New', provider: P, report: 'record' },
    ]
  ) await assertRejects(() => through(g, 'session_spawn', args))
  assertEquals((await g.read('.task&*')).length, 1)
})

let refusing = host()
await refusing.g.apply(shelf)

test('a spawn that is refused files no task', async () => {
  let { g } = refusing
  for (
    let args of [
      { title: 'Fix the parser' },
      { body: 'No title.', provider: P },
      { task: 'the-task', title: 'Both', provider: P },
    ]
  ) await assertRejects(() => through(g, 'session_spawn', args))
  assertEquals((await g.read('.task&*')).map((b) => b.entity.eid), ['the-task'])
  assertEquals(await g.read('.session&*'), [])
})

test('a spawn sets its alerts and limits on the run it starts', async () => {
  let { g } = host()
  await g.apply(shelf)
  await through(g, 'session_spawn', {
    task: 'T-1',
    provider: P,
    model: M,
    alert: ['$1'],
    limit: ['$4'],
  })
  let [run] = await g.read('.session&*')
  let set = (await g.read('.spend_alert&*')).map((b) => {
    let a = comp(b, 'spend_alert')!
    return [a.session, a.dollars, !!a.stop]
  })
  assertEquals(set.sort((a, b) => Number(a[1]) - Number(b[1])), [
    [run.entity.eid, 1, false],
    [run.entity.eid, 4, true],
  ])
})

test('a spawn names its account by its directory or its name, and refuses one not offered', async () => {
  let { g } = host()
  let teams = identityEid('account', ['/u/.fake-teams'])
  await g.apply([...shelf, {
    entity: { eid: teams },
    account: { home: '/u/.fake-teams', provider: P, offered: true },
  }])
  for (let account of ['.fake-teams', '/u/.fake-teams']) {
    await through(g, 'session_spawn', {
      task: 'the-task',
      provider: P,
      account,
    })
    let [entry] = await g.read('.using&*')
    assertEquals(comp(entry, 'using')?.account, teams)
    await g.apply([{ entity: { eid: 'the-task' }, claim: null }, {
      entity: { eid: entry.entity.eid },
      using: null,
    }, {
      entity: { eid: mint() },
      entry: { session: String(comp(entry, 'entry')?.session) },
      stop: {},
    }])
  }
  let refused = await assertRejects(() =>
    through(g, 'session_spawn', {
      task: 'the-task',
      provider: P,
      account: '.claude-elsewhere',
    })
  )
  assertStringIncludes(
    (refused as Error).message,
    'it is offered /u/.fake-teams',
  )
})

test('an account whose plan has ended is offered no longer', async () => {
  let { g } = host()
  await g.apply([...shelf, {
    entity: { eid: identityEid('account', ['/u/.fake-trial']) },
    account: {
      home: '/u/.fake-trial',
      provider: P,
      offered: true,
      expires: '2000-01-01T00:00:00Z',
    },
  }])
  let refused = await assertRejects(() =>
    through(g, 'session_spawn', {
      task: 'the-task',
      provider: P,
      account: '.fake-trial',
    })
  )
  assertStringIncludes(
    (refused as Error).message,
    '.fake-trial names no account offered',
  )
})

let extra = host()
await extra.g.apply(shelf)
test('an added instruction keeps the task body as the spec', async () => {
  let g = extra.g
  await tools.session_spawn!(...asked(g, {
    task: 'the-task',
    provider: P,
    instruction: 'Check the edge case too.',
  }))
  let [entry] = await g.read('.using&*')
  let instruction = String(comp(entry, 'content')?.body)
  assertStringIncludes(instruction, 'Keep the owner’s exact requirement.')
  assertStringIncludes(instruction, 'Check the edge case too.')
})

test('a new run on a task reads every ask its earlier runs were sent, oldest first, then what they reported', async () => {
  let { g } = host()
  let jeff = mint()
  let ask = (text: string, at: string, from?: string) => ({
    entity: { eid: mint() },
    doc: { body: text },
    comment: { target: 'the-task' },
    created: { at },
    ...from ? { knock: { target: mint(), from } } : {},
  })
  await g.apply([
    ...shelf,
    { entity: { eid: jeff }, doc: { title: 'Jeff' } },
    ask('Keep the hill gradient.', '2026-11-20T01:00:00Z', jeff),
    ask('A run’s own report.', '2026-11-20T02:00:00Z'),
    ask('Animate the mascot per section.', '2026-11-20T03:00:00Z', jeff),
  ], { trusted: true })
  await tools.session_spawn!(...asked(g, { task: 'the-task', provider: P }))
  let [entry] = await g.read('.using&*')
  let said = String(comp(entry, 'content')?.body).split('\n')
    .filter((l) => l.startsWith('- '))
  assertEquals(said.map((l) => l.replace(/^- \S+ /, '')), [
    'from Jeff: Keep the hill gradient.',
    'from Jeff: Animate the mascot per section.',
    'A run’s own report.',
  ])
})

let delegated = await (async () => {
  let { g } = host()
  let parent = mint()
  let persona = mint()
  await g.apply([
    ...shelf,
    { entity: { eid: persona }, persona: {} },
    { entity: { eid: parent }, session: { persona } },
  ])
  let [call] = asked(g, { task: 'the-task', provider: P })
  await tools.session_spawn!({ ...call, $actor: { via: parent } }, g)
  let [held] = await g.read('.claim&*')
  let child = String(comp(held, 'claim')?.session)
  let [row] = await g.get([child])
  return {
    parent,
    persona,
    native: row.native,
    starter: await startedBy(g, child),
    actor: await actorOf(g, child),
  }
})()

test('a spawned run is native, reports to the session that spawned it and speaks as its persona', () => {
  assertEquals(delegated.native, {})
  assertEquals(delegated.starter, delegated.parent)
  assertEquals(delegated.actor, delegated.persona)
})

test('a spawn records the chosen persona on its session', async () => {
  let { g } = host()
  let persona = crypto.randomUUID()
  await g.apply([
    ...shelf,
    { entity: { eid: persona }, doc: { title: 'Operator' }, persona: {} },
  ])
  await through(g, 'session_spawn', {
    task: 'the-task',
    provider: P,
    persona,
  })
  let [session] = await g.read('.session&*')
  assertEquals(comp(session, 'session')?.persona, persona)
})

test('a spawn refuses what is not a provider, and work that is not there', async () => {
  let { g } = host()
  await g.apply(shelf)
  let refused = async (args: Record<string, unknown>) => {
    try {
      await through(g, 'session_spawn', args)
    } catch (e) {
      return (e as Error).message
    }
    return ''
  }
  assertStringIncludes(
    await refused({ task: 'the-task', provider: M }),
    'names no provider',
  )
  assertStringIncludes(
    await refused({ task: 'T-404', provider: P }),
    'T-404 names nothing',
  )
  assertStringIncludes(
    await refused({ task: 'the-task', provider: P, model: P }),
    'names no model',
  )
  await g.apply([{ entity: { eid: '$other' }, model: { name: 'other' } }])
  assertStringIncludes(
    await refused({
      task: 'the-task',
      provider: P,
      model: eidOf(modelDoc, 'model')('other'),
    }),
    'does not serve',
  )
})

test('a spawn runs natively on any provider but an outside agent’s command line', async () => {
  let { g } = host()
  let web = identityEid('provider', ['web'])
  let cli = identityEid('provider', ['codex-cli'])
  await g.apply([
    ...shelf,
    { entity: { eid: web }, provider: { name: 'web', transport: 'http' } },
    {
      entity: { eid: cli },
      provider: { name: 'codex-cli', transport: 'process', api: 'codex' },
    },
    { ...link(web, 'serves', M), serves: { name: 'fake-1' } },
  ])
  let native = async (provider: string, model?: string) => {
    await through(g, 'session_spawn', { task: 'the-task', provider, model })
    let [held] = await g.get(['the-task'], ['claim'])
    let session = String(comp(held, 'claim')?.session)
    let [row] = await g.get([session])
    await g.apply([
      { entity: { eid: mint() }, entry: { session }, stop: {} },
      { entity: { eid: 'the-task' }, claim: null },
    ])
    return !!row.native
  }
  assertEquals([await native(web, M), await native(P), await native(cli)], [
    true,
    true,
    false,
  ])
})

let modelless = host()
let WEB = identityEid('provider', ['web'])
await modelless.g.apply([
  ...shelf,
  { entity: { eid: WEB }, provider: { name: 'web', transport: 'http' } },
])

test('a spawn whose HTTP provider has no model to run is refused, claiming nothing', async () => {
  await assertRejects(
    () =>
      through(modelless.g, 'session_spawn', {
        task: 'the-task',
        provider: WEB,
      }),
    Error,
    'web has no strong model here: name the model',
  )
  let [held] = await modelless.g.get(['the-task'], ['claim'])
  assertEquals(comp(held, 'claim'), undefined)
})

// A managed run asked to work `y`, which requires the decision `x`: over and
// parked there, as a run that asked a question ends.
let parkedRun = async () => {
  let { g, fx } = host()
  await g.apply([
    ...shelf,
    { entity: { eid: 'x' }, task: {}, doc: { title: 'which?' } },
    { entity: { eid: 'y' }, task: {}, doc: { title: 'do it' } },
    link('y', 'requires', 'x'),
    { entity: { eid: 'run' }, session: { id: 'run' }, process: { pid: 1 } },
    {
      entity: { eid: 'in' },
      entry: { session: 'run' },
      content: { body: 'work y' },
      using: { provider: P, model: M },
    },
    { entity: { eid: 'y' }, claim: { session: 'run' } },
    {
      entity: { eid: 'end' },
      entry: { session: 'run' },
      ask: { through: 'in' },
      stop: {},
    },
    { entity: { eid: 'run' }, exit: { code: 0 } },
  ])
  return { g, fx }
}

let requests = async (g: Graph) => await g.read('.using&.order=entry.seq&*')

// The run the request went to, checked to have no second run beside it.
let spawnGoesTo = async (g: Graph, run: string) => {
  let said = body(
    await through(g, 'session_spawn', {
      task: 'y',
      provider: P,
      instruction: 'also this',
    }),
  )
  assertStringIncludes(said, 'no second run')
  let told = (await requests(g)).at(-1)
  assertEquals(comp(told, 'entry')?.session, run)
  assertEquals(comp(told, 'content')?.body, 'also this')
  assertEquals(comp(told, 'using'), { provider: P, model: M })
  assertEquals((await g.read('.session')).length, 1)
  assertEquals(comp((await g.get(['y']))[0], 'claim')?.session, run)
}

test('a spawn on a task a run is parked on gives that run the work', async () => {
  let { g } = await parkedRun()
  await spawnGoesTo(g, 'run')
})

test('a spawn naming only an account still reaches the run on its task, and is refused where it would start one', async () => {
  let { g } = await parkedRun()
  let args = { account: '/u/.claude', instruction: 'also this' }
  let said = body(await through(g, 'session_spawn', { task: 'y', ...args }))
  assertStringIncludes(said, 'no second run')
  await assertRejects(
    () => through(g, 'session_spawn', { task: 'the-task', ...args }),
    Error,
    'name the provider',
  )
  assertEquals((await g.read('.session')).length, 1)
})

test('a spawn on a task whose run a wake asked for gives it the work', async () => {
  let { g } = await parkedRun()
  await g.apply([{ entity: { eid: 'x' }, completed: {} }])
  await wake(g, 'x')
  await spawnGoesTo(g, 'run')
})

test('a woken run whose claim was let go still gets the work, and the claim', async () => {
  let { g } = await parkedRun()
  await g.apply([{ entity: { eid: 'x' }, completed: {} }])
  await wake(g, 'x')
  // Its next run started, as @yaks/spawn starts one, and the claim was released.
  await g.apply([
    { entity: { eid: 'run' }, exit: null, process: { pid: 2 } },
    {
      entity: { eid: 'next' },
      entry: { session: 'run' },
      ask: { through: (await requests(g)).at(-1)!.entity.eid },
    },
    { entity: { eid: 'y' }, claim: null },
  ])
  await spawnGoesTo(g, 'run')
})

test('a spawn on a task whose earlier session is at work without its claim goes to that session', async () => {
  let { g } = host()
  await g.apply([
    ...shelf,
    { entity: { eid: 'y' }, task: {}, doc: { title: 'do it' } },
    { entity: { eid: 'run' }, session: { task: 'y' }, native: {} },
    {
      entity: { eid: 'in' },
      entry: { session: 'run' },
      content: { body: 'go on' },
      using: { provider: P, model: M },
    },
  ], { trusted: true })
  await spawnGoesTo(g, 'run')
})

test('a spawn starts its own run past one stopped, failed or simply done', async () => {
  for (
    let after of [
      [{ entity: { eid: 'run' }, stop: {} }],
      [{ entity: { eid: 'run' }, exit: { code: 1 } }],
      [{ entity: { eid: 'x' }, completed: {} }, {
        entity: { eid: 'y' },
        claim: null,
      }],
    ]
  ) {
    let { g } = await parkedRun()
    await g.apply(after as Bundle[])
    assertEquals(await carrying(g, 'y'), undefined)
  }
})

test('a run going on a task it was not woken for still refuses a spawn', async () => {
  let { g } = await parkedRun()
  await g.apply([{ entity: { eid: 'run' }, exit: null, process: { pid: 2 } }])
  assertEquals(await carrying(g, 'y'), undefined)
})

test('a spawn takes a task over from a helper that came to rest on it', async () => {
  let { g } = host()
  await g.apply([
    ...shelf,
    { entity: { eid: 'held' }, session: {}, native: {} },
    { entity: { eid: 'y' }, task: {}, claim: { session: 'held' } },
    {
      entity: { eid: 'in' },
      entry: { session: 'held' },
      content: { body: 'work y' },
      using: { provider: P, model: M },
    },
    {
      entity: { eid: 'turn' },
      entry: { session: 'held' },
      ask: { through: 'in' },
    },
    {
      entity: { eid: 'out' },
      entry: { session: 'held' },
      content: { body: 'done for now' },
      output: { source: 'turn' },
    },
  ], { trusted: true })
  await through(g, 'session_spawn', { task: 'y', provider: P, model: M })
  let [y] = await g.get(['y'])
  assert(comp(y, 'claim')?.session != 'held')
})

// A run asked of a provider, whose transcript holds two hundred lines before
// its request; `ended`, a managed one whose process exited and whose final
// import receipt is in.
let long = async (ended: boolean) => {
  let { g } = host()
  let line = (seq: number, eid: string, comps: object) => ({
    entity: { eid },
    entry: { session: 's', seq },
    ...comps,
  })
  await g.apply([
    ...shelf,
    {
      entity: { eid: 's' },
      session: {},
      ...ended ? { process: { pid: 1 }, exit: { code: 0 } } : {},
    },
    ...filler('s', 200),
    line(201, 'in', { content: { body: 'work' }, using: { provider: P } }),
    line(202, 'said', {
      content: { body: 'Fixed it' },
      output: { source: 's' },
    }),
    ...ended ? [line(203, 'end', { ask: { through: 'in' }, stop: {} })] : [],
  ])
  return g
}

for (
  let [name, ended, tool, says] of [
    ['a stop of a settled run', false, 'session_stop', 'nothing to stop'],
  ] as const
) {
  test(`${name} with a long transcript reads its newest lines, not all of them`, async () => {
    let g = await long(ended)
    let read = counting(g)
    let said = body(await tools[tool]!(...asked(g, { session: 's' })))
    assertStringIncludes(said, says)
    if (ended) assertStringIncludes(said, 'Fixed it')
    assert(read() < 100, `read ${read()} rows`)
  })
}

test('a stop takes a run off its wait on budget, so it never resumes', async () => {
  let { g } = host()
  await g.apply([
    {
      entity: { eid: 's' },
      session: {},
      process: { pid: 1 },
      exit: { code: 1 },
    },
    planWait('s', { at: '2026-12-11T03:00:00.000Z', note: 'resume it' }),
  ])
  assertEquals([...await planWaits(g, ['s'])].length, 1)
  await tools.session_stop!(...asked(g, { session: 's' }))
  assertEquals([...await planWaits(g, ['s'])], [])
})

// The whole machine, with a provider that is a shell script: the request
// starts it, the wait blocks on the process ending rather than the transcript,
// and the peek reads back what it said.

// The stop door needs no process behind a native transcript.
let nativeVocab = loadVocab([spineDoc, sessionDoc, toolsDoc, modelDoc])
let native = transcriptGraph(nativeVocab)
await native.apply([
  { entity: { eid: 's' }, session: {} },
  {
    entity: { eid: 'input' },
    entry: { session: 's' },
    using: { provider: P, model: M },
    content: { body: 'go' },
  },
  { entity: { eid: P }, provider: { name: 'fake', transport: 'http' } },
  { entity: { eid: M }, model: { name: 'fake-1' } },
])
test('session stop ends a native transcript', async () => {
  await tools.session_stop!(...asked(native, { session: 's' }))
  let entries = await native.read('.entry.session=s .stop')
  assertEquals(statusOf(entries), 'stopped')
  await native.apply(
    entries.filter((b) => b.stop).map((entry) => ({
      entity: entry.entity,
      stop: null,
    })),
  )
})

test('session stop honors native ownership even for a process provider', async () => {
  let g = transcriptGraph(nativeVocab)
  await g.apply([
    { entity: { eid: 'claude-native' }, session: {}, native: {} },
    {
      entity: { eid: 'input-c' },
      entry: { session: 'claude-native' },
      using: { provider: P, model: M },
      content: { body: 'go' },
    },
    { entity: { eid: P }, provider: { name: 'claude', transport: 'process' } },
    { entity: { eid: M }, model: { name: 'haiku' } },
  ])
  await tools.session_stop!(...asked(g, { session: 'claude-native' }))
  assertEquals(
    statusOf(await g.read('.entry.session=claude-native&*')),
    'stopped',
  )
  assertEquals((await g.get(['claude-native']))[0].stop, undefined)
})
