// Hosted steps return independently; a model turn starts while tools run only
// for something new: a result, an input, or the Pending of a call that
// outlasted its patience.
import { line } from '@yaks/query'
import { equal, test, until } from '@yaks/testing'
import { graph, identityEid } from '@yaks/graph'
import { effectDoc } from '@yaks/effects'
import { kernelDoc } from '@yaks/kernel/vocab'
import { type Model, modelDoc, type Request } from '@yaks/model'
import { executionComputed, toolEid, toolsDoc } from '@yaks/tools'
import { Busy } from '@yaks/tools/errors'
import { loadVocab, pick } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { running } from './run.ts'
import { ram } from '@yaks/ram'
import { sessions } from './plugin.ts'
import { kindOf, statusComputed } from './state.ts'
import { attemptComputed } from './attempt.ts'
import { PENDING } from './project.ts'

let vocab = loadVocab([
  sessionDoc,
  toolsDoc,
  modelDoc,
  effectDoc,
  pick(kernelDoc, ['interrupted', 'failed']),
])
let M = identityEid('model', ['fake'])
let P = identityEid('provider', ['fake'])
let g = graph({
  storage: ram(vocab, {
    computed: {
      ...statusComputed,
      ...attemptComputed,
      ...executionComputed,
    },
  }),
  vocab,
  plugins: [sessions()],
})
// Two transcripts: `s` runs with the default patience, `q` with none.
await g.apply([
  { entity: { eid: 's' }, session: { id: 's' } },
  { entity: { eid: 'q' }, session: { id: 'q' } },
  { entity: { eid: 'worker' }, session: { id: 'worker' } },
  { entity: { eid: M }, model: { name: 'fake' } },
  { entity: { eid: P }, provider: { name: 'fake' } },
  { entity: { eid: toolEid('read') }, tool: { name: 'read' } },
  ...['s', 'q'].map((session) => ({
    entity: { eid: `input-${session}` },
    entry: { session },
    content: { body: 'read both' },
    using: { model: M, provider: P },
  })),
])
// The model calls `read` twice when it has called nothing yet, then is done.
let asks: Request[] = [], started: number[] = []
let release!: () => void
let gate = Promise.resolve()
let both!: () => void
let began = Promise.resolve()
let hold = () => {
  gate = new Promise<void>((go) => release = go)
  began = new Promise<void>((go) => both = go)
  started = []
}
let steer = false
let model: Model = async (request) => {
  asks.push(request)
  if (steer) {
    steer = false
    await g.apply([{
      entity: { eid: 'steering' },
      entry: { session: 's' },
      content: { body: 'one more thing' },
    }])
  }
  return {
    id: String(asks.length),
    model: request.model,
    items: request.items.some((item) => item.kind == 'call')
      ? [{ kind: 'assistant' as const, text: 'done' }]
      : [1, 2].map((n) => ({
        kind: 'call' as const,
        id: `call${n}`,
        name: 'read',
        args: JSON.stringify({ n }),
      })),
  }
}
let handlers = (patience?: number) =>
  running(g, {
    holder: 'worker',
    model,
    ...patience == null ? {} : { patience },
    tools: [{
      name: 'read',
      description: '',
      parameters: {},
      run: async (args) => {
        started.push(Number(args.n))
        if (started.length == 2) both()
        await gate
        return `FINAL_${args.n}`
      },
    }],
  })
let entries = async (session: string) =>
  await g.read(line`.entry.session=${session} .order=entry.seq *`)
// A transcript asked once, its two calls run to their finals, and every
// model turn taken while they ran.
let turn = async (session: string, patience?: number) => {
  let h = handlers(patience)
  let run = (handler: string, target: string, name = 'session') =>
    h[handler](
      { kind: 'matched', entity: { eid: target }, name },
      g.outside,
      (rows) => g.apply(rows),
    )
  hold()
  let from = asks.length
  await run('session_run', `input-${session}`, 'using')
  let calls = (await entries(session)).filter((b) => b.call)
  let asked = asks.length - from
  let tools = calls.map((call) => run('session_tool', call.entity.eid))
  await began
  if (patience == 0) {
    await until(async () =>
      (await entries(session)).filter((b) => b.tool_progress).length == 2
    )
  }
  await run('session_run', session)
  let running = asks.length - from
  release()
  await Promise.all(tools)
  let finals = (await entries(session)).filter((b) => b.result)
  await run('session_run', finals[0].entity.eid, 'result')
  return {
    asked,
    calls: calls.length,
    running,
    finished: asks.length - from,
    kinds: (await entries(session)).map(kindOf),
    next: asks.at(-1)!,
    run,
  }
}
// What answers the calls in a request, line by line, without their timing.
let answers = (request: Request) =>
  request.items.flatMap((item) =>
    item.kind == 'result'
      ? [item.output]
      : item.kind == 'user' && item.text.includes('FINAL_')
      ? [item.text]
      : []
  ).map((text) => text.split('\n').filter((line) => !line.startsWith('took ')))

let s = await turn('s')
let q = await turn('q', 0)

test('one hosted model step returns before its tool calls execute', () => {
  equal([s.asked, s.calls], [1, 2])
})

test('calls that answer within their patience start no turn while they run', () => {
  equal([s.running, s.finished], [1, 2])
  equal(s.kinds, [
    'input',
    'ask',
    'call',
    'call',
    'result',
    'result',
    'ask',
    'output',
  ])
  equal(answers(s.next), [['From the read tool (call call1):', 'FINAL_1'], [
    'From the read tool (call call2):',
    'FINAL_2',
  ]])
})

test('calls that outlast their patience get a Pending, and the model goes on', () => {
  equal([q.running, q.finished], [2, 3])
  equal(q.kinds.filter((k) => k == 'result').length, 4)
  equal(answers(q.next), [
    ['From the system:', PENDING],
    ['From the system:', PENDING],
    [
      'From the read tool (call call1):',
      'The pending read call call1 {"n":1} finished:',
      'FINAL_1',
    ],
    [
      'From the read tool (call call2):',
      'The pending read call call2 {"n":2} finished:',
      'FINAL_2',
    ],
  ])
})

await g.apply([{
  entity: { eid: 'later' },
  entry: { session: 's' },
  content: { body: 'continue' },
}])
steer = true
let before = asks.length
await s.run('session_run', 'later', 'using')
let firstStep = asks.length - before
await s.run('session_run', 'steering', 'using')
let secondStep = asks.length - before

test('input arriving during a model step is consumed by its own owed step', () => {
  equal([firstStep, secondStep], [1, 2])
})

// Stopped once its calls were written: each is answered as not run, so new
// words find nothing owed.
await g.apply([
  { entity: { eid: 'x' }, session: { id: 'x' } },
  {
    entity: { eid: 'input-x' },
    entry: { session: 'x' },
    content: { body: 'read both' },
    using: { model: M, provider: P },
  },
])
let x = handlers()
let at = (handler: string, target: string, name = 'session') =>
  x[handler](
    { kind: 'matched', entity: { eid: target }, name },
    g.outside,
    (rows) => g.apply(rows),
  )
await at('session_run', 'input-x', 'using')
await g.apply([{
  entity: { eid: 'stop-x' },
  entry: { session: 'x' },
  stop: {},
}])
started = []
for (let call of (await entries('x')).filter((b) => b.call)) {
  await at('session_tool', call.entity.eid)
}
await g.apply([{
  entity: { eid: 'again-x' },
  entry: { session: 'x' },
  content: { body: 'go on' },
}])
await at('session_run', 'again-x', 'using')

test('a call a stop kept from starting is answered as not run', async () => {
  equal(started, [])
  equal((await entries('x')).map(kindOf), [
    'input',
    'ask',
    'call',
    'call',
    'stop',
    'result',
    'result',
    'input',
    'ask',
    'output',
  ])
  equal((await g.get(['x']))[0]?.session, { id: 'x', status: 'settled' })
})

// A call that put its claim down to wait (`defer`) is still owed its result
// when its session fails or stops meanwhile.
let ending = async (session: string, end: Record<string, unknown>) => {
  let ready = false, deferrals = 0
  let h = running(g, {
    holder: 'worker',
    model,
    tools: [{
      name: 'read',
      description: '',
      parameters: {},
      defers: () => true,
      run: (args) => {
        if (!ready) throw new Busy('Waiting for read', 1)
        return `FINAL_${args.n}`
      },
    }],
  })
  let attempt = {
    defer: () => {
      deferrals++
      return Promise.resolve()
    },
  } as unknown as Parameters<typeof h[string]>[3]
  let run = (handler: string, target: string, name = 'session') =>
    h[handler](
      { kind: 'matched', entity: { eid: target }, name },
      g.outside,
      (rows) => g.apply(rows),
      attempt,
    )
  await g.apply([
    { entity: { eid: session }, session: { id: session } },
    {
      entity: { eid: `input-${session}` },
      entry: { session },
      content: { body: 'read both' },
      using: { model: M, provider: P },
    },
  ])
  await run('session_run', `input-${session}`, 'using')
  let calls = (await entries(session)).filter((b) => b.call)
  for (let call of calls) await run('session_tool', call.entity.eid)
  await g.apply([{
    entity: { eid: `end-${session}` },
    entry: { session },
    ...end,
  }], { trusted: true })
  let status = async () =>
    ((await g.get([session]))[0]?.session as { status: string }).status
  let ended = await status()
  ready = true
  for (let call of calls) await run('session_tool', call.entity.eid)
  let results = (await entries(session)).filter((b) => b.result)
  await run('session_run', results[0]?.entity.eid ?? session, 'result')
  let after = await status()
  await g.apply([{
    entity: { eid: `again-${session}` },
    entry: { session },
    content: { body: 'go on' },
  }])
  await run('session_run', `again-${session}`, 'using')
  return {
    deferrals,
    ended,
    results: results.map((b) => (b.content as { body: string }).body),
    after,
    last: await status(),
  }
}
let failed = await ending('failed', {
  exception: { type: 'Error', value: 'lost' },
  content: { body: 'lost' },
})
let halted = await ending('halted', { stop: {} })

test('a waiting call answers a session that failed, which goes on from it', () => {
  equal(failed, {
    deferrals: 2,
    ended: 'failed',
    results: ['FINAL_1', 'FINAL_2'],
    after: 'settled',
    last: 'settled',
  })
})

test('a waiting call answers a stopped session without reopening it', () => {
  equal(halted, {
    deferrals: 2,
    ended: 'stopped',
    results: ['FINAL_1', 'FINAL_2'],
    after: 'stopped',
    last: 'settled',
  })
})

// A tool waiting on a worker that stays holds its claim and writes nothing
// until that worker leaves, which hands the call to the next one.
let staying = await (async () => {
  let session = 'stays', ready = false, deferrals = 0
  let told: (boolean | undefined)[] = []
  let waiting = Promise.withResolvers<void>()
  let leaving = new AbortController()
  let h = (stopping?: AbortSignal) =>
    running(g, {
      holder: 'worker',
      model,
      ...stopping ? { stopping } : {},
      tools: [{
        name: 'read',
        description: '',
        parameters: {},
        defers: () => true,
        run: async (args, ctx) => {
          told.push(ctx?.deferred)
          if (ready) return `FINAL_${args.n}`
          waiting.resolve()
          return await new Promise<string>((_, no) =>
            ctx!.signal!.addEventListener(
              'abort',
              () => no(ctx!.signal!.reason),
              { once: true },
            )
          )
        },
      }],
    })
  let attempt = {
    stays: true,
    defer: () => {
      deferrals++
      return Promise.resolve()
    },
  } as unknown as Parameters<ReturnType<typeof h>[string]>[3]
  let run = (
    handlers: ReturnType<typeof h>,
    handler: string,
    target: string,
    name = 'session',
  ) =>
    handlers[handler](
      { kind: 'matched', entity: { eid: target }, name },
      g.outside,
      (rows) => g.apply(rows),
      attempt,
    )
  await g.apply([
    { entity: { eid: session }, session: { id: session } },
    {
      entity: { eid: `input-${session}` },
      entry: { session },
      content: { body: 'read both' },
      using: { model: M, provider: P },
    },
  ])
  let first = h(leaving.signal)
  await run(first, 'session_run', `input-${session}`, 'using')
  let [call] = (await entries(session)).filter((b) => b.call)
  let holder = async () =>
    ((await g.get([call.entity.eid]))[0].execution as { by?: string }).by
  let held = run(first, 'session_tool', call.entity.eid)
  await waiting.promise
  let during = { by: await holder(), deferrals }
  leaving.abort(new Error('leaving'))
  await held
  let left = { by: await holder(), deferrals }
  ready = true
  await run(h(), 'session_tool', call.entity.eid)
  let results = (await entries(session)).filter((b) => b.result)
  return {
    told,
    during,
    left,
    results: results.map((b) => (b.content as { body: string }).body),
  }
})()

test('a tool waits in place on a worker that stays, and is handed on when it leaves', () => {
  equal(staying, {
    told: [false, false],
    during: { by: 'worker', deferrals: 0 },
    left: { by: undefined, deferrals: 1 },
    results: ['FINAL_1'],
  })
})

// A run retried while the process that held its call is still shutting down.
let left = await (async () => {
  let session = 'left', deferrals = 0, over = false, ran = 0
  let h = running(g, {
    holder: 'worker',
    model,
    gone: (holder) => Promise.resolve(holder == 'old' && over),
    tools: [{
      name: 'read',
      description: '',
      parameters: {},
      readOnly: true,
      run: (args) => {
        ran++
        return `FINAL_${args.n}`
      },
    }],
  })
  let attempt = {
    defer: () => {
      deferrals++
      return Promise.resolve()
    },
  } as unknown as Parameters<typeof h[string]>[3]
  let run = (handler: string, target: string, name = 'session') =>
    h[handler](
      { kind: 'matched', entity: { eid: target }, name },
      g.outside,
      (rows) => g.apply(rows),
      attempt,
    )
  await g.apply([
    { entity: { eid: 'old' }, session: { id: 'old' } },
    { entity: { eid: session }, session: { id: session } },
    {
      entity: { eid: `input-${session}` },
      entry: { session },
      content: { body: 'read both' },
      using: { model: M, provider: P },
    },
  ])
  await run('session_run', `input-${session}`, 'using')
  let [call] = (await entries(session)).filter((b) => b.call)
  await g.apply([{ entity: call.entity, execution: { by: 'old' } }], {
    trusted: true,
  })
  let seen = async () => ({
    deferrals,
    ran,
    results: (await entries(session)).filter((b) => b.result).length,
  })
  await run('session_tool', call.entity.eid)
  let during = await seen()
  over = true
  await run('session_tool', call.entity.eid)
  let after = await seen()
  await run('session_tool', call.entity.eid)
  return { during, after, again: await seen() }
})()

test('a call another process still holds is waited for, then answered', () => {
  equal(left, {
    during: { deferrals: 1, ran: 0, results: 0 },
    after: { deferrals: 1, ran: 1, results: 1 },
    again: { deferrals: 1, ran: 1, results: 1 },
  })
})

// Two runs of one call find its holder over at once: both read the claim
// before either lets it go.
let raced = await (async () => {
  let session = 'raced', deferrals = 0, ran = 0, looking = 0
  let met = Promise.withResolvers<void>()
  let h = running(g, {
    holder: 'worker',
    model,
    gone: async (holder) => {
      if (holder != 'over') return false
      // Each run asks here, then again in its step: the step's two meet.
      if (++looking == 4) met.resolve()
      if (looking > 2) await met.promise
      return true
    },
    tools: [{
      name: 'read',
      description: '',
      parameters: {},
      readOnly: true,
      run: (args) => {
        ran++
        return `FINAL_${args.n}`
      },
    }],
  })
  let attempt = {
    defer: () => {
      deferrals++
      return Promise.resolve()
    },
  } as unknown as Parameters<typeof h[string]>[3]
  let run = (handler: string, target: string, name = 'session') =>
    h[handler](
      { kind: 'matched', entity: { eid: target }, name },
      g.outside,
      (rows) => g.apply(rows),
      attempt,
    )
  await g.apply([
    { entity: { eid: 'over' }, session: { id: 'over' } },
    { entity: { eid: session }, session: { id: session } },
    {
      entity: { eid: `input-${session}` },
      entry: { session },
      content: { body: 'read both' },
      using: { model: M, provider: P },
    },
  ])
  await run('session_run', `input-${session}`, 'using')
  let [call] = (await entries(session)).filter((b) => b.call)
  await g.apply([{ entity: call.entity, execution: { by: 'over' } }], {
    trusted: true,
  })
  let ends = await Promise.allSettled([
    run('session_tool', call.entity.eid),
    run('session_tool', call.entity.eid),
  ])
  return {
    ends: ends.map((e) => e.status == 'rejected' ? String(e.reason) : 'ended'),
    deferrals,
    ran,
    results: (await entries(session)).filter((b) => b.result).length,
  }
})()

test('two runs recovering one call from a holder that is over answer it once', () => {
  equal(raced, {
    ends: ['ended', 'ended'],
    deferrals: 1,
    ran: 1,
    results: 1,
  })
})
