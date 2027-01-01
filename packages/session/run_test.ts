// The runner as pool work: a request one process writes is answered by any
// process working the pool, and never by two at once; a provider this host
// was lent nothing for is left alone; children wait their turn under the
// bound, and one waiting on its own gives up its place; an entry landing as a
// run lets go is still answered; a withdrawn request is aborted; a worker
// coming up finds what a restart left owed.
// Processes here are graphs over one RAM store, which computes a transcript's
// status as a box's database does.

import { system } from '@yaks/fp'
import { assert, assertEquals } from '@std/assert'
import {
  type Bundle,
  type Comp,
  type Graph,
  graph,
  identityEid,
  Refused,
  type Storage,
} from '@yaks/graph'
import { effectDoc, effects, enqueue, LEASE, leaseEid } from '@yaks/effects'
import { readAhead, recording } from '@yaks/effects/ahead'
import { answering, requestEffect } from '@yaks/effects/invocation'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { processDoc } from '@yaks/process'
import {
  type Model,
  modelDoc,
  ModelError,
  type Reply,
  type Request,
} from '@yaks/model'
import { runner, toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { transcripts } from './testing.ts'
import { transcript } from './react.ts'
import { kindOf, statusOf, textOf } from './status.ts'
import { answers } from './providers.ts'
import { replyOf } from './answer.ts'
import { sessionTools } from './children.ts'
import { RUN, type Runner, running, settle, stepReads } from './run.ts'
import { clock, match, test, until } from '@yaks/testing'

// What the workers' entities carry, standing in for their process rows.
let stand: VocabDoc = {
  $defs: {
    stand: { component: true, type: 'object', properties: {} },
    slow_operation: { effect: true, call: true },
  },
}
let vocab = loadVocab([
  {
    $defs: {
      interrupted: kernelDoc.$defs!.interrupted,
      failed: kernelDoc.$defs!.failed,
    },
  },
  sessionDoc,
  toolsDoc,
  modelDoc,
  effectDoc,
  processDoc,
  stand,
], [kernelKeywords])

let P = identityEid('provider', ['fake'])
let CLI = identityEid('provider', ['claude'])
let M = identityEid('model', ['fake-1'])

// Each worker the pool and runner name stands in the fixture's graph.
let seedWorkers = (g: Graph) =>
  g.apply(['w1', 'w2'].map((eid) => ({ entity: { eid }, stand: {} })))

let store = (): Storage => {
  let s = transcripts(vocab)
  let g = graph({ storage: s, vocab })
  seedWorkers(g)
  g.apply([
    { entity: { eid: P }, provider: { name: 'fake' } },
    {
      entity: { eid: CLI },
      provider: { name: 'claude', transport: 'process' },
    },
    { entity: { eid: M }, model: { name: 'fake-1' } },
  ], { trusted: true })
  return s
}

// A model that answers every ask with `done`, after `gate` opens where one is
// given, and keeps what it was asked.
let fake = (gate?: Promise<unknown>) => {
  let asked: Request[] = []
  let model: Model = async (req) => {
    asked.push(req)
    await gate
    req.signal?.throwIfAborted()
    return {
      id: `r${asked.length}`,
      model: req.model,
      items: [{
        kind: 'assistant',
        text: 'done',
      }],
    }
  }
  return { model, asked }
}

// A process over `s`: its graph, registry, and the runner it lends; `now` is
// its pool's clock, for a test that waits out a backoff.
let proc = (
  s: Storage,
  holder: string,
  model: Model,
  more: Partial<Runner> = {},
  now?: () => number,
  max?: number,
) => {
  let fx = effects(vocab, {
    owner: holder,
    max,
    write: (b) => g.apply(b, { trusted: true }),
    ...now ? { clock: { ...system, now } } : {},
  })
  let g = graph({ storage: s, vocab, plugins: [sessions(), fx] })
  let r: Runner = {
    holder,
    model,
    tools: [],
    answers: answers(g, {}, model),
    ...more,
  }
  fx.handle(running(g, r))
  return { g, fx, r }
}

let ask = (session: string, body = 'say done', provider = P): Bundle[] => [
  { entity: { eid: session }, session: { id: session } },
  {
    entity: { eid: `${session}:in` },
    entry: { session },
    content: { body },
    using: { provider, model: M },
  },
]

// A child of `parent` waiting for its place, with its input.
let child = (eid: string, order: number, parent = 'root'): Bundle[] => [
  {
    entity: { eid },
    session: { id: eid },
    spawned: { parent },
    dispatch: { state: 'queued', order },
  },
  {
    entity: { eid: `${eid}:in` },
    entry: { session: eid },
    content: { body: 'go' },
    using: { provider: P, model: M },
  },
]

let kinds = async (p: { g: ReturnType<typeof graph> }, s: string) =>
  (await transcript(p.g, s)).map(kindOf)

// A provider that answers each ask with `reply(n)`, the nth ask's, which is a
// failure to throw or a reply, and counts the asks.
let script = (reply: (n: number) => ModelError | Reply['items']) => {
  let asks = 0
  let model: Model = (req) => {
    let said = reply(++asks)
    return said instanceof ModelError
      ? Promise.reject(said)
      : Promise.resolve({ id: `r${asks}`, model: req.model, items: said })
  }
  return { model, asks: () => asks }
}
let done: Reply['items'] = [{ kind: 'assistant', text: 'done' }]

let continued = await (async () => {
  let { model, asked } = fake()
  let p = proc(store(), 'w1', model)
  await p.g.apply(ask('conversation'))
  await p.fx.work(p.g)
  await p.fx.idle()
  let line: Bundle = {
    entity: { eid: 'second-line' },
    entry: { session: 'conversation' },
    content: { body: 'and again' },
  }
  await p.g.apply([line])
  await p.fx.idle()
  // Re-delivery of the same line and another pool pass owe no extra turn.
  await p.g.apply([line])
  await p.fx.work(p.g)
  await p.fx.idle()
  return { asked, entries: await transcript(p.g, 'conversation') }
})()

test('a later line inherits using and gets exactly one model turn', () => {
  assertEquals(continued.asked.length, 2)
  assertEquals(continued.asked[1].items, [
    { kind: 'user', text: 'From an unknown sender:\nsay done' },
    { kind: 'assistant', text: 'done' },
    { kind: 'user', text: 'From an unknown sender:\nand again' },
  ])
  assertEquals(continued.entries.map(kindOf), [
    'input',
    'ask',
    'output',
    'input',
    'ask',
    'output',
  ])
})

// What the bus writes a native session (./bus.ts `give`): every waiting line
// in one batch, so one turn reads them all.
let batched = await (async () => {
  let { model, asked } = fake()
  let p = proc(store(), 'w1', model)
  await p.g.apply(ask('operator'))
  await p.fx.work(p.g)
  await p.fx.idle()
  await p.g.apply(['a knock', 'a comment', 'a letter'].map((body, i) => ({
    entity: { eid: `waiting-${i}` },
    entry: { session: 'operator' },
    content: { body },
  })))
  await p.fx.work(p.g)
  await p.fx.idle()
  return asked
})()

test('inputs written to a transcript in one batch get one model turn', () => {
  assertEquals(batched.length, 2)
  assertEquals(batched[1].items.slice(2).map((item) => item.kind), [
    'user',
    'user',
    'user',
  ])
})

// A step's own reply wakes its transcript as it lands, while that step's run
// is still going. The step already taken answers that wake: the pool is owed
// no further run until the background call's result lands.
let replied = await (async () => {
  let held = Promise.withResolvers<string>()
  let tools = [{
    name: 'wait',
    description: 'Answers once the test lets it',
    parameters: { type: 'object', properties: {} },
    run: () => held.promise,
  }]
  let { model, asks } = script((n) =>
    n == 1 ? [{ kind: 'call', id: 'c1', name: 'wait', args: '{}' }] : done
  )
  let steps = 0
  let p = proc(store(), 'w1', model, {
    tools,
    // The first step's run goes on until its reply's wake has joined it, as
    // it does when a provider's reply comes in over the network.
    each: async () => {
      if (++steps > 1) return
      await until(() =>
        p.fx.running().filter((r) => r.handler == 'session_run').length == 1
      )
    },
  })
  let owed: string[] = []
  let redundant: string[] = []
  p.fx.created('effect', (e) => {
    if (e.comp?.kind == 'matched') owed.push(String(e.comp.handler))
    if (
      e.comp?.handler == 'session_input' ||
      e.comp?.handler == 'session_run' && e.comp.comp == 'using' &&
        e.comp.target != 'replied:in'
    ) redundant.push(String(e.comp.handler))
  })
  let stop = new AbortController()
  let working = p.fx.work(p.g, stop.signal)
  try {
    await p.g.apply(ask('replied'))
    await until(async () => (await p.g.read('.call&.execution')).length == 1)
    held.resolve('ok')
    await until(async () =>
      statusOf(await transcript(p.g, 'replied')) == 'settled'
    )
    return { owed, redundant, asks: asks() }
  } finally {
    held.resolve('ok')
    stop.abort()
    await working
    await p.fx.idle()
  }
})()

test('a step answers the wake its own reply owes', () => {
  assertEquals(replied.asks, 2)
  assertEquals(replied.owed, [])
  assertEquals(replied.redundant, [])
})

// A process working the pool on a clock the test moves, with `s1` asked.
let clocked = async (model: Model, more: Partial<Runner> = {}) => {
  let clock = { t: 0 }
  let p = proc(store(), 'w1', model, more, () => clock.t)
  await p.fx.work(p.g)
  await p.g.apply(ask('s1'))
  await p.fx.idle()
  // Move the clock to `t` and work what fell due by then.
  let at = async (t: number) => {
    clock.t = t
    await p.fx.work(p.g)
    await p.fx.idle()
  }
  // The transcript's status as the store computes it, and its newest lines.
  let status = async () =>
    String(((await p.g.get(['s1']))[0].session as Comp).status)
  let last = async (n: number) => (await transcript(p.g, 's1')).slice(-n)
  // When the session's run is next due, if it waits on a backoff.
  let due = async () => {
    let [row] = await p.g.read(
      '.effect.handler=session_run .effect.state=pending .effect.next&*',
    )
    let next = (row?.effect as Comp | undefined)?.next
    return next == null ? undefined : Date.parse(String(next))
  }
  return { p, at, status, last, due }
}

for (let hook of ['contextItems', 'requestItems'] as const) {
  test(`a ${hook} refusal ends a child once, including across restart`, async () => {
    let s = store()
    let { model, asked } = fake()
    let preparations = 0, reports = 0, unavailable = true
    let p = proc(s, 'w1', model, {
      [hook]: () => {
        preparations++
        return unavailable
          ? Promise.reject(new Refused('Checkout is unavailable'))
          : Promise.resolve(hook == 'contextItems' ? new Map() : [])
      },
      report: () => reports++,
    })
    await p.g.apply([
      { entity: { eid: 'root' }, session: {} },
      ...child('c1', 1),
    ])
    await p.fx.work(p.g)
    await p.fx.idle()
    let entries = await transcript(p.g, 'c1')
    assertEquals(statusOf(entries), 'failed')
    assertEquals(textOf(entries.at(-1)!), 'Checkout is unavailable')
    assertEquals((entries.at(-1)!.refusal as Comp).code, 'context')
    let [row] = await p.g.get(['c1'])
    assertEquals((row.session as Comp).status, 'failed')
    assertEquals((row.dispatch as Comp).status, 'settled')
    let receipts = await transcript(p.g, 'root')
    assertEquals(receipts.length, 1)
    assert(textOf(receipts[0]).includes('failed'))
    assertEquals(asked.length, 0)
    assertEquals(reports, 0)
    assertEquals(await p.g.read('.effect.state=failed'), [])

    await settle(p.g, 'c1', p.r)
    let next = proc(s, 'w2', model, { ...p.r, holder: 'w2' })
    await next.fx.work(next.g)
    await next.fx.idle()
    assertEquals(preparations, 1)
    assertEquals(await transcript(next.g, 'c1'), entries)
    assertEquals(await transcript(next.g, 'root'), receipts)

    // Explicit new input can recover after the host can prepare context again.
    unavailable = false
    await next.g.apply([{
      entity: { eid: 'c1:more' },
      entry: { session: 'c1' },
      content: { body: 'continue' },
      using: { provider: P, model: M },
    }])
    await settle(next.g, 'c1', next.r)
    assertEquals(statusOf(await transcript(next.g, 'c1')), 'settled')
    assertEquals(asked.length, 1)
  })
}

test('a request one process writes is answered by a process working the pool', async () => {
  let s = store()
  let { model, asked } = fake()
  let writer = proc(s, 'w1', model)
  let server = proc(s, 'w2', model)
  let stop = new AbortController()
  let working = server.fx.work(server.g, stop.signal)
  try {
    await writer.g.apply(ask('s1'))
    await until(async () =>
      statusOf(await transcript(server.g, 's1')) == 'settled'
    )
    assertEquals(await kinds(server, 's1'), ['input', 'ask', 'output'])
    assertEquals(asked.length, 1)
  } finally {
    stop.abort()
    await working
    await server.fx.idle()
  }
})

test('two processes running one transcript at once ask its model once', async () => {
  let s = store()
  let open!: () => void
  let { model, asked } = fake(new Promise<void>((go) => open = go))
  let a = proc(s, 'w1', model)
  let b = proc(s, 'w2', model)
  await a.g.apply(ask('s1'))
  let both = Promise.all([settle(a.g, 's1', a.r), settle(b.g, 's1', b.r)])
  await until(() => asked.length > 0)
  open()
  await both
  assertEquals(asked.length, 1)
  assertEquals(await kinds(a, 's1'), ['input', 'ask', 'output'])
})

test('a run longer than its lease keeps the transcript, renewed while it goes', async () => {
  let s = store()
  let open!: () => void
  let { model, asked } = fake(new Promise<void>((go) => open = go))
  let a = proc(s, 'w1', model, { hold: 60 })
  let b = proc(s, 'w2', model, { hold: 60 })
  await a.g.apply(ask('s1'))
  let first = settle(a.g, 's1', a.r)
  await until(() => asked.length == 1)
  // Past the hold `a` first took, and renewed beyond it.
  let lease = async () =>
    ((await a.g.get([leaseEid(`${RUN}/s1`)]))[0]?.[LEASE] as
      | { until: string }
      | undefined)?.until
  let taken = await until(lease)
  await until(async () =>
    Date.now() > Date.parse(taken) && await lease() != taken
  )
  await settle(b.g, 's1', b.r) // still `a`'s: left to it
  open()
  await first
  assertEquals(asked.length, 1)
  assertEquals(await kinds(a, 's1'), ['input', 'ask', 'output'])
})

test('a former lease holder takes no next transcript step', async () => {
  let s = store()
  let rival: ReturnType<typeof proc>
  let asks = 0, runs = 0
  let tool = {
    name: 'echo',
    description: 'say it back',
    parameters: { type: 'object', properties: {} },
    run: () => {
      runs++
      return 'echoed'
    },
  }
  let model: Model = async (req) => {
    if (++asks == 1) {
      await rival.g.apply([{
        entity: { eid: leaseEid(`${RUN}/s1`) },
        [LEASE]: {
          name: `${RUN}/s1`,
          holder: 'w2',
          until: new Date(Date.now() + 60_000).toISOString(),
        },
      }])
      return {
        id: 'call',
        model: req.model,
        items: [{ kind: 'call', id: 'c1', name: 'echo', args: '{}' }],
      }
    }
    return {
      id: 'done',
      model: req.model,
      items: [{ kind: 'assistant', text: 'done' }],
    }
  }
  let a = proc(s, 'w1', model, { tools: [tool] })
  rival = proc(s, 'w2', model, { tools: [tool] })
  await a.g.apply([
    { entity: { eid: toolEid('echo') }, tool: { name: 'echo' } },
    ...ask('s1'),
  ])
  await settle(a.g, 's1', a.r)
  assertEquals(runs, 0)
  assertEquals(asks, 1)
  await settle(rival.g, 's1', rival.r)
  assertEquals(runs, 1)
  assertEquals(asks, 2)
  assertEquals(await kinds(a, 's1'), [
    'input',
    'ask',
    'call',
    'result',
    'ask',
    'output',
  ])
})

test('a transcript asking for a provider this host was lent nothing for is left alone', async () => {
  let s = store()
  let { model, asked } = fake()
  let p = proc(s, 'w1', model)
  let stop = new AbortController()
  let working = p.fx.work(p.g, stop.signal)
  try {
    await p.g.apply(ask('s1', 'hi', CLI))
    await p.fx.idle()
    assertEquals(asked.length, 0)
    assertEquals(await kinds(p, 's1'), ['input'])
  } finally {
    stop.abort()
    await working
  }
})

// A native session asking a command line's provider this host has an
// implementation for (@yaks/claude's `claude -p`), run by a pool worker to its
// end before the case is timed: the model calls a tool, then says done.
let cli = await (async () => {
  let asks = 0
  let model: Model = (req) =>
    Promise.resolve({
      id: `r${++asks}`,
      model: req.model,
      items: asks == 1
        ? [{ kind: 'call', id: 'c1', name: 'echo', args: '{}' }]
        : [{ kind: 'assistant', text: 'done' }],
    })
  let has!: ReturnType<typeof answers>
  let p = proc(store(), 'w1', model, {
    tools: [{
      name: 'echo',
      description: 'say it back',
      parameters: { type: 'object', properties: {} },
      run: () => 'echoed',
    }],
    answers: (using, session) => has(using, session),
  })
  has = answers(p.g, { claude: model })
  let stop = new AbortController()
  let working = p.fx.work(p.g, stop.signal)
  let [session, input] = ask('s1', 'hi', CLI)
  await p.g.apply([
    { entity: { eid: toolEid('echo') }, tool: { name: 'echo' } },
    { ...session, native: {} },
    input,
  ])
  // A call can answer before the pass that asked for it ends, whose followup
  // the pool then takes up after a moment with nothing running.
  await until(async () => statusOf(await transcript(p.g, 's1')) == 'settled')
  await p.fx.idle()
  stop.abort()
  await working
  let entries = await transcript(p.g, 's1')
  return {
    kinds: entries.filter((b) => !b.tool_progress).map(kindOf),
    background: entries.filter((b) => b.call).map((b) => !!b.tool_async),
  }
})()

test("a native session on a command line's provider has its background call run", () => {
  assertEquals(cli, {
    kinds: ['input', 'ask', 'call', 'result', 'ask', 'output'],
    background: [true],
  })
})

test('an input landing while its transcript is being run elsewhere is answered after', async () => {
  let s = store()
  let open!: () => void
  let { model, asked } = fake(new Promise<void>((go) => open = go))
  let a = proc(s, 'w1', model)
  let b = proc(s, 'w2', model)
  await a.g.apply(ask('s1'))
  let first = settle(a.g, 's1', a.r)
  await until(() => asked.length == 1)
  await b.g.apply([{
    entity: { eid: 's1:more' },
    entry: { session: 's1' },
    content: { body: 'and again' },
    using: { provider: P, model: M },
  }])
  await settle(b.g, 's1', b.r) // held by `a`: left to it
  open()
  await first
  assertEquals(asked.length, 2)
  assertEquals(statusOf(await transcript(a.g, 's1')), 'settled')
})

test('children past the bound wait queued, and each ending admits the next', async () => {
  let s = store()
  let { model } = fake()
  let p = proc(s, 'w1', model, { maxChildren: 1 })
  let active: number[] = []
  let stop = new AbortController()
  let working = p.fx.work(p.g, stop.signal)
  try {
    await p.g.apply([
      { entity: { eid: 'root' }, session: { id: 'root' } },
      ...child('c1', 1),
      ...child('c2', 2),
    ])
    await until(async () => {
      active.push((await p.g.read('.dispatch.state=active')).length)
      return (await p.g.read('.dispatch.state=settled')).length == 2
    })
    assert(active.every((n) => n <= 1), `at most one active: ${active}`)
    let told = await p.g.read('.entry.session=root&*')
    assertEquals(told.length, 2)
  } finally {
    stop.abort()
    await working
    await p.fx.idle()
  }
})

test('a child waiting on its own child gives up its place, and takes one back after', async () => {
  let s = store()
  let { model } = fake()
  let p = proc(s, 'w1', model, { maxChildren: 1 })
  let stop = new AbortController()
  let working = p.fx.work(p.g, stop.signal)
  try {
    await p.g.apply([
      { entity: { eid: 'root' }, session: { id: 'root' } },
      {
        entity: { eid: 'c1' },
        session: { id: 'c1' },
        spawned: { parent: 'root' },
        dispatch: { state: 'active', order: 1 },
      },
      ...child('g1', 2, 'c1'),
    ])
    let wait = sessionTools(p.g, p.r).find((t) => t.name == 'wait')!
    let said = await wait.run({ children: ['g1'], timeout: 5000 }, {
      session: 'c1',
      call: { entity: { eid: 'c1:wait' } },
      entries: () => Promise.resolve([]),
    })
    assertEquals(JSON.parse(String(said))[0].status, 'settled')
    let [c1] = await s.tx((tx) => tx.get(['c1']))
    assertEquals((c1.dispatch as Comp).state, 'active')
  } finally {
    stop.abort()
    await working
    await p.fx.idle()
  }
})

test('a withdrawn streamed request is aborted', async () => {
  let s = store()
  let model: Model = (req) =>
    new Promise((_, no) =>
      req.signal?.addEventListener('abort', () => no(req.signal!.reason))
    )
  let p = proc(s, 'w1', model, { streaming: true, look: 5 })
  await p.g.apply(ask('s1'))
  let run = settle(p.g, 's1', p.r)
  let attempt = await until(async () =>
    (await p.g.read('.entry.session=s1&.attempt.state=inflight'))[0]
  )
  await p.g.apply([{
    entity: { eid: 's1:cancel' },
    entry: { session: 's1' },
    notice: {},
    cancel: { target: attempt.entity.eid },
  }])
  await run
  let entries = await transcript(p.g, 's1')
  let last = entries.findLast((b) => !b.notice)!
  assertEquals((last.interrupted as Comp | undefined)?.code, 'withdrawn')
})

test('looks a store does not answer are told once until one is answered', async () => {
  let gate = Promise.withResolvers<void>()
  let told: string[] = []
  let p = proc(store(), 'w1', fake(gate.promise).model, {
    look: 5,
    report: (_error, _session, phase) => void told.push(phase),
  })
  let down = false, failed = 0, answered = 0
  let g = {
    ...p.g,
    read: ((...args: Parameters<Graph['read']>) => {
      if (down) {
        failed++
        return Promise.reject(new TypeError('fetch failed'))
      }
      answered++
      return p.g.read(...args)
    }) as Graph['read'],
  }
  await p.g.apply(ask('s1'))
  let run = settle(g, 's1', p.r)
  await until(async () =>
    (await p.g.read('.entry.session=s1&.attempt.state=inflight'))[0]
  )
  for (let outage of [1, 2]) {
    down = true
    await until(() => failed >= outage * 4)
    down = false
    let from = answered
    await until(() => answered >= from + 4)
  }
  gate.resolve()
  await run
  assertEquals(told, ['withdrawal', 'withdrawal'])
})

// A stop written while a step is in flight ends it there: the model request
// is withdrawn, and so is a tool call, and nothing more is asked.
let stopped = async (model: Model, tools: Runner['tools'] = []) => {
  let p = proc(store(), 'w1', model, { streaming: true, look: 5, tools })
  await p.g.apply([
    ...tools.map((t) => ({
      entity: { eid: toolEid(t.name) },
      tool: { name: t.name },
    })),
    ...ask('s1'),
  ])
  let run = settle(p.g, 's1', p.r)
  await until(async () =>
    (await p.g.read('.entry.session=s1&.attempt.state=inflight')).length ||
    (await p.g.read('.call&.execution')).length
  )
  await p.g.apply([{
    entity: { eid: 's1:stop' },
    entry: { session: 's1' },
    stop: {},
  }])
  await run
  let entries = await transcript(p.g, 's1')
  // The stop is the turn's last word: no fault for the host's tracker.
  assertEquals(replyOf(entries).fault, undefined)
  return statusOf(entries)
}
let hanging = (signal?: AbortSignal) =>
  new Promise<never>((_, no) =>
    signal?.addEventListener('abort', () => no(signal!.reason))
  )

test('a stop withdraws the model request in flight', async () => {
  assertEquals(await stopped((req) => hanging(req.signal)), 'stopped')
})

test('a stop withdraws the tool call in flight', async () => {
  let { model, asks } = script(() => [
    { kind: 'call', id: 'c1', name: 'slow', args: '{}' },
  ])
  let tools = [{
    name: 'slow',
    description: 'Never answers',
    parameters: { type: 'object', properties: {} },
    run: () => new Promise<string>(() => {}),
  }]
  assertEquals(await stopped(model, tools), 'stopped')
  assertEquals(asks(), 1)
})

// A background call runs beside its transcript's steps, under no step's lease.
test('a stop withdraws a background tool call, and the tool hears it', async () => {
  let { model, asks } = script(() => [
    { kind: 'call', id: 'c1', name: 'slow', args: '{}' },
  ])
  let started = Promise.withResolvers<AbortSignal>()
  let reports: unknown[] = []
  let p = proc(store(), 'w1', model, {
    report: (e) => void reports.push(e),
    tools: [{
      name: 'slow',
      description: 'Never answers',
      parameters: { type: 'object', properties: {} },
      run: (_args, ctx) => {
        started.resolve(ctx!.signal!)
        return new Promise<string>(() => {})
      },
    }],
  })
  await p.g.apply([
    { entity: { eid: toolEid('slow') }, tool: { name: 'slow' } },
    ...ask('s1'),
  ])
  let leaving = new AbortController()
  let working = p.fx.work(p.g, leaving.signal)
  let signal = await started.promise
  assertEquals(signal.aborted, false)
  await p.g.apply([{
    entity: { eid: 's1:stop' },
    entry: { session: 's1' },
    stop: {},
  }])
  let call = await until(async () =>
    (await p.g.read('.entry.session=s1&.call&.interrupted&*'))[0]
  )
  leaving.abort()
  await working
  await p.fx.idle()
  assertEquals(signal.aborted, true)
  assertEquals((call.interrupted as Comp).code, 'withdrawn')
  assertEquals(statusOf(await transcript(p.g, 's1')), 'stopped')
  assertEquals([asks(), reports], [1, []])
})

// An app's store has tasks and no claims: a task finishing there owes a run
// (`completed` is one of `session_run`'s triggers) that no transcript could be
// holding, and a transcript asked for a turn is answered all the same.
test('a graph with tasks and no claims runs its transcripts', async () => {
  let words = loadVocab([
    pick(sessionDoc, [
      'session',
      'entry',
      'ask',
      'using',
      'notice',
      'stop',
      'attempt',
      'cancel',
      'dispatch',
      'session_run',
    ]),
    pick(taskDoc, ['task']),
    pick(kernelDoc, ['completed', 'cancelled']),
    toolsDoc,
    modelDoc,
    stand,
  ])
  let s = transcripts(words)
  let reported: unknown[] = []
  let fx = effects(words, { report: (e) => void reported.push(e) })
  let g = graph({ storage: s, vocab: words, plugins: [sessions(), fx] })
  await seedWorkers(g)
  let { model, asked } = fake()
  fx.handle(running(g, { holder: 'w1', model, tools: [] }))
  await g.apply([
    { entity: { eid: P }, provider: { name: 'fake' } },
    { entity: { eid: M }, model: { name: 'fake-1' } },
    { entity: { eid: 't1' }, task: {} },
  ], { trusted: true })
  await g.apply([{ entity: { eid: 't1' }, completed: {} }])
  await g.apply(ask('s1'))
  assertEquals(reported, [])
  assertEquals(asked.length, 1)
  assertEquals(statusOf(await transcript(g, 's1')), 'settled')
})

test('a worker coming up runs what a restart left owed', async () => {
  let s = store()
  // The writer records intent while no worker is running.
  let fx = effects(vocab, { owes: 'declared' })
  graph({ storage: s, vocab, plugins: [fx] }).apply(ask('s1'), {
    trusted: true,
  })
  let { model, asked } = fake()
  let p = proc(s, 'w1', model)
  await p.fx.work(p.g)
  await p.fx.idle()
  assertEquals(asked.length, 1)
  assertEquals(statusOf(await transcript(p.g, 's1')), 'settled')
})

// A step whose transcript its host read ahead, and words that land while it
// prepares its request: how many reads reached the store, and what it asked.
let steppedAhead = async (ahead: boolean, late: boolean) => {
  let g = graph({ storage: store(), vocab, plugins: [sessions()] })
  await g.apply(ask('s1'), { trusted: true })
  let reads = 0
  let counted: Graph = {
    ...g,
    read: ((q, o) => (reads++, g.read(q, o))) as Graph['read'],
    rows: ((q, o) => (reads++, g.rows(q, o))) as Graph['rows'],
    get: ((e, c, o) => (reads++, g.get(e, c, o))) as Graph['get'],
  }
  let own = readAhead(counted)
  let { model, asked } = fake()
  let landed = !late
  let runner: Runner = {
    holder: 'w1',
    model,
    tools: [],
    requestItems: async () => {
      if (!landed) {
        landed = true
        await g.apply([{
          entity: { eid: 's1:late' },
          entry: { session: 's1' },
          content: { body: 'and one more thing' },
        }], { trusted: true })
      }
      return []
    },
    current: own.drop,
    ...ahead
      ? {
        leased: async (session: string) => {
          let made = recording(g)
          await stepReads(made.graph, session, {
            model,
            tools: [],
            requestItems: () => Promise.resolve([]),
          })
          // Each answer stands for as many asks as the step makes, as one
          // kept from the questions of the run before does.
          own.take(made.ahead().map(([asked, answers]) => [asked, answers, 9]))
        },
      }
      : {},
  }
  await running(own.graph, runner).session_run(
    { kind: 'matched', name: 'using', entity: { eid: 's1:in' } },
    g.outside,
    (b) => g.apply(b, { trusted: true }),
  )
  return { reads, asked: asked.map((r) => JSON.stringify(r.items)) }
}
let alone = await steppedAhead(false, false)
let ahead = await steppedAhead(true, false)
let interrupted = await steppedAhead(true, true)

test('a step whose transcript was read ahead asks the same and reads the store less', () => {
  assertEquals(ahead.asked.length, 1)
  assertEquals(alone.asked.length, 1)
  assert(ahead.reads < alone.reads, `${ahead.reads} of ${alone.reads}`)
})

test('words that land after a transcript was read ahead are in the request', () => {
  assertEquals(interrupted.asked.length, 1)
  assert(interrupted.asked[0].includes('and one more thing'))
})

// A worker stopping as a child's stop lands takes the run the stop owed and
// leaves before telling the child's end; the worker after it tells it.
let told = await (async () => {
  let s = store()
  let g = graph({ storage: s, vocab, plugins: [sessions()] })
  await g.apply([
    { entity: { eid: 'root' }, session: { id: 'root' } },
    ...child('c1', 1),
    { entity: { eid: 'c1:stop' }, entry: { session: 'c1' }, stop: {} },
  ])
  let stop = new AbortController()
  stop.abort()
  await running(g, {
    holder: 'w1',
    model: fake().model,
    tools: [],
    stopping: stop.signal,
  }).session_run(
    { kind: 'matched', name: 'stop', entity: { eid: 'c1:stop' } },
    g.outside,
    (b) => g.apply(b, { trusted: true }),
  )
  let p = proc(s, 'w2', fake().model)
  await p.fx.work(p.g)
  await p.fx.idle()
  let [c1] = await p.g.get(['c1'], ['dispatch'])
  return (c1.dispatch as Comp).state
})()

test('a pass a stop cuts short leaves a stopped child the telling of its end', () => {
  assertEquals(told, 'settled')
})

test('a transcript ending releases its claims through the effects pool', async () => {
  let s = store()
  let p = proc(s, 'w1', fake().model)
  await p.fx.work(p.g)
  await p.g.apply([
    { entity: { eid: 's1' }, session: { id: 's1' } },
    { entity: { eid: 'work' }, claim: { session: 's1' } },
  ])
  assertEquals(((await p.g.get(['work']))[0].claim as Comp)?.session, 's1')
  await p.g.apply([{
    entity: { eid: 'end' },
    entry: { session: 's1' },
    stop: {},
  }])
  await p.fx.idle()
  assertEquals((await p.g.get(['work']))[0].claim, undefined)
})

test('a managed transcript keeps its claim until its process exits', async () => {
  let p = proc(store(), 'w1', fake().model)
  await p.fx.work(p.g)
  await p.g.apply([
    { entity: { eid: 's1' }, session: {}, process: { pid: 123 } },
    { entity: { eid: 'work' }, claim: { session: 's1' } },
    { entity: { eid: 'end' }, entry: { session: 's1' }, stop: {} },
  ])
  await p.fx.idle()
  assertEquals(((await p.g.get(['work']))[0].claim as Comp)?.session, 's1')
  await p.g.apply([{ entity: { eid: 's1' }, exit: { code: 143 } }])
  await p.fx.idle()
  assertEquals((await p.g.get(['work']))[0].claim, undefined)
})

test('retryable errors keep a claim until the transcript fails', async () => {
  let s = store()
  let p = proc(s, 'w1', fake().model)
  await p.fx.work(p.g)
  await p.g.apply([
    { entity: { eid: 's1' }, session: { id: 's1' } },
    { entity: { eid: 'work' }, claim: { session: 's1' } },
    {
      entity: { eid: 'input' },
      entry: { session: 's1' },
      content: { body: 'go' },
    },
  ])
  for (let i of [1, 2, 3]) {
    await p.g.apply([{
      entity: { eid: `ask-${i}` },
      entry: { session: 's1' },
      ask: { through: 'input' },
      attempt: {},
      interrupted: { code: 'transport' },
    }])
    await p.fx.idle()
    assertEquals((await p.g.get(['work']))[0].claim != null, i < 3)
  }
})

test('a worker reclaims claims left by already ended transcripts', async () => {
  let s = store()
  let fx = effects(vocab, { owes: 'declared' })
  await graph({ storage: s, vocab, plugins: [fx] }).apply([
    { entity: { eid: 's1' }, session: { id: 's1' } },
    { entity: { eid: 'work' }, claim: { session: 's1' } },
    { entity: { eid: 'end' }, entry: { session: 's1' }, stop: {} },
    { entity: { eid: 's2' }, session: { id: 's2' } },
    { entity: { eid: 'active' }, claim: { session: 's2' } },
  ])
  let p = proc(s, 'w1', fake().model)
  await p.fx.work(p.g)
  await p.fx.idle()
  assertEquals((await p.g.get(['work']))[0].claim, undefined)
  assertEquals(((await p.g.get(['active']))[0].claim as Comp)?.session, 's2')
})

test('a request the provider failed is asked again once the wait it named is up', async () => {
  let failed = { body: '{"type":"response.failed"}' }
  let { model, asks } = script((n) =>
    n == 1
      ? new ModelError('rate_limit_exceeded', 'try again in 5s', {
        after: 5_000,
      }, failed)
      : done
  )
  let { at, status, last } = await clocked(model)
  // Kept in the provider's words and with what it sent; the ask is cut off,
  // so the session is owed another.
  let [asked, error] = await last(2)
  assertEquals(
    [
      (asked.attempt as Comp).state,
      (asked.interrupted as Comp).code,
      (error.response as Comp).body,
    ],
    ['interrupted', 'rate_limit_exceeded', failed.body],
  )
  assertEquals(await status(), 'pending')
  await at(4_999)
  assertEquals(asks(), 1)
  await at(5_000)
  assertEquals([asks(), await status()], [2, 'settled'])
})

// A model that shows part of an answer and is cut off, `cuts` times over.
let cutOff = (cuts: number, continues = true) => {
  let asked: Request[] = []
  let model: Model = (req) => {
    asked.push(req)
    if (asked.length > cuts) {
      return Promise.resolve({ id: 'whole', model: req.model, items: done })
    }
    req.onText?.({ index: 0, id: `part${asked.length}`, text: 'part shown' })
    return Promise.reject(
      new ModelError('claude_exit', 'ended (exit 143)', { continues }),
    )
  }
  return { model, asked }
}

test('an answer cut off after showing text goes on from it where the provider says it can', async () => {
  let { model, asked } = cutOff(1)
  let reports = 0
  let { p, at, status } = await clocked(model, {
    streaming: true,
    report: () => reports++,
  })
  await at(3_600_000)
  let entries = await transcript(p.g, 's1')
  assertEquals([asked.length, await status(), reports], [2, 'settled', 0])
  assertEquals(entries.filter((e) => textOf(e) == 'part shown').length, 1)
  let items = asked[1].items.map((i) => 'text' in i ? i.text : '')
  let shown = items.indexOf('part shown')
  assert(shown > 0)
  assert(items.slice(shown).some((t) => t?.includes('Continue from')))
})

test('an answer cut off every time it is asked stops at the attempt limit', async () => {
  let { model, asked } = cutOff(Infinity)
  let reports = 0
  let { at, status } = await clocked(model, {
    streaming: true,
    report: () => reports++,
  })
  for (let n = 1; n <= 40; n++) await at(n * 3_600_000)
  let spent = asked.length
  for (let n = 41; n <= 50; n++) await at(n * 3_600_000)
  assertEquals([asked.length, await status(), reports], [spent, 'failed', 1])
  assert(spent > 1 && spent < 12, `asked ${spent} times`)
})

test('a transient failure preparing a tool offer waits before asking the model', async () => {
  let failure = new Error('store overloaded')
  let { model, asks } = script(() => done)
  let prepared = 0
  let { at, status } = await clocked(model, {
    toolSnapshot: () => {
      if (++prepared == 1) return Promise.reject(failure)
      return Promise.resolve([])
    },
    retry: (error) =>
      error == failure
        ? new ModelError('platform_overload', failure.message, { after: 1500 })
        : undefined,
  })
  assertEquals([asks(), await status()], [0, 'pending'])
  await at(1499)
  assertEquals(asks(), 0)
  await at(1500)
  assertEquals([asks(), await status()], [1, 'settled'])
})

test('an overloaded host does not replay a dispatched model request', async () => {
  let asks = 0
  let { at, status } = await clocked(async (request) => {
    asks++
    await request.onSubmit?.()
    throw new Error('store overloaded')
  }, {
    retry: () => new ModelError('platform_overload', 'store overloaded', {}),
  })
  await at(10_000)
  assertEquals([asks, await status()], [1, 'failed'])
})

test('failures in a row wait longer each time, and the last one stands', async () => {
  let { model, asks } = script(() =>
    new ModelError('unknown', 'responses: failed — unknown', {})
  )
  let { at, status, last, due } = await clocked(model)
  let waits: number[] = []
  for (let t = 0, next; (next = await due()) != null; t = next) {
    waits.push(next - t)
    await at(next)
  }
  // `session_run` declares eight tries: a second, doubling, between them.
  assertEquals(waits, [1, 2, 4, 8, 16, 32, 64].map((s) => s * 1000))
  assertEquals([asks(), await status()], [8, 'failed'])
  let [asked, error] = await last(2)
  assertEquals(
    [
      (asked.attempt as Comp).state,
      (asked.interrupted as Comp).code,
      textOf(error),
    ],
    [
      'interrupted',
      'unknown',
      'Response interrupted: ModelError: responses: failed — unknown',
    ],
  )
})

test('a reply between failures gives the next failure its tries back', async () => {
  // Seven failures, a reply asking for a tool, then one more failure: the
  // eighth try in the run, but the first since the run got somewhere.
  let { model, asks } = script((n) =>
    n <= 7 || n == 9
      ? new ModelError('server_error', 'responses: failed', {})
      : n == 8
      ? [{ kind: 'call', id: 'c1', name: 'nope', args: '{}' }]
      : done
  )
  let { at, status, due } = await clocked(model)
  for (let next; (next = await due()) != null;) await at(next)
  assertEquals([asks(), await status()], [10, 'settled'])
})

test('a provider’s no is not asked again, whatever the pool allows', async () => {
  let { model, asks } = script(() =>
    new ModelError('context_length_exceeded', 'the input is too long')
  )
  let { status, due } = await clocked(model)
  assertEquals([asks(), await status(), await due()], [1, 'failed', undefined])
})

test('graceful stop during preparation admits no ask and leaves the input owed', async () => {
  let stop = new AbortController()
  let entered = false, open!: () => void
  let gate = new Promise<void>((go) => open = go)
  let { model, asked } = fake()
  let p = proc(store(), 'w1', model, {
    stopping: stop.signal,
    contextItems: async () => {
      entered = true
      await gate
      return new Map()
    },
  })
  await p.g.apply(ask('s1'))
  let run = settle(p.g, 's1', p.r)
  await until(() => entered)
  stop.abort()
  open()
  await run
  assertEquals(asked.length, 0)
  assertEquals(await kinds(p, 's1'), ['input'])
  assertEquals(statusOf(await transcript(p.g, 's1')), 'pending')
})

test('graceful stop after ask persistence drains the admitted dispatch', async () => {
  let stop = new AbortController()
  let { model, asked } = fake()
  let p = proc(store(), 'w1', model, { stopping: stop.signal })
  await p.g.apply(ask('s1'))
  let apply = p.g.apply.bind(p.g)
  p.g.apply = async (...args) => {
    let landed = await apply(...args)
    if (landed.some((b) => b.ask)) stop.abort()
    return landed
  }
  await settle(p.g, 's1', p.r)
  assertEquals(asked.length, 1)
  assertEquals(await kinds(p, 's1'), ['input', 'ask', 'output'])
  assertEquals(statusOf(await transcript(p.g, 's1')), 'settled')
})

for (let shutdown of [true, false]) {
  test(
    shutdown
      ? 'a tool cancelled by worker shutdown is interrupted and the next worker continues'
      : 'an independent tool abort during worker shutdown still reports a failure',
    async () => {
      let s = store(), stop = new AbortController()
      let started = Promise.withResolvers<void>()
      let defect = new DOMException('Tool transport failed', 'AbortError')
      let reports: unknown[] = [], runs = 0
      let { model } = script((n) =>
        n == 1 ? [{ kind: 'call', id: 'c1', name: 'slow', args: '{}' }] : done
      )
      let tool: Runner['tools'][number] = {
        name: 'slow',
        description: 'Wait for the worker to stop',
        parameters: { type: 'object', properties: {} },
        run: (_args, ctx) => {
          let signal = ctx?.signal
          assert(signal)
          runs++
          let failed = new Promise<never>((_, reject) => {
            signal.addEventListener('abort', () => {
              reject(shutdown ? signal.reason : defect)
            }, { once: true })
          })
          started.resolve()
          return failed
        },
      }
      let a = proc(s, 'w1', model, {
        stopping: stop.signal,
        tools: [tool],
        report: (error) => void reports.push(error),
      })
      await a.g.apply([
        { entity: { eid: toolEid(tool.name) }, tool: { name: tool.name } },
        ...ask('s1'),
      ])
      let working = a.fx.work(a.g, stop.signal)
      await started.promise
      stop.abort()
      await working
      await a.fx.idle()

      let entries = await transcript(a.g, 's1')
      let call = entries.find((b) => b.call)!
      assert(call.tool_async)
      assertEquals(
        (call.execution as Comp).state,
        shutdown ? 'interrupted' : 'failed',
      )
      assertEquals(
        (call.interrupted as Comp | undefined)?.code,
        shutdown ? 'restart' : undefined,
      )
      assertEquals(entries.filter((b) => b.result).length, 1)
      assertEquals(entries.some((b) => b.exception), !shutdown)
      assertEquals(reports, shutdown ? [] : [defect])
      if (shutdown) {
        let b = proc(s, 'w2', model, { tools: [tool] })
        await b.fx.work(b.g)
        await b.fx.idle()
        assertEquals(statusOf(await transcript(b.g, 's1')), 'settled')
        assertEquals(runs, 1)
      }
    },
  )
}

test('a replacement worker collects the same durable tool result after shutdown', async () => {
  let s = store(), stop = new AbortController()
  let now = Date.now(), runs = 0
  let reports: unknown[] = []
  let { model } = script((n) =>
    n == 1 ? [{ kind: 'call', id: 'c1', name: 'slow', args: '{}' }] : done
  )
  let tool: Runner['tools'][number] = {
    name: 'slow',
    description: 'Collect the durable operation result',
    parameters: { type: 'object', properties: {} },
    defers: () => true,
    run: async (_, ctx) => {
      assert(ctx)
      let source = ctx.call.entity.eid
      let result = await requestEffect(a.g, 'slow_operation', () => {
        stop.abort()
        return Promise.resolve({})
      }, {
        id: identityEid('effect for test tool', [source]),
        source,
        signal: ctx.signal,
        defer: ctx.deferred,
      })
      return textOf(result)
    },
  }
  let a = proc(s, 'w1', model, {
    stopping: stop.signal,
    tools: [tool],
    report: (error) => void reports.push(error),
  }, () => now)
  let b = proc(s, 'w2', model, { tools: [tool] }, () => now)
  let operation = answering('slow_operation', () => {
    runs++
    return { body: 'operation completed' }
  })
  a.fx.handle({ slow_operation: operation })
  b.fx.handle({ slow_operation: operation })
  await a.g.apply([
    { entity: { eid: toolEid(tool.name) }, tool: { name: tool.name } },
    ...ask('s1'),
  ])
  await a.fx.work(a.g, stop.signal)
  await a.fx.idle()

  let entries = await transcript(a.g, 's1')
  let call = entries.find((b) => b.call)!
  assertEquals((call.execution as Comp).by ?? null, null)
  assertEquals(call.interrupted, undefined)
  assert(!entries.some((b) => b.result || b.exception))
  assertEquals(reports, [])

  await b.fx.work(b.g)
  now += 1000
  await b.fx.work(b.g)
  await b.fx.idle()
  entries = await transcript(b.g, 's1')
  assertEquals(statusOf(entries), 'settled')
  assertEquals(entries.filter((b) => b.result).map(textOf), [
    'operation completed',
  ])
  assertEquals(runs, 1)
})

test('a call whose worker crashed is recovered by the next, not ended or run again', async () => {
  let runs = 0
  let { model } = script(() => done)
  let tool: Runner['tools'][number] = {
    name: 'slow',
    description: 'Launch something that outlives its worker',
    parameters: { type: 'object', properties: {} },
    run: () => (runs++, 'ran again'),
    recover: () => 'read from its receipt',
  }
  let p = proc(store(), 'w2', model, { tools: [tool] })
  await p.g.apply([
    { entity: { eid: toolEid(tool.name) }, tool: { name: tool.name } },
    { entity: { eid: 'w1' }, exit: {} },
    ...ask('s1'),
    {
      entity: { eid: 's1:ask' },
      entry: { session: 's1' },
      ask: { through: 's1:in' },
      attempt: {},
    },
    {
      entity: { eid: 's1:call' },
      entry: { session: 's1' },
      call: { to: toolEid(tool.name), id: 'c1', args: {}, source: 's1:ask' },
      tool_async: {},
      execution: { by: 'w1' },
    },
  ], { trusted: true })
  // What the next host does for a process that ended without closing.
  await runner(p.g, { tools: [], owner: 'w2' }).interrupt('w1 died', 'w1')
  await p.fx.work(p.g)
  await p.fx.idle()
  let entries = await transcript(p.g, 's1')
  assertEquals(entries.filter((b) => b.result).map(textOf), [
    'read from its receipt',
  ])
  assertEquals(runs, 0)
  assertEquals(statusOf(entries), 'settled')
})

// Calls a dead worker left held, whose own runs are spent: only the start-up
// recovery takes them up.
let left = async (s: Storage, name: string, calls: string[]) => {
  let g = graph({ storage: s, vocab, plugins: [sessions()] })
  await g.apply([
    { entity: { eid: toolEid(name) }, tool: { name } },
    { entity: { eid: 'w1' }, exit: {} },
    ...ask('s1'),
    {
      entity: { eid: 's1:ask' },
      entry: { session: 's1' },
      ask: { through: 's1:in' },
      attempt: {},
    },
    ...calls.map((id) => ({
      entity: { eid: `s1:${id}` },
      entry: { session: 's1' },
      call: { to: toolEid(name), id, args: {}, source: 's1:ask' },
      tool_async: {},
      execution: { state: 'running', by: 'w1' },
    })),
  ], { trusted: true })
}

test('a recovered call that never ends holds back no other, and is handed back when its worker leaves', async () => {
  let s = store(), time = clock(), stop = new AbortController()
  let both = Promise.withResolvers<void>()
  let hung = Promise.withResolvers<string>()
  let begun: string[] = []
  let { model } = script(() => done)
  let tool: Runner['tools'][number] = {
    name: 'read',
    description: 'A read that hears no signal',
    parameters: { type: 'object', properties: {} },
    readOnly: true,
    run: (_, ctx) => {
      begun.push(ctx!.call.entity.eid)
      if (begun.length == 2) both.resolve()
      return hung.promise
    },
  }
  await left(s, 'read', ['c1', 'c2'])
  let p = proc(s, 'w2', model, {
    tools: [tool],
    stopping: stop.signal,
    clock: time,
    grace: 60_000,
  })
  let working = p.fx.work(p.g, stop.signal)
  try {
    await both.promise
    stop.abort()
    await time.advance(59_999)
    let results = async () =>
      (await transcript(p.g, 's1')).filter((b) => b.result).length
    assertEquals(await results(), 0)
    await time.advance(1)
    await working
    await p.fx.idle()
    assertEquals(await results(), 2)
    let entries = await transcript(p.g, 's1')
    assertEquals(
      entries.filter((b) => b.call).map((b) => (b.interrupted as Comp)?.code),
      ['restart', 'restart'],
    )
    assertEquals(begun.sort(), ['s1:c1', 's1:c2'])
  } finally {
    stop.abort()
    hung.resolve('late')
    await working
    await p.fx.idle()
  }
})

// A worker leaves while its transcript waits on a child, and another takes the
// call up once the child has stopped.
let handed = await (async () => {
  let s = store(), stop = new AbortController()
  let { model } = script((n) =>
    n == 1
      ? [{
        kind: 'call',
        id: 'c1',
        name: 'wait',
        args: '{"children":["kid"],"timeout":600000}',
      }]
      : done
  )
  let started = Promise.withResolvers<void>()
  let tools: Runner['tools'] = []
  let a = proc(s, 'w1', model, { stopping: stop.signal, tools })
  let b = proc(s, 'w2', model, { tools })
  let wait = sessionTools(a.g, a.r).find((t) => t.name == 'wait')!
  tools.push({
    ...wait,
    run: (args, ctx) => {
      started.resolve()
      return wait.run(args, ctx)
    },
  })
  await a.g.apply([
    { entity: { eid: toolEid('wait') }, tool: { name: 'wait' } },
    ...ask('s1'),
    { entity: { eid: 'kid' }, session: {}, spawned: { parent: 's1' } },
  ], { trusted: true })
  let working = a.fx.work(a.g, stop.signal)
  await started.promise
  stop.abort()
  await working
  await a.fx.idle()
  let left = await transcript(a.g, 's1')
  await b.g.apply([{
    entity: { eid: 'kid:stop' },
    entry: { session: 'kid' },
    stop: {},
  }], { trusted: true })
  await b.fx.work(b.g)
  await b.fx.idle()
  return { left, entries: await transcript(b.g, 's1') }
})()

test('a child wait outlives its worker and answers from the replacement', () => {
  assertEquals(handed.left.filter((e) => e.result), [])
  assertEquals(statusOf(handed.entries), 'settled')
  assertEquals(
    handed.entries.filter((e) => e.result).map((e) => JSON.parse(textOf(e))),
    [[{ session: 'kid', status: 'stopped', output: '' }]],
  )
})

test('a quiet provider yields its admitted step to the replacement worker', async () => {
  let s = store(), time = clock(), stop = new AbortController()
  let sent = Promise.withResolvers<AbortSignal>()
  let pending = Promise.withResolvers<Reply>()
  let a = proc(s, 'w1', (req) => {
    let signal = req.signal!
    signal.addEventListener('abort', () => pending.reject(signal.reason), {
      once: true,
    })
    req.onText?.({ index: 0, id: 'partial', text: 'partial reply' })
    sent.resolve(signal)
    return pending.promise
  }, { clock: time, stopping: stop.signal, streaming: true, grace: 60_000 })
  let { model, asked } = fake()
  let b = proc(s, 'w2', model, { streaming: true })
  await a.g.apply(ask('s1'))
  let working = a.fx.work(a.g, stop.signal)
  let signal = await sent.promise
  try {
    stop.abort()
    await time.advance(59_999)
    assertEquals(signal.aborted, false)
    await time.advance(1)
    assert(signal.aborted)
  } finally {
    stop.abort()
    pending.resolve({ id: 'cleanup', model: 'fake-1', items: done })
    await working
    await a.fx.idle()
  }
  await b.fx.work(b.g)
  let entries = await transcript(b.g, 's1')
  let interrupted = entries.find((entry) => entry.interrupted)
  assertEquals((interrupted?.interrupted as Comp)?.code, 'restart')
  assert(entries.some((entry) => textOf(entry) == 'partial reply'))
  assertEquals(statusOf(entries), 'settled')
  assertEquals(asked.length, 1)
})

// Build and seed the two graphs before timing; both workers still start,
// contend for the real session lease, drain and hand over inside the case.
let replacement = await (async () => {
  let s = store()
  let stop = new AbortController(), nextStop = new AbortController()
  let open!: () => void
  let gate = new Promise<void>((go) => open = go)
  let asks = 0, runs = 0
  let asked = Promise.withResolvers<void>()
  let ready = Promise.withResolvers<void>()
  let settled = Promise.withResolvers<void>()
  let tool = {
    name: 'echo',
    description: 'say it back',
    parameters: { type: 'object', properties: {} },
    run: () => {
      runs++
      return 'echoed'
    },
  }
  let model: Model = async (req) => {
    if (++asks == 1) {
      asked.resolve()
      await gate
      req.signal?.throwIfAborted()
      return {
        id: 'call',
        model: req.model,
        items: [{ kind: 'call', id: 'c1', name: 'echo', args: '{}' }],
      }
    }
    assert(
      req.items.some((item) =>
        item.kind == 'result' && item.output.includes('echoed')
      ),
    )
    return {
      id: 'done',
      model: req.model,
      items: [{ kind: 'assistant', text: 'done' }],
    }
  }
  let a = proc(s, 'w1', model, { stopping: stop.signal, tools: [tool] })
  let available!: ReturnType<typeof answers>
  let b = proc(s, 'w2', model, {
    tools: [tool],
    // A progress-only reply is runnable upstream, but this model waits for
    // the echo's final. Preserve the session argument at the readiness seam.
    answers: async (using, current) => {
      if (!await available(using, current)) return false
      // A tool effect checks provider availability without a session.
      if (current == null) return true
      assertEquals(current, 's1')
      let entries = await transcript(b.g, current)
      return !entries.some((entry) => entry.call) ||
        entries.some((entry) => entry.result)
    },
    each: (step) => {
      if (step.status == 'settled') settled.resolve()
    },
  })
  available = answers(b.g, {}, model)
  await a.g.apply([
    { entity: { eid: toolEid('echo') }, tool: { name: 'echo' } },
    ...ask('s1'),
  ])
  let read = b.g.read.bind(b.g)
  b.g.read = async (...args) => {
    let found = await read(...args)
    if (JSON.stringify(args[0]).includes('"effect","state"')) ready.resolve()
    return found
  }
  return {
    a,
    b,
    stop,
    nextStop,
    open,
    asked,
    ready,
    settled,
    counts: () => ({ asks, runs }),
  }
})()

test('a ready replacement continues a drained multi-step turn without a nudge', async () => {
  let { a, b, stop, nextStop, open, asked, ready, settled, counts } =
    replacement
  let first = a.fx.work(a.g, stop.signal)
  let second: ReturnType<typeof b.fx.work> | undefined
  try {
    await asked.promise
    second = b.fx.work(b.g, nextStop.signal)
    // The replacement has polled the queue while w1 still owns its lease.
    await ready.promise
    await settle(b.g, 's1', b.r)
    assertEquals(counts(), { asks: 1, runs: 0 })
    stop.abort()
    open()
    await first
    await a.fx.idle()
    // The replacement's next pass, which its nap would reach within a second.
    b.fx.wake()
    await settled.promise
    assertEquals(counts(), { asks: 2, runs: 1 })
    let entries = await transcript(b.g, 's1')
    assertEquals(statusOf(entries), 'settled')
    assertEquals(textOf(entries.find((entry) => entry.result)!), 'echoed')
    assertEquals(textOf(entries.at(-1)!), 'done')
    assertEquals(entries.filter((b) => b.result).length, 1)
    assertEquals(entries.filter((b) => !b.tool_progress).map(kindOf), [
      'input',
      'ask',
      'call',
      'result',
      'ask',
      'output',
    ])
  } finally {
    stop.abort()
    nextStop.abort()
    open()
    await first
    await second
    await a.fx.idle()
    await b.fx.idle()
  }
})

test('duplicate transcript wakes leave pool room for another transcript', async () => {
  let gate = Promise.withResolvers<void>()
  let asked: string[] = []
  let model: Model = async (req) => {
    let text = JSON.stringify(req.items)
    asked.push(text)
    if (text.includes('hold first')) await gate.promise
    return { id: 'done', model: req.model, items: done }
  }
  let p = proc(store(), 'w1', model, {}, undefined, 2)
  let stop = new AbortController()
  let working = p.fx.work(p.g, stop.signal)
  try {
    await p.g.apply(ask('s1', 'hold first'))
    await until(() => asked.length == 1)
    for (let i = 0; i < 8; i++) await enqueue(p.g, 'session_run', 's1')
    await p.g.apply(ask('s2', 'answer second'))
    await until(async () => statusOf(await transcript(p.g, 's2')) == 'settled')
    assertEquals(statusOf(await transcript(p.g, 's1')), 'running')
    await p.g.apply([{
      entity: { eid: 'later-input' },
      entry: { session: 's1' },
      content: { body: 'one more answer' },
      using: { provider: P, model: M },
    }])
    gate.resolve()
    await until(async () => statusOf(await transcript(p.g, 's1')) == 'settled')
    assertEquals(asked.length, 3)
  } finally {
    gate.resolve()
    stop.abort()
    await working
    await p.fx.idle()
  }
})

test('duplicate wakes waiting on another worker leave pool room', async () => {
  let gate = Promise.withResolvers<void>()
  let first = fake(gate.promise), second = fake()
  let shared = store()
  let a = proc(shared, 'w1', first.model)
  let b = proc(shared, 'w2', second.model, {}, undefined, 2)
  await a.g.apply(ask('s1'))
  let active = settle(a.g, 's1', a.r)
  await until(() => first.asked.length == 1)
  let stop = new AbortController()
  let working = b.fx.work(b.g, stop.signal)
  try {
    for (let i = 0; i < 8; i++) await enqueue(b.g, 'session_run', 's1')
    await b.g.apply(ask('s2'))
    await until(async () => statusOf(await transcript(b.g, 's2')) == 'settled')
    assertEquals(first.asked.length, 1)
    assertEquals(second.asked.length, 1)
  } finally {
    gate.resolve()
    stop.abort()
    await active
    await working
    await b.fx.idle()
  }
})

// Capability becoming available preserves the original obligation, while
// terminal transcripts never wait for a provider they no longer need.
let availability = await (async () => {
  let s = store(), ready = false, time = 0
  let { model, asked } = fake()
  let a = proc(s, 'w1', model, { answers: () => ready }, () => time)
  await a.g.apply(ask('waiting'))
  await a.fx.work(a.g)
  let waiting = await a.g.read(
    '.effect.handler=session_run .effect.state=pending',
  )
  let before = asked.length
  time = 1000
  ready = true
  let b = proc(s, 'w2', model, { answers: () => ready }, () => time)
  await b.fx.work(b.g)
  await b.fx.idle()
  let status = statusOf(await transcript(b.g, 'waiting'))
  ready = false
  await b.g.apply([
    ...ask('ended'),
    { entity: { eid: 'ended-stop' }, entry: { session: 'ended' }, stop: {} },
  ])
  await b.fx.work(b.g)
  await b.fx.idle()
  let left = await b.g.read('.effect.handler=session_run .effect.state=pending')
  await b.g.apply([
    ...ask('outside'),
    { entity: { eid: 'outside' }, process: { pid: 123 } },
  ])
  await b.fx.work(b.g)
  await b.fx.idle()
  let outside = await b.g.read(
    '.effect.handler=session_run .effect.state=pending',
  )
  return { waiting, before, asked: asked.length, status, left, outside }
})()

test('unavailable providers leave work queued until a replacement can answer', () => {
  assertEquals(availability.before, 0)
  assertEquals(availability.waiting.length, 1)
  match(availability.waiting[0], { effect: { attempts: 0 } })
  assertEquals(availability.asked, 1)
  assertEquals(availability.status, 'settled')
})

test('terminal transcripts do not defer work for an unavailable provider', () => {
  assertEquals(availability.left, [])
})

test('a transcript another command line runs leaves no work waiting for a host', () => {
  assertEquals(availability.outside, [])
})

let managed = proc(store(), 'w1', fake().model, { answers: () => false })
await managed.g.apply([
  ...ask('queued-cli', 'managed', CLI),
  ...ask('native-cli', 'native', CLI),
  { entity: { eid: 'native-cli' }, native: {} },
])
test('the native runner defers its own unavailable provider while managed launches wait in their own queue', async () => {
  await managed.fx.work(managed.g)
  await managed.fx.idle()
  let pending = await managed.g.read(
    '.effect.handler=session_run .effect.state=pending .fields=effect.target',
  )
  assertEquals(pending.map((b) => (b.effect as Comp).target), ['native-cli:in'])
})

// A transcript that ends is told to its host, however it ended: a reply, and
// a stop written later while it rested, which no step of its own took.
let ending = await (async () => {
  let ends: string[] = []
  let p = proc(store(), 'w1', fake().model, {
    ended: async (session) =>
      void ends.push(statusOf(await transcript(p.g, session))),
  })
  await p.g.apply(ask('told'))
  await p.fx.work(p.g)
  await p.fx.idle()
  let replied = ends.length
  await p.g.apply([{
    entity: { eid: 'told:stop' },
    entry: { session: 'told' },
    stop: {},
  }])
  await p.fx.work(p.g)
  await p.fx.idle()
  return { replied, last: ends.at(-1) }
})()

test('a transcript that ends is told so, a stop written while it rests too', () => {
  assertEquals([ending.replied > 0, ending.last], [true, 'stopped'])
})

// Words given while a reply is written: the reply is told to its host at once
// (`replied`), and the turn carries on to the words, which end it.
let carried = await (async () => {
  let told: string[] = []
  let calls = 0
  let model: Model = async (req) => {
    if (!calls++) {
      await p.g.apply([{
        entity: { eid: 'late:more' },
        entry: { session: 'late' },
        content: { body: 'and the logo' },
      }])
    }
    return { id: `r${calls}`, model: req.model, items: done }
  }
  let p = proc(store(), 'w1', model, {
    replied: (session) => Promise.resolve(void told.push(`replied ${session}`)),
    ended: (session) => Promise.resolve(void told.push(`ended ${session}`)),
  })
  await p.g.apply(ask('late'))
  await p.fx.work(p.g)
  await p.fx.idle()
  return { told, kinds: (await transcript(p.g, 'late')).map(kindOf) }
})()

test('a reply said while newer words wait is told at once, and the turn carries on', () => {
  assertEquals(carried, {
    told: ['replied late', 'ended late'],
    kinds: ['input', 'ask', 'input', 'output', 'ask', 'output'],
  })
})

// A line said beside a call is no reply: its turn waits on the call, and
// only the reply that ends the turn is told (T-7587). The call streams, so
// its answer lands before the step that asked it ends, as the Operator's do.
let beside = await (async () => {
  let told: string[] = []
  let asks = 0
  let call = { kind: 'call' as const, id: 'c1', name: 'echo', args: '{}' }
  let model: Model = async (req) => {
    if (++asks > 1) return { id: `r${asks}`, model: req.model, items: done }
    req.onCall?.(call)
    await until(async () =>
      (await transcript(p.g, 'beside')).some((b) => b.result)
    )
    return {
      id: `r${asks}`,
      model: req.model,
      items: [{ kind: 'assistant', text: "I'll check." }, call],
    }
  }
  let p = proc(store(), 'w1', model, {
    streaming: true,
    tools: [{
      name: 'echo',
      description: 'say it back',
      parameters: { type: 'object', properties: {} },
      run: () => 'echoed',
    }],
    replied: (session) => Promise.resolve(void told.push(`replied ${session}`)),
    ended: (session) => Promise.resolve(void told.push(`ended ${session}`)),
  })
  await p.g.apply([
    { entity: { eid: toolEid('echo') }, tool: { name: 'echo' } },
    ...ask('beside'),
  ])
  await p.fx.work(p.g)
  await p.fx.idle()
  return told
})()

test('a line said beside a call is not told as a reply; the turn ends on its reply', () => {
  assertEquals(beside, ['ended beside'])
})
