// The runner, end to end over a graph: what a host's call records, what the
// claim stops, what a throw lands, whose name the tool writes in — and the
// same rules registered as effects, which is how a call nobody is waiting on
// (one another process wrote, one that was scheduled) gets run.

import { line } from '@yaks/query'
import { clock, test, until } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import {
  argsOf,
  type Bundle,
  type Comp,
  graph,
  mint,
  Refused,
  Stale,
  token,
  type Tool,
} from '@yaks/graph'
import { effectDoc, effects } from '@yaks/effects'
import { ram } from '@yaks/ram'
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Asker, asker, installAsker } from '@yaks/graph/asker'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { idDoc } from '@yaks/id/vocab'
import { executionComputed } from './state.ts'
import { loadVocab } from '@yaks/vocab'
import { Busy } from './errors.ts'
import {
  answerOf,
  callDoc,
  CallError,
  CUT,
  faulted,
  Interrupted,
  pending,
  runner,
  said,
  texts,
  told,
  toolDoc,
  toolEid,
  UnfinishedCall,
  worded,
} from './mod.ts'

let echo: Tool = {
  noun: 'example',
  verb: 'echo',
  description: 'Echo a value',
  inputSchema: {
    type: 'object',
    required: ['value'],
    properties: {
      value: { type: 'string' },
      count: { type: 'integer', default: 2 },
    },
  },
  run: (call) => [{
    entity: { eid: '$said' },
    content: { body: `${argsOf(call).value} ${argsOf(call).count}` },
    output: { source: call.entity.eid },
  }],
}

let words = (extra: Record<string, unknown> = {}) =>
  loadVocab([callDoc, toolDoc, kernelDoc, provenanceDoc, idDoc, {
    $defs: {
      person: { component: true, properties: {} },
      // A row that refers to a person, named where a person is meant.
      pet: {
        component: true,
        properties: { owner: { type: 'string', ref: 'person' } },
      },
      // What a runner's owner is: a process, and its ending (@yaks/process).
      process: { component: true, properties: { pid: { type: 'integer' } } },
      exit: { component: true, properties: { code: { type: 'integer' } } },

      ...extra,
    },
  }], [kernelKeywords])

let world = (tools: Tool[] = [echo], owner?: string) => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { number: true, computed: executionComputed }),
  })
  if (owner) {
    g.apply(
      ['host1', 'host2', 'dead'].map((eid) => ({
        entity: { eid },
        person: {},
      })),
    )
  }
  return { g, r: runner(g, { tools, owner, report: () => {} }) }
}

// The same graph with the runner's rules registered as effects: one
// registration each, and then a call is run because it was written, not
// because somebody awaited it.
let watched = (tools: Tool[] = [echo], extra = {}) => {
  let vocab = words(extra)
  let fx = effects(vocab, { report: () => {} })
  let g = graph({
    vocab,
    storage: ram(vocab, { number: true, computed: executionComputed }),
    plugins: [fx],
  })
  let r = runner(g, { tools, report: () => {} })
  for (let rule of r.rules) fx.on(rule.plan, (e) => r.due(e.entity.eid))
  return { g, r, fx }
}

let called = (
  to: string,
  args: Record<string, unknown> = {},
  by?: string,
): Bundle => ({
  entity: { eid: mint() },
  call: { to: toolEid(to), args },
  ...(by ? { $actor: { by } } : {}),
})

let body = (b: Bundle | undefined) => String((b?.content as Comp)?.body ?? '')

test('explicit reconciliation selects owed identities without projecting targets', async () => {
  let vocab = words({
    session: {
      component: true,
      properties: { ended: { type: 'boolean' } },
    },
  })
  let storage = ram(vocab, { computed: executionComputed })
  let read = storage.read
  let projections: string[] = []
  storage.read = (...args) => {
    let found = read(...args)
    projections.push(
      ...found.filter((b) => b.call || b.session)
        .map((b) => b.entity.eid),
    )
    return found
  }
  let g = graph({ vocab, storage })
  let r = runner(g, { tools: [echo], report: () => {} })
  await r.ensure()
  await g.apply(
    Array.from({ length: 61 }, (_, i) => [
      { entity: { eid: `ended-${i}` }, session: { ended: true } },
      {
        entity: { eid: `answered-${i}` },
        call: { to: toolEid('example_echo'), args: { value: 'history' } },
        execution: {},
      },
      { entity: { eid: `result-${i}` }, result: { call: `answered-${i}` } },
    ]).flat(),
  )
  projections.length = 0
  assertEquals(await r.drive(), [])
  assertEquals(projections, [])
  await g.apply([{
    entity: { eid: 'owed' },
    call: { to: toolEid('example_echo'), args: { value: 'due' } },
  }])
  projections.length = 0
  assertEquals(body((await r.drive()).find((b) => b.result)), 'due 2')
  assertEquals(projections, [])
})

test('recorded call effects recover pending and crashed calls without reconciliation', async () => {
  let vocab = words(effectDoc.$defs)
  let storage = ram(vocab, { computed: executionComputed })
  let process = (owner: string) => {
    let errors: unknown[] = []
    let fx = effects(vocab, {
      defer: true,
      write: (b) => g.apply(b, { trusted: true }),
      report: (e) => void errors.push(e),
    })
    let g = graph({ vocab, storage, plugins: [fx] })
    let r = runner(g, { tools: [echo], owner, report: () => {} })
    fx.handle(Object.fromEntries(r.rules.map((p) => [
      p.rule.name,
      (e: { entity: { eid: string } }) => r.due(e.entity.eid),
    ])))
    return { g, r, fx, errors }
  }
  let first = process('old-worker')
  await first.r.ensure()
  await first.g.apply([
    { entity: { eid: 'old-worker' }, process: { pid: 1 } },
    ...['pending', 'crashed'].map((eid) => ({
      entity: { eid },
      call: { to: toolEid('example_echo'), args: { value: eid } },
    })),
  ])
  let owed = await first.g.read('.effect')
  assertEquals(owed.length, 2)
  // The old worker claimed both the effect and the call, then disappeared
  // before answering. The durable effect survives, even though call_ready
  // no longer matches the call's current execution mark.
  let crashed = owed.find((b) => (b.effect as Comp).target == 'crashed')!
  await first.g.apply([
    { entity: { eid: 'crashed' }, execution: { by: 'old-worker' } },
    { entity: { eid: 'old-worker' }, exit: { code: 1 } },
    {
      entity: crashed.entity,
      effect: {
        state: 'pending',
        lease_owner: 'old-worker',
        lease_token: 'abandoned',
        lease_expiry: '2000-01-01T00:00:00.000Z',
      },
    },
  ], { trusted: true })
  let next = process('new-worker')
  await next.g.apply([{
    entity: { eid: 'new-worker' },
    process: { pid: 2 },
  }])
  await next.fx.work(next.g, AbortSignal.abort(), 1)
  await next.fx.idle()
  assertEquals(next.errors, [])
  assertEquals((await next.g.read('.result')).length, 2)
  // Successful runs leave their results, not completed bookkeeping rows.
  assertEquals(await next.g.read('.effect'), [])
  await next.fx.work(next.g, AbortSignal.abort(), 1)
  assertEquals((await next.g.read('.result')).length, 2)
})

test('a scheduled call a busy service declined resumes without a failed attempt', async () => {
  let vocab = words(effectDoc.$defs)
  let time = clock(Date.now())
  let reports: unknown[] = []
  let fx = effects(vocab, {
    defer: true,
    clock: time,
    report: (e) => reports.push(e),
  })
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
    plugins: [fx],
  })
  let calls = 0
  // A host may build a runner for each attempt.
  let built = () =>
    runner(g, {
      tools: [{
        ...echo,
        run: (call, graph) => {
          if (++calls == 1) throw new Busy('Inference is busy', 2000)
          return echo.run(call, graph)
        },
      }],
      clock: time,
      report: (e) => reports.push(e),
    })
  let r = built()
  fx.handle({
    call_ready: (event, _tx, _write, attempt) =>
      built().due(event.entity.eid, { defer: attempt?.defer }),
  })
  let turn = async () => {
    await fx.work(g, AbortSignal.abort(), 1)
    await fx.idle()
  }
  await r.ensure()
  await g.apply([called('example_echo', { value: 'photo' })])
  await turn()
  let [queued, ...duplicates] = await g.read('.effect')
  assertEquals(duplicates, [])
  assertEquals((queued?.effect as Comp)?.waiting, 'Inference is busy')
  assertEquals((queued?.effect as Comp)?.attempts, 0)
  assertEquals(await g.read('.result'), [])
  await time.advance(2000)
  await turn()
  assertEquals((await g.read('.result ?content')).map(body), ['photo 2'])
  // The call took as long as all its attempts, the wait between them included.
  assertEquals(((await g.read('.result'))[0].result as Comp).ms, 2000)
  assertEquals(await g.read('.effect'), [])
  assertEquals([calls, reports], [2, []])
})

test('a runner given times keeps what a call waited for on its result', async () => {
  let time = clock()
  let { g } = world()
  let slow: Tool = {
    ...echo,
    run: async (call, graph) => {
      await time.advance(7)
      asker()?.locked?.(5)
      return echo.run(call, graph)
    },
  }
  let r = runner(g, { tools: [slow], clock: time, times: true })
  await r.ensure()
  // A host carries the asker across awaits.
  let local = new AsyncLocalStorage<Asker | undefined>()
  let restore = installAsker({
    get: () => local.getStore(),
    run: (who, work) => local.run(who, work),
  })
  try {
    let result = (await r.call(called('example_echo', { value: 'hi' })))
      .find((b) => b.result)!.result as Comp
    assertEquals([result.ms, result.locked, result.late], [7, 5, 0])
  } finally {
    restore()
  }
})

test('a call is the transcript: the ask, the answer, the result beside it', async () => {
  let { g, r } = world()
  await r.ensure()
  let answer = await r.call(called('example_echo', { value: 'hi' }))
  let result = answer.find((b) => b.result)!
  assertEquals(body(answer.find((b) => b.output)), 'hi 2')
  assertEquals(body(result), 'hi 2')
  assertEquals(typeof (result.result as Comp).ms, 'number')
  assertEquals(
    ((await g.read('.execution&*'))[0].execution as Comp).state,
    'done',
  )
  // The result is the rule's own entity, so answering again is the same one.
  let again = await r.run((await g.read('.call&*'))[0].entity.eid)
  assertEquals(again.find((b) => b.result)!.entity.eid, result.entity.eid)
})

test('a write a runner answers for nobody waiting is recorded as written', async () => {
  let note: Tool = {
    noun: 'example',
    verb: 'note',
    description: 'Make a person',
    inputSchema: { type: 'object', properties: {} },
    run: () => [{ entity: { eid: '$note' }, person: {} }],
  }
  let { g, r } = world([note])
  await r.ensure()
  let asked = called('example_note', {}, 'someone')
  await g.apply([{ entity: { eid: 'someone' }, process: { pid: 1 } }, asked])
  await r.run(asked.entity.eid)
  let [person] = await g.read('.person&*')
  let [said] = JSON.parse(body((await g.read('.result&*'))[0]))
  assertEquals(said.entity.eid, person.entity.eid)
  assertEquals(said.$alias, '$note')
  assertEquals(said.$actor, undefined)
  assertEquals((said.created as Comp).by, 'someone')
})

test('a direct tool reply carries what its caller is owed beside its data', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let data: Tool = {
    ...echo,
    run: () => [{ entity: { eid: 'datum' }, person: {} }],
  }
  let replies = 0
  let r = runner(g, {
    tools: [data],
    reply: () => (replies++,
      Promise.resolve([{
        entity: { eid: 'notice' },
        content: { body: 'new mail' },
      }])),
  })
  await r.ensure()
  let asked = called('example_echo', { value: 'hi' })
  let answer = answerOf(await r.call(asked), asked.entity.eid)
  assertEquals(answer.map((b) => b.entity.eid), ['datum', 'notice'])
  let said = worded(answer)
  assertEquals(said.includes('datum'), true)
  assertEquals(said.includes('new mail'), true)
  assertEquals((await g.get(['notice'])).length, 0)
  let [call] = await g.read('.call&*')
  await r.run(call.entity.eid)
  assertEquals(replies, 1)
})

test('words told to the caller are answered and never written', async () => {
  let secret: Tool = {
    ...echo,
    run: (call) => [told(call, 'https://key'), said(call, 'id 7')],
  }
  let { g, r } = world([secret])
  await r.ensure()
  let asked = called('example_echo', { value: 'hi' })
  let answer = answerOf(await r.call(asked), asked.entity.eid)
  assertEquals(worded(answer), 'https://key\nid 7')
  let kept = JSON.stringify(await g.read('*'))
  assertEquals([kept.includes('https://key'), kept.includes('id 7')], [
    false,
    true,
  ])
})

test('a cut call is answered without the reply it is still reading', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let data: Tool = {
    ...echo,
    run: () => [{ entity: { eid: 'datum' }, person: {} }],
  }
  let cut = new AbortController()
  let r = runner(g, {
    tools: [data],
    reply: () => (cut.abort(), new Promise<Bundle[]>(() => {})),
  })
  await r.ensure()
  let asked = called('example_echo', { value: 'hi' })
  let answer = answerOf(
    await r.admit(asked)!.call({ cut: cut.signal }),
    asked.entity.eid,
  )
  assertEquals(answer.map((b) => b.entity.eid), ['datum'])
})

test('a cut call still running is let go, and keeps its answer on the call', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let finish!: () => void
  let slow: Tool = {
    ...echo,
    run: async (call) => {
      await new Promise<void>((done) => finish = done)
      return [{
        entity: { eid: '$said' },
        content: { body: 'copied' },
        output: { source: call.entity.eid },
      }]
    },
  }
  let cut = new AbortController()
  let r = runner(g, { tools: [slow] })
  await r.ensure()
  let asked = called('example_echo', { value: 'hi' })
  let id = asked.entity.eid
  let answering = r.admit(asked)!.call({ cut: cut.signal })
  await until(() => finish)
  cut.abort()
  let landed = await answering
  assertEquals([pending(landed, id), faulted(landed, id)], [true, false])
  assertEquals(
    worded(answerOf(landed, id)).includes(`.result.call=${id}`),
    true,
  )
  finish()
  await until(async () => (await g.read(line`.result.call=${id}&*`)).length)
  let [result] = await g.read(line`.result.call=${id}&*`)
  assertEquals((result.content as Comp).body, 'copied')
})

test('a cut read lets go of what its tool is reading, and is no defect', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let cut = new AbortController()
  let reports: unknown[] = []
  let lent: (AbortSignal | undefined)[] = []
  let slow: Tool = {
    ...echo,
    readOnly: true,
    run: () => {
      let signal = asker()?.signal
      lent.push(signal)
      return new Promise((_, no) =>
        signal!.addEventListener('abort', () => no(signal!.reason))
      )
    },
  }
  let r = runner(g, {
    tools: [slow],
    report: (error) => void reports.push(error),
  })
  let asked = called('example_echo', { value: 'hi' })
  let reading = r.admit(asked)!.read({ cut: cut.signal })
  await until(() => lent.length)
  cut.abort()
  let landed = await reading
  assertEquals(lent, [cut.signal])
  assertEquals(
    worded(answerOf(landed, asked.entity.eid)).includes('the server stopped'),
    true,
  )
  assertEquals(reports, [])
})

test('a rehearsal keeps its answer in the call graph', async () => {
  let { g } = world()
  let host = {
    ...g,
    apply: () => {
      throw new Error('the answer crossed into the host')
    },
  }
  let tool: Tool = {
    ...echo,
    inputSchema: {
      type: 'object',
      properties: {
        value: { type: 'string' },
        count: { type: 'integer', default: 2 },
        check: { type: 'boolean' },
      },
    },
  }
  let r = runner(g, { tools: [tool], host, report: () => {} })
  await r.ensure()
  let asked = called('example_echo', { value: 'hi', check: true })
  let answer = await r.call(asked)
  assertEquals(faulted(answer, asked.entity.eid), false)
  assertEquals(body(answerOf(answer, asked.entity.eid)[0]), 'hi 2')
  assertEquals((await g.read('.output&*')).length, 0)
})

// Rehearsals, run before the cases are timed: a write, and a tool that
// answers only its own words about the call.
let rehearsals = await (async () => {
  let check = { check: { type: 'boolean' } }
  let enrol: Tool = {
    name: 'enrol',
    description: 'Write a person',
    inputSchema: { type: 'object', properties: check },
    run: () => [{ entity: { eid: '$ada' }, person: {} }],
  }
  let props = (echo.inputSchema as { properties: object }).properties
  let reporting = {
    ...echo,
    inputSchema: { type: 'object', properties: { ...props, ...check } },
  }
  let { g, r } = world([enrol, reporting])
  await r.ensure()
  let ask = async (to: string, args: Record<string, unknown>) => {
    let asked = called(to, { ...args, check: true })
    return answerOf(await r.call(asked), asked.entity.eid).map(body)
  }
  let wrote = await ask('enrol', {})
  return {
    wrote: wrote.at(-1)?.split('.')[0],
    kept: (await g.read('.person&*')).length,
    reported: await ask('example_echo', { value: 'v' }),
  }
})()

test('a rehearsed write says it wrote nothing; a tool that reports its own check is left to say so', () => {
  assertEquals(rehearsals, {
    wrote: 'Checked: nothing was written',
    kept: 0,
    reported: ['v 2'],
  })
})

test('a reply is told what the call wrote: the write, never a read or a rehearsal', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let make: Tool = {
    ...echo,
    inputSchema: { type: 'object', properties: { check: {} } },
    run: () => [{ entity: { eid: '$made' }, person: {} }],
  }
  let told: string[][] = []
  let r = runner(g, {
    tools: [make, {
      ...make,
      verb: 'list',
      readOnly: true,
      run: (_, host) => host.read('.person&*'),
    }],
    reply: (_call, _answer, wrote) => (
      told.push(wrote.map((b) => b.created ? 'created' : 'moved')),
        Promise.resolve([])
    ),
  })
  await r.ensure()
  await r.call(called('example_echo'))
  await r.call(called('example_list'))
  await r.call(called('example_echo', { check: true }))
  assertEquals(told, [['created'], [], []])
})

test('a refused tool still carries what its caller is owed', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let refused: Tool = {
    ...echo,
    run: () => {
      throw new CallError('refused', 'try again')
    },
  }
  let r = runner(g, {
    tools: [refused],
    reply: () =>
      Promise.resolve([{
        entity: { eid: 'notice' },
        content: { body: 'new mail' },
      }]),
  })
  await r.ensure()
  let asked = called('example_echo', { value: 'hi' })
  let landed = await r.call(asked)
  assertEquals(faulted(landed, asked.entity.eid), true)
  assertEquals(
    worded(answerOf(landed, asked.entity.eid)).includes('new mail'),
    true,
  )
})

let ensureWorld = world()
let sameRunner = runner(ensureWorld.g, { tools: [echo] })
let changedRunner = runner(ensureWorld.g, {
  tools: [{ ...echo, description: 'Echo a value back' }],
})
let firstEnsured = await ensureWorld.r.ensure()
let alreadyEnsured = await sameRunner.ensure()
test('a runner writes only the tool rows the graph lacks or holds otherwise', async () => {
  assertEquals(firstEnsured.length, 1)
  assertEquals(alreadyEnsured, [])
  let [row] = await changedRunner.ensure()
  assertEquals((row.tool as Comp).description, 'Echo a value back')
})

let selectedWorld = world()
let selectedRunner = runner(selectedWorld.g, {
  tools: [echo, { ...echo, verb: 'shout', description: 'Echo it loudly' }],
})
await selectedRunner.ensure(['example_shout'])
let selectedTools = (await selectedWorld.g.read('.tool&*')).map((b) =>
  b.tool as Comp
)
test('a runner told which tool a call points at writes that row alone', async () => {
  let { g } = selectedWorld
  let r = selectedRunner
  assertEquals(selectedTools.map((t) => t.name), ['example_shout'])
  assertEquals(
    await r.ensure(['example_shout']),
    await r.ensure(['example_shout']),
  )
  await r.ensure()
  assertEquals(
    (await g.read('.tool&*')).map((b) => (b.tool as Comp).name).sort(),
    [
      'example_echo',
      'example_shout',
    ],
  )
})

test('a claim is a claim: a second run of a call in flight is the same run', async () => {
  let { g, r } = world()
  await r.ensure()
  let answer = await r.call(called('example_echo', { value: 'one' }))
  let call = (await g.read('.call&*'))[0].entity.eid
  // The answer stands; a re-entry reads it back rather than running again.
  assertEquals(body((await r.run(call)).find((b) => b.result)), 'one 2')
  assertEquals((await g.read('.result&*')).length, 1)
  assertEquals(answer.filter((b) => b.result).length, 1)
})

test('a claim with no answer is unfinished, and the boot pass re-drives it', async () => {
  let { g, r } = world()
  await r.ensure()
  let [call] = await g.apply([{
    entity: { eid: 'c1' },
    call: { to: toolEid('example_echo'), args: { value: 'late' } },
    execution: {},
  }])
  await assertRejects(() => r.run(call.entity.eid), UnfinishedCall)
  assertEquals(
    body((await r.drive({ redrive: true })).find((b) => b.result)),
    'late 2',
  )
})

test('interrupting an unstarted call answers it once without running the tool', async () => {
  let runs = 0
  let { g, r } = world([{
    ...echo,
    run: (call, graph) => (runs++, echo.run(call, graph)),
  }])
  await r.ensure()
  await g.apply([{
    entity: { eid: 'unstarted' },
    call: { to: toolEid('example_echo'), args: { value: 'skip' } },
  }])
  let first = await r.interruptCall('unstarted', 'superseded before execution')
  let again = await r.interruptCall('unstarted', 'superseded before execution')
  assertEquals(runs, 0)
  assertEquals(first.filter((b) => b.result).length, 1)
  assertEquals(first.filter((b) => b.interrupted).length, 1)
  assertEquals((await g.read('.result&*')).length, 1)
  assertEquals(
    ((await g.read('.execution&*'))[0].execution as Comp).state,
    'interrupted',
  )
  assertEquals(
    again.find((b) => b.result)?.entity.eid,
    first.find((b) => b.result)?.entity.eid,
  )
  assertEquals(await r.drive(), [])
  assertEquals(runs, 0)
})

test('a call a live process holds is left alone, redrive and all', async () => {
  // What an imported transcript looks like: every call in it was made by the
  // process that recorded it, and it says so. This process's own claim, not
  // running in this runner, is running in another of its threads.
  let { g, r } = world([echo], 'host1')
  await r.ensure()
  await g.apply([{
    entity: { eid: 'theirs' },
    call: { to: toolEid('example_echo'), args: { value: 'elsewhere' } },
    execution: { by: 'host2' },
  }, {
    entity: { eid: 'mine' },
    call: { to: toolEid('example_echo'), args: { value: 'here' } },
    execution: { by: 'host1' },
  }])
  assertEquals(await r.run('theirs'), [])
  assertEquals(await r.run('mine'), [])
  assertEquals(await r.drive({ redrive: true }), [])
  assertEquals((await g.read('.result&*')).length, 0)
})

test('a call is held from the moment it is written, by whoever asked it', async () => {
  // Another thread of this process, and another process: runners over graphs
  // of their own on the same store, sharing nothing in memory, and each
  // finding the call the moment it commits. The tool reads, so its answer is
  // never written down: only the runner that asked has it.
  let vocab = words()
  let storage = ram(vocab, { computed: executionComputed })
  let fx = effects(vocab, { report: () => {} })
  let here = graph({ vocab, storage, plugins: [fx] })
  let there = graph({ vocab, storage })
  let ran = 0
  let peek: Tool = {
    ...echo,
    readOnly: true,
    run: (call, g) => (ran++, echo.run(call, g)),
  }
  for (let owner of ['host1', 'host2']) {
    let other = runner(there, { tools: [peek], owner })
    for (let rule of other.rules) {
      fx.on(rule.plan, (e) => other.due(e.entity.eid))
    }
  }
  await here.apply([{ entity: { eid: 'host1' }, person: {} }])
  let asking = runner(here, { tools: [peek], owner: 'host1' })
  await asking.ensure()
  let answer = await asking.call(called('example_echo', { value: 'mine' }))
  assertEquals(body(answer.find((b) => b.output)), 'mine 2')
  assertEquals(ran, 1)
})

test('a claim whose holder has exited is free, and runs once', async () => {
  // What a crash leaves now that a process is an entity: the holder is still
  // named, and it wears the ending it wrote on the way out.
  let { g, r } = world([echo], 'host1')
  await r.ensure()
  await g.apply([
    { entity: { eid: 'crashed' }, process: { pid: 1 }, exit: { code: 1 } },
    { entity: { eid: 'alive' }, process: { pid: 2 } },
    {
      entity: { eid: 'orphan' },
      call: { to: toolEid('example_echo'), args: { value: 'again' } },
      execution: { by: 'crashed' },
    },
    {
      entity: { eid: 'theirs' },
      call: { to: toolEid('example_echo'), args: { value: 'elsewhere' } },
      execution: { by: 'alive' },
    },
  ])
  // An ordinary drive — no boot pass, no redrive — takes the lapsed claim.
  let ran = await r.drive()
  assertEquals(ran.filter((b) => b.result).length, 1)
  assertEquals(body(ran.find((b) => b.result)), 'again 2')
  assertEquals((await g.read('.execution.by=host1&*'))[0].entity.eid, 'orphan')
  // Once: the answer stands, and the next drive finds it rather than re-running.
  assertEquals((await r.drive()).filter((b) => b.result).length, 0)
  assertEquals((await g.read('.result&*')).length, 1)
  // A live holder's call is still theirs.
  assertEquals(await r.run('theirs'), [])
  assertEquals((await g.read('.execution.by=alive&*'))[0].execution, {
    state: 'running',
    by: 'alive',
  })
})

test('a claim whose holder the host says is gone is free, though it wrote no exit', async () => {
  // A Durable Object reset under a call: its runner wrote nothing on the way.
  let { g } = world([echo], 'host1')
  let r = runner(g, {
    tools: [echo],
    owner: 'host1',
    gone: (holder) => holder == 'dead',
    report: () => {},
  })
  await r.ensure()
  await g.apply(['dead', 'host2'].map((by) => ({
    entity: { eid: `held by ${by}` },
    call: { to: toolEid('example_echo'), args: { value: by } },
    execution: { by },
  })))
  let ran = await r.drive()
  assertEquals(ran.filter((b) => b.result).map(body), ['dead 2'])
  assertEquals(await r.run('held by host2'), [])
})

test('an interrupted call is answered as interrupted, and no sweep runs it again', async () => {
  let hang = Promise.withResolvers<Bundle[]>()
  let stuck: Tool = { ...echo, verb: 'wait', run: () => hang.promise }
  let cut: Tool = {
    ...echo,
    verb: 'cut',
    run: () => {
      throw new Interrupted('the connection closed', 'transport')
    },
  }
  let { g, r } = world([echo, stuck, cut], 'host1')
  await r.ensure()
  let asked = r.call(called('example_wait', { value: 'forever' }))
  await r.call(called('example_echo', { value: 'done' }))
  let [ended] = (await r.interrupt('the process was stopped'))
    .filter((b) => b.interrupted)
  assertEquals((ended.interrupted as Comp).code, 'transport')
  assertEquals((await g.read('.execution.state=interrupted&*')).length, 1)
  // Its holder exiting now leaves nothing lapsed to take.
  await g.apply([{ entity: { eid: 'host1' }, process: { pid: 1 }, exit: {} }])
  assertEquals(await runner(g, { tools: [stuck], owner: 'host2' }).drive(), [])
  hang.resolve([])
  await assertRejects(() => asked)
  let answer = await r.call(called('example_cut', { value: 'cut' }))
  assertEquals(
    (answer.find((b) => b.interrupted)!.interrupted as Comp).code,
    'transport',
  )
})

test('a holder that died is interrupted for, from what the graph says it held', async () => {
  let { g, r } = world([echo], 'host1')
  await r.ensure()
  await g.apply([{
    entity: { eid: 'orphan' },
    call: { to: toolEid('example_echo'), args: { value: 'lost' } },
    execution: { by: 'dead' },
  }])
  let said = await r.interrupt('its process died', 'dead')
  assertEquals(said.filter((b) => b.interrupted).length, 1)
  assertEquals((await g.read('.execution&*'))[0].execution, {
    state: 'interrupted',
    by: 'dead',
  })
})

test('a defect is an exception entity, a result, and a failed execution', async () => {
  let { g, r } = world([{
    ...echo,
    run: () => {
      throw new Error('no')
    },
  }])
  await r.ensure()
  let answer = await r.call(called('example_echo', { value: 'x' }))
  let fault = answer.find((b) => b.exception)!
  assertEquals(
    (fault.output as Comp).source,
    (await g.read('.call&*'))[0].entity.eid,
  )
  assertEquals(body(fault), 'Error: no')
  assertEquals(answer.find((b) => b.result)!.result !== undefined, true)
  assertEquals(
    ((await g.read('.execution&*'))[0].execution as Comp).state,
    'failed',
  )
})

for (let readOnly of [false, true]) {
  test(`a completed answer survives storage contention (${readOnly})`, async () => {
    let time = clock()
    let { g } = world()
    let runs = 0, attempts = 0
    let reports: unknown[] = [], batches: Bundle[][] = []
    let busy = Object.assign(new Error('storage unavailable'), {
      retryable: true,
    })
    let tool: Tool = {
      ...echo,
      readOnly,
      // The tool takes 7 ms; the retries after it take seconds more.
      run: async (call, graph) => {
        runs++
        await time.advance(7)
        return echo.run(call, graph)
      },
    }
    let r = runner(g, {
      tools: [tool],
      clock: time,
      report: (e) => void reports.push(e),
    })
    await r.ensure()
    let apply = g.apply
    g.apply = (b, opts) => {
      if (b.some((one) => one.result)) {
        batches.push(b)
        if (++attempts <= 2) throw busy
      }
      return apply(b, opts)
    }
    let call = called('example_echo', { value: 'precious' })
    let pending = r.call(call)
    await until(() => reports.length)
    assertEquals(reports, [busy])
    await time.advance(1000)
    await time.advance(2000)
    let answer = await pending
    assertEquals([runs, attempts], [1, 3])
    assertEquals(batches.every((b) => b === batches[0]), true)
    assertEquals(body(answer.find((b) => b.output)), 'precious 2')
    assertEquals(answer.some((b) => b.exception || b.error), false)
    assertEquals((answer.find((b) => b.result)!.result as Comp).ms, 7)
    assertEquals(
      ((await g.get([call.entity.eid]))[0].execution as Comp).state,
      'done',
    )
  })
}

test('a defect is reported with its tool; a refusal is not', async () => {
  let said: [unknown, string | undefined][] = []
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let throwing = (verb: string, e: Error): Tool => ({
    ...echo,
    verb,
    run: () => {
      throw e
    },
  })
  let broke = new TypeError('x is undefined')
  let r = runner(g, {
    tools: [
      throwing('broke', broke),
      throwing('refuse', new CallError('member', 'not a member')),
      throwing('named', new Refused("no component 'bok'")),
    ],
    report: (err, _call, tool) => said.push([err, tool]),
  })
  await r.ensure()
  let refused = await r.call(called('example_refuse', { value: 'x' }))
  assertEquals(refused.find((b) => b.refusal)?.refusal, { code: 'member' })
  assertEquals(refused.some((b) => b.error), false)
  // A graph refusal is the caller's too, recorded under its own name.
  let named = await r.call(called('example_named', { value: 'x' }))
  assertEquals(named.find((b) => b.refusal)?.refusal, { code: 'Refused' })
  assertEquals(said, [])
  await r.call(called('example_broke', { value: 'x' }))
  assertEquals(said, [[broke, 'example_broke']])
  let [fault] = await g.read('.exception&*')
  assertEquals(fault.exception, {
    type: broke.name,
    value: broke.message,
  })
})

test('a call cut off before its arguments were finished is refused as cut, never run', async () => {
  let ran = 0
  let { r } = world([{
    ...echo,
    run: (call, g) => (ran++, echo.run(call, g)),
  }])
  await r.ensure()
  for (let args of [{}, { value: 'whole' }]) {
    let answer = await r.call({ ...called('example_echo', args), cut: {} })
    let refused = answer.find((b) => b.refusal)
    assertEquals([refused?.refusal, body(refused)], [{ code: 'cut' }, CUT])
  }
  assertEquals(ran, 0)
})

test('a batch the graph refuses is the call failing, not a call left claimed', async () => {
  let { g, r } = world([{
    ...echo,
    run: () => [{ entity: { eid: '$nope' }, person: { nosuch: 1 } }],
  }])
  await r.ensure()
  let answer = await r.call(called('example_echo', { value: 'x' }))
  assertEquals(answer.some((b) => b.exception || b.refusal), true)
  assertEquals(
    ((await g.read('.execution&*'))[0].execution as Comp).state,
    'failed',
  )
  assertEquals((await g.read('.result&*')).length, 1)
})

test('a tool that ANSWERS a fault has not failed', async () => {
  let { g, r } = world([{
    ...echo,
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    // A listing of what broke: entities wearing the very words a failure
    // wears. The runner's own `execution` is what says whether the call
    // failed, so a host reads that and not the shape of the answer.
    run: (_, g) => g.read('.finding&*'),
  }])
  await r.ensure()
  await g.apply([{ entity: { eid: 'b1' }, finding: { level: 'fail' } }])
  let asked = called('example_echo')
  let landed = await r.call(asked)
  assertEquals(landed.some((b) => b.finding), true)
  assertEquals(faulted(landed, asked.entity.eid), false)
})

test('returned refusal rows are data, not a failed call', async () => {
  let { g, r } = world([{
    ...echo,
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: (_, g) => g.read('.refusal&*'),
  }])
  await r.ensure()
  await g.apply([{ entity: { eid: 'no1' }, refusal: { code: 'member' } }])
  let before = (await g.read('.refusal&*'))[0]
  let asked = called('example_echo')
  let landed = await r.call(asked)
  assertEquals(answerOf(landed, asked.entity.eid), [before])
  assertEquals(faulted(landed, asked.entity.eid), false)
  assertEquals((await g.read('.refusal&*'))[0], before)
})

test("a tool that reads calls answers them, and only its own record is the runner's", async () => {
  let { r } = world([{
    ...echo,
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    // A transcript's calls and their results, the failed one among them.
    run: (_, g) => g.read('.call&*'),
  }, {
    ...echo,
    name: 'example_broke',
    run: () => {
      throw new Error('broke')
    },
  }])
  await r.ensure()
  let broke = called('example_broke')
  await r.call(broke)
  let asked = called('example_echo')
  let landed = await r.call(asked)
  let answer = answerOf(landed, asked.entity.eid)
  assertEquals(answer.map((b) => b.entity.eid), [broke.entity.eid])
  assertEquals((answer[0].execution as Comp).state, 'failed')
  assertEquals(faulted(landed, asked.entity.eid), false)
})

test('a reading tool answers entities and writes none of them', async () => {
  let { g, r } = world([{
    ...echo,
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: (_, g) => g.read('.person&*'),
  }])
  await r.ensure()
  await g.apply([{ entity: { eid: 'p1' }, person: {} }])
  let before = (await g.read('.person&*'))[0]
  let answer = await r.call(called('example_echo'))
  assertEquals(answer.find((b) => b.person)!.entity.eid, 'p1')
  // The row it found is the row it was: a read does not touch what it read.
  assertEquals((await g.read('.person&*'))[0], before)
})

test('an answer too long to send whole is refused, not crashed on', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let many: Tool = {
    ...echo,
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: () =>
      Array.from({ length: 20 }, (_, i) => ({
        entity: { eid: `e${i}` },
        content: { body: 'x'.repeat(40) },
      })),
  }
  let r = runner(g, { tools: [many], most: 300, report: () => {} })
  await r.ensure()
  let answer = await r.call(called('example_echo'))
  let error = answer.find((b) => b.refusal)!
  assertEquals((error.refusal as Comp).code, 'too_large')
  assertEquals(body(error).includes('\n'), false)
  assertEquals(answer.some((b) => b.entity.eid == 'e0'), false)
  assertEquals(
    ((await g.read('.execution&*'))[0].execution as Comp).state,
    'failed',
  )
})

test('an answer is worded whole within its budget, and counted past it', () => {
  let answer: Bundle[] = [
    { entity: { eid: 'a' }, doc: { title: 'one two' } },
    { entity: { eid: 'b' } },
  ]
  assertEquals(worded(answer), JSON.stringify(answer, null, 2))
  assertEquals(worded([]), '[]')
  let cut = worded(answer, 20)
  assertEquals(
    cut.startsWith(JSON.stringify(answer, null, 2).slice(0, 22)),
    true,
  )
  assertEquals(
    cut.endsWith('2 of 2 not said: an answer is worded in 20 characters'),
    true,
  )
})

test('prose is said as plain text beside its bundle, and the JSON still parses', () => {
  let body = 'Jeff said:\n\n> fix "it"'
  let task = { entity: { eid: 't1' }, doc: { title: 'Short', body } }
  let bare = { entity: { eid: 't2' }, doc: { title: 'x'.repeat(201) } }
  let ctrl = { entity: { eid: 't3' }, doc: { body: 'a\x1b[2Jb\nc' } }
  let said = worded([task, ctrl, bare])
  let [json, rest] = said.split('\n]\n')
  assertEquals(JSON.parse(json + '\n]'), [
    { ...task, doc: { title: 'Short', body: '<doc.body t1>' } },
  ])
  assertEquals(rest.startsWith(`<doc.body t1>\n${body}\n</doc.body>\n[`), true)
  // A control character keeps its string escaped; a long line is prose.
  assertEquals(said.includes(JSON.stringify(ctrl.doc.body)), true)
  assertEquals(said.endsWith(`</doc.title>`), true)
  let [data, blocks] = texts([task, ctrl])
  assertEquals(JSON.parse(data).length, 2)
  assertEquals(blocks, `<doc.body t1>\n${body}\n</doc.body>`)
})

test('words between data leave the data parseable, and a row of words alone is data', () => {
  let note = (body: string) => ({
    entity: { eid: '$said' },
    content: { body },
    output: { source: 'c1' },
  })
  // A row a write patched holds only words, and its eid is the point.
  let row = { entity: { eid: 't1' }, content: { body: 'understood' } }
  let data = { entity: { eid: 't2' }, doc: { title: 'Mossvale' } }
  assertEquals(
    worded([data, row, note('Checked: nothing was written.')]),
    JSON.stringify([data, row], null, 2) + '\nChecked: nothing was written.',
  )
})

test('a search answer says its marked hit as text', () => {
  let found: Bundle[] = [{
    entity: { eid: 'book-1' },
    hit: {
      kind: 'book',
      title: 'The Hobbit',
      snippet: 'A \x01burglar\x02\nleaves home',
      source: 'text',
    },
  }]
  assertEquals(
    worded(found),
    'book-1 The Hobbit · book — A *burglar* leaves home',
  )
})

test('a hit line names its entity by the id the hit is called by', () => {
  let found: Bundle[] = [{
    entity: { eid: '7e75052a-a208-43a6-adc1-62083a212147', num: 45602 },
    hit: { id: 'P-45602', kind: 'project', title: 'Mossvale', snippet: '' },
  }]
  assertEquals(worded(found), 'P-45602 Mossvale · project')
})

test('a refused argument is a refusal code, not an exception', async () => {
  let { r } = world()
  await r.ensure()
  let answer = await r.call(called('example_echo'))
  assertEquals(
    (answer.find((b) => b.refusal)!.refusal as Comp).code,
    'arguments',
  )
})

// Run once before the case is timed: the case checks what landed.
let riding = await (async () => {
  let { g } = world()
  let r = runner(g, { tools: [echo], report: () => {}, onResult: true })
  await r.ensure()
  let call = called('example_echo')
  let answer = await r.call(call)
  return {
    refusal: (await g.read(line`.result.call=${call.entity.eid}&*`))[0]
      ?.refusal,
    beside: await g.read(line`.output.source=${call.entity.eid}&*`),
    failed: faulted(answer, call.entity.eid),
  }
})()

test('a refusal rides on its result where the runner is asked to', () => {
  assertEquals(riding, {
    refusal: { code: 'arguments' },
    beside: [],
    failed: true,
  })
})

// A tool whose argument names a person, and whose answer says which eid it
// was handed. `readOnly` makes it a read of the same shape.
let mark = (readOnly = false): Tool => ({
  noun: 'person',
  verb: 'mark',
  description: 'Mark a person',
  readOnly,
  inputSchema: {
    type: 'object',
    properties: { who: { type: 'string', ref: 'person' } },
  },
  run: (call) => [{
    entity: { eid: '$said' },
    content: { body: String(argsOf(call).who) },
    output: { source: call.entity.eid },
  }],
})

// A graph where `Ada` is a name for p1 — and only when a person is meant.
let named = (tools: Tool[]) => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
    plugins: [{
      name: 'names',
      address: (_, ids, kind) =>
        new Map(
          ids.filter((id) => id == 'Ada' && kind == 'person').map(
            (id) => [id, 'p1'],
          ),
        ),
    }],
  })
  return { g, r: runner(g, { tools, report: () => {} }) }
}

test('a reference arrives as the eid it names, of the kind it declares', async () => {
  let { g, r } = named([mark()])
  await r.ensure()
  await g.apply([{ entity: { eid: 'p1' }, person: {} }])
  let answer = await r.call(called('person_mark', { who: 'Ada' }))
  assertEquals(body(answer.find((b) => b.output)), 'p1')
})

test('a write naming nothing of its kind is refused, and mints nothing', async () => {
  let { g, r } = named([mark()])
  await r.ensure()
  await g.apply([
    { entity: { eid: 'p1' }, person: {} },
    { entity: { eid: 'c1' }, content: { body: 'not a person' } },
    { entity: { eid: 'c2' }, pet: { owner: 'p1' } },
  ])
  for (let who of ['ghost', 'c1', 'c2']) {
    let answer = await r.call(called('person_mark', { who }))
    assertEquals(
      (answer.find((b) => b.refusal)!.refusal as Comp).code,
      'arguments',
    )
    assertStringIncludes(
      body(answer.find((b) => b.refusal)),
      `who takes a person's id or name: ${who} names no person: ${
        who == 'c1'
          ? 'it names an entity of content, not a person;'
          : who == 'c2'
          ? 'it names an entity of pet, not a person; its pet.owner is p1, ' +
            'the person to pass;'
          : 'a person is named by'
      }`,
    )
  }
  assertEquals(await g.get(['ghost']), [])
})

test('a read may ask about a missing durable id', async () => {
  let { r } = named([mark(true)])
  await r.ensure()
  let who = mint()
  let answer = await r.call(called('person_mark', { who }))
  assertEquals(body(answer.find((b) => b.output)), who)
})

test("a tool writes in the CALLER's name, never the runner's", async () => {
  let { g, r } = world()
  await r.ensure()
  await g.apply([{ entity: { eid: 'p1' }, person: {} }])
  await r.call(called('example_echo', { value: 'mine' }, 'p1'))
  let [said] = await g.read('.output&*')
  assertEquals((said.created as Comp).by, 'p1')
})

test('two runners over one graph are one claimant and one answer', async () => {
  let { g, r, fx } = watched()
  await r.ensure()
  // A door's runner beside a daemon's. The effect runs the call the moment it
  // is written; the runner that wrote it still reads back what was landed,
  // and the tool ran once between them.
  let other = runner(g, { tools: [echo] })
  for (let rule of other.rules) {
    fx.on(rule.plan, (e) => other.due(e.entity.eid))
  }
  let answer = await other.call(called('example_echo', { value: 'both' }))
  assertEquals(body(answer.find((b) => b.output)), 'both 2')
  assertEquals((await g.read('.result&*')).length, 1)
})

test('a call somebody else wrote is run because an effect matched it', async () => {
  let { g, r } = watched()
  await r.ensure()
  // Nobody awaits this: it is a plain write, by a plain writer.
  await g.apply([{
    entity: { eid: 'c9' },
    call: { to: toolEid('example_echo'), args: { value: 'elsewhere' } },
  }])
  assertEquals(body((await g.read('.result&*'))[0]), 'elsewhere 2')
  assertEquals(
    ((await g.read('.execution&*'))[0].execution as Comp).state,
    'done',
  )
})

test('a call its caller runs owes the pool nothing; one nobody runs does', async () => {
  let vocab = words()
  let fx = effects(vocab, { report: () => {} })
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
    plugins: [fx],
  })
  let r = runner(g, { tools: [echo], report: () => {} })
  let owed: string[] = []
  for (let rule of r.rules) {
    fx.on(rule.plan, (e) => void owed.push(e.entity.eid))
  }
  await r.ensure()
  await r.call(called('example_echo', { value: 'mine' }))
  await g.apply([{
    entity: { eid: 'c9' },
    call: { to: toolEid('example_echo'), args: { value: 'theirs' } },
  }])
  assertEquals(owed, ['c9'])
})

test('a call for a tool this runner has no word for is left alone', async () => {
  let { g, r } = watched()
  await r.ensure()
  await g.apply([{
    entity: { eid: 'c2' },
    call: { to: toolEid('somebody_else'), args: {} },
  }])
  assertEquals((await r.drive()).length, 0)
  assertEquals((await g.read('.result&*')).length, 0)
  assertEquals((await g.read('.execution&*')).length, 0)
})

test('a call this runner does not take is left alone', async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let r = runner(g, {
    tools: [echo],
    takes: (call) => call.entity.eid != 'theirs',
    report: () => {},
  })
  await r.ensure()
  let asked = (eid: string) => ({
    entity: { eid },
    call: { to: toolEid('example_echo'), args: { value: eid } },
  })
  await g.apply([asked('theirs'), asked('mine')])
  await r.drive()
  assertEquals(
    (await g.read('.execution&*')).map((b) => b.entity.eid),
    ['mine'],
  )
})

// A native transcript's call, which its session runs with the tools it
// offered: the results the ready rule, then recovery once a holder that died
// left it claimed, then the end of that holder, gave it. Run before the cases are timed.
let dispatched = await (async () => {
  let { g, r } = watched([echo], {
    tool_async: { component: true, properties: {} },
  })
  await r.ensure()
  await g.apply([
    { entity: { eid: 'dead' }, exit: { code: 0 } },
    {
      entity: { eid: 'theirs' },
      call: { to: toolEid('example_echo'), args: { value: 'x' } },
      tool_async: {},
    },
  ])
  let ready = (await g.read('.result&*')).length
  await g.apply([{ entity: { eid: 'theirs' }, execution: { by: 'dead' } }])
  await r.drive({ redrive: true })
  let driven = (await g.read('.result&*')).length
  await r.interrupt('its process died', 'dead')
  return [ready, driven, (await g.read('.result&*')).length]
})()

test('a call its writer runs by an effect of its own is left to that effect', () => {
  assertEquals(dispatched, [0, 0, 0])
})

let wakes = {
  wake: {
    component: true,
    properties: {
      at: { type: 'string', format: 'date-time' },
      every: { type: 'string' },
      brief: { type: 'string' },
    },
  },
  fired: {
    component: true,
    properties: { at: { type: 'string', format: 'date-time' } },
  },
}

let scheduled = async (
  o: { takes?: (call: Bundle) => boolean } = {},
) => {
  let vocab = words({ ...wakes, ...effectDoc.$defs })
  let errors: unknown[] = []
  let fx = effects(vocab, {
    defer: true,
    singleOwner: true,
    report: (e) => void errors.push(e),
  })
  let g = graph({ vocab, storage: ram(vocab), plugins: [fx] })
  let r = runner(g, { tools: [echo], ...o })
  fx.handle(Object.fromEntries(r.rules.map(({ rule }) => [
    rule.name,
    (e: { entity: { eid: string } }) => r.due(e.entity.eid),
  ])))
  await r.ensure()
  let eid = 'scheduled', at = '2030-01-01T00:00:00.000Z'
  await g.apply([{
    entity: { eid },
    call: { to: toolEid('example_echo'), args: { value: 'scheduled' } },
    wake: { at, every: '1d' },
  }])
  await g.apply([{ entity: { eid }, fired: { at } }])
  return { g, r, fx, errors, eid }
}

let editedSchedule = await scheduled()
let cancelledSchedule = await scheduled()

test('editing a fired schedule does not queue another run', async () => {
  let { g, eid } = editedSchedule
  let owed = await g.read('.effect.handler=call_woken')
  assertEquals(owed.length, 1)
  await g.apply([{
    entity: { eid },
    wake: { at: '2030-01-03T00:00:00.000Z' },
  }])
  assertEquals(await g.read('.effect.handler=call_woken'), owed)
})

test('a cancelled schedule settles its queued run without reporting a failure', async () => {
  let { g, r, fx, errors, eid } = cancelledSchedule
  assertEquals((await g.read('.effect.handler=call_woken')).length, 1)
  await g.apply([{ entity: { eid }, call: null, wake: null }])
  await fx.work(g, undefined, 1)
  await fx.idle()
  assertEquals(errors, [])
  assertEquals(await g.read('.effect.handler=call_woken'), [])
  assertEquals(await g.read('.result'), [])
  await assertRejects(() => r.run(eid), CallError, `Not a call: ${eid}`)
})

test('a schedule a runner does not take is left alone when it fires', async () => {
  let { g, r, eid } = await scheduled({ takes: (call) => !call.wake })
  assertEquals(await r.due(eid), [])
  assertEquals(await g.read('.call&!wake'), [])
  assertEquals(await g.read('.result'), [])
})

test('a call waiting on a wake that has not fired is not this tick', async () => {
  let { g, r } = watched([echo], wakes)
  await r.ensure()
  // Written, and sleeping: the ready rule says `!wake` and this one wears it.
  await g.apply([{
    entity: { eid: 'later' },
    call: { to: toolEid('example_echo'), args: { value: 'soon' } },
    wake: { at: '2030-01-01T00:00:00.000Z' },
  }])
  assertEquals((await g.read('.result&*')).length, 0)
  // Fired — and the second registration, which is the whole of the scheduled
  // case, selects it.
  await g.apply([{
    entity: { eid: 'later' },
    fired: { at: '2030-01-01T00:00:00.000Z' },
  }])
  assertEquals(body((await g.read('.result&*'))[0]), 'soon 2')
})

test('a recurring call is a standing ask: one invocation per firing', async () => {
  let { g, r } = watched([echo], wakes)
  await r.ensure()
  // The schedule: a call that wears a recurrence. It is never answered
  // itself — each firing writes its own call, so the row keeps asking.
  await g.apply([{
    entity: { eid: 'daily' },
    call: { to: toolEid('example_echo'), args: { value: 'tick' } },
    wake: { at: '2030-01-01T00:00:00.000Z', every: '1d' },
  }])
  assertEquals((await g.read('.result&*')).length, 0)
  for (let at of ['2030-01-01T00:00:00.000Z', '2030-01-02T00:00:00.000Z']) {
    await g.apply([{ entity: { eid: 'daily' }, fired: { at } }])
  }
  // Two firings, two calls of their own, two results — and the schedule has
  // neither a result nor a claim on it.
  let made = await g.read('.call.source=daily&*')
  assertEquals(made.length, 2)
  assertEquals((await g.read('.result&*')).length, 2)
  assertEquals((await g.read('.result.call=daily&*')).length, 0)
  assertEquals((await g.read('.execution.state=done&*')).length, 2)
  // The same firing twice is the same call: an instant names one invocation.
  await g.apply([{
    entity: { eid: 'daily' },
    fired: { at: '2030-01-02T00:00:00.000Z' },
  }])
  assertEquals((await g.read('.call.source=daily&*')).length, 2)
})

let staleTool = await (async () => {
  let vocab = words()
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: executionComputed }),
  })
  let body = 'Another writer’s\nprecious draft'
  let r = runner(g, {
    tools: [{
      ...echo,
      run: () => {
        throw new Stale('doc1', 'doc', 'body', body)
      },
    }],
  })
  await r.ensure()
  return { r, body }
})()

test('a stale tool refusal returns the committed text and its read token', async () => {
  let { r, body } = staleTool
  let call = called('example_echo', { value: 'hi' })
  let landed = await r.call(call)
  let text = worded(answerOf(landed, call.entity.eid))
  assertEquals(faulted(landed, call.entity.eid), true)
  assertEquals(text.includes(`current: ${JSON.stringify(body)}`), true)
  assertEquals(text.includes(`current token: ${token(body)}`), true)
})

let nested: Tool = {
  noun: 'person',
  verb: 'nested',
  description: 'Record nested person references',
  inputSchema: {
    type: 'object',
    properties: {
      group: {
        type: 'object',
        properties: {
          members: { type: 'array', items: { type: 'string', ref: 'person' } },
        },
      },
      groups: {
        type: 'array',
        items: {
          type: 'object',
          properties: { owner: { type: 'string', ref: 'person' } },
        },
      },
    },
  },
  run: (
    call,
  ) => [{
    entity: { eid: 'nested-write' },
    content: { body: JSON.stringify(argsOf(call)) },
  }],
}
let deep = named([nested]), absent = named([nested])
await deep.r.ensure()
await absent.r.ensure()
await deep.g.apply([{ entity: { eid: 'p1' }, person: {} }])
await absent.g.apply([{ entity: { eid: 'p1' }, person: {} }])

test('nested object and array references reach the writer as existing entity ids', async () => {
  await deep.r.call(
    called('person_nested', {
      group: { members: ['Ada'] },
      groups: [{ owner: 'Ada' }],
    }),
  )
  let [row] = await deep.g.get(['nested-write'])
  assertEquals(JSON.parse(body(row)), {
    group: { members: ['p1'] },
    groups: [{ owner: 'p1' }],
  })
})
test('an unresolved nested reference refuses before the tool writes', async () => {
  let answer = await absent.r.call(
    called('person_nested', { groups: [{ owner: 'ghost' }] }),
  )
  assertEquals(
    (answer.find((b) => b.refusal)?.refusal as Comp).code,
    'arguments',
  )
  assertEquals(await absent.g.get(['nested-write']), [])
})

// A tool's work answers the tool and the session that called it, so a read it
// starts on another thread names them when it fails.
test('a tool runs as asked by its name and its caller session', async () => {
  let asked: unknown[] = []
  let { g, r } = world([{
    ...echo,
    run: (c, g) => (asked.push(asker()), echo.run(c, g)),
  }])
  await r.ensure()
  let session = mint()
  await g.apply([{ entity: { eid: session }, person: {} }])
  let call = called('example_echo', { value: 'hi' })
  await r.call({ ...call, $actor: { via: session } })
  assertEquals(asked, [{ door: 'example_echo', session }])
})
