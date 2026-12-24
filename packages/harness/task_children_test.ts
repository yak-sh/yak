import { type Line } from '@yaks/query'
import { derivedEid } from '@yaks/graph/identity'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Comp, Refused } from '@yaks/graph'
import { deliverChild, sessionTools, textOf, transcript } from '@yaks/session'
import { test, until } from '@yaks/testing'
import { harnessTools } from './tools.ts'
import { local } from './local.ts'
import { harness, working } from './testing.ts'

let dependency = '00000000-0000-4000-8000-000000000001'
let laterEditor = '00000000-0000-4000-8000-000000000002'
let other = '00000000-0000-4000-8000-000000000003'
let nextAuthor = '00000000-0000-4000-8000-000000000004'

let setup = async () => {
  let h = await harness()
  await h.g.apply([
    { entity: { eid: 'p' }, session: {} },
    {
      entity: { eid: 'input' },
      entry: { session: 'p', seq: 1 },
      content: { body: 'Start' },
    },
    {
      entity: { eid: 'ask' },
      entry: { session: 'p', seq: 2 },
      ask: { through: 'input' },
    },
    ...['other-call', 'call0', 'call1'].map((eid, n) => ({
      entity: { eid },
      entry: { session: 'p', seq: n + 4 },
      call: {},
    })),
    {
      entity: { eid: 'call' },
      entry: { session: 'p', seq: 3 },
      call: { source: 'ask' },
    },
    {
      entity: { eid: 'work' },
      task: {},
      doc: { title: 'Title', body: 'Body' },
    },
  ])
  let ctx = {
    session: 'p',
    call: { entity: { eid: 'call' } },
    entries: () => Promise.resolve([]),
  }
  let tools = sessionTools(h.g)
  return {
    h,
    ctx,
    spawn: tools.find((t) => t.name == 'spawn')!,
    wait: tools.find((t) => t.name == 'wait')!,
  }
}

// What a helper was asked: its first line that is no standing instruction.
let asked = async (g: Parameters<typeof transcript>[0], child: unknown) =>
  textOf((await transcript(g, String(child))).find((b) => !b.prompt)!)

test('task spawn snapshots doc and commits claim before first entry effect; replay and lease collision', async () => {
  let { h, ctx, spawn } = await setup()
  let observations: string[] = []
  h.fx.created('entry', async (e) => {
    if (e.comp?.session != derivedEid('child:call')) return
    let [task] = await h.g.read('.task&*')
    observations.push(String((task.claim as Comp).session))
  })
  let [work] = await h.g.read('.task&*')
  assertEquals(work.entity.num, undefined)
  let child = await spawn.run({ task: work.entity.eid }, ctx)
  assertEquals((await h.g.read('.spawned&*'))[0].entity.num, undefined)
  assertEquals(child, derivedEid('child:call'))
  // Its instructions and its request, each written with the claim.
  assertEquals(observations, [child, child])
  assertEquals(
    (await h.g.read('.task.status=wip&*')).map((b) => b.entity.eid),
    [
      'work',
    ],
  )
  assert(
    (await asked(h.g, child)).endsWith(
      'Title\n\nBody',
    ),
  )
  await h.g.apply([{ entity: { eid: 'work' }, doc: { title: 'Edited' } }])
  assertEquals(await spawn.run({ task: 'work' }, ctx), child)
  assert(
    (await asked(h.g, child)).endsWith(
      'Title\n\nBody',
    ),
  )
  await assertRejects(() =>
    Promise.resolve(spawn.run({ task: 'work', model: 'orphan' }, {
      ...ctx,
      call: { entity: { eid: 'other-call' } },
    }))
  )
  assertEquals((await h.g.read('.spawned&*')).length, 1)
  assertEquals((await h.g.read('.model.name=orphan&*')).length, 0)
  for (
    let args of [{ task: 'missing' }, { task: 'p' }, { task: '' }, {
      prompt: '',
    }, {}]
  ) {
    await assertRejects(() =>
      Promise.resolve(
        spawn.run(args, { ...ctx, call: { entity: { eid: 'bad' } } }),
      )
    )
  }
  h.close()
})

test('a spawn takes a task over from a helper that came to rest on it', async () => {
  let { h, ctx, spawn } = await setup()
  await h.g.apply([
    { entity: { eid: 'held' }, session: {}, native: {} },
    { entity: { eid: 'work' }, claim: { session: 'held' } },
    {
      entity: { eid: 'held-in' },
      entry: { session: 'held', seq: 1 },
      content: { body: 'work it' },
      using: {},
    },
    {
      entity: { eid: 'held-ask' },
      entry: { session: 'held', seq: 2 },
      ask: { through: 'held-in' },
    },
    {
      entity: { eid: 'held-out' },
      entry: { session: 'held', seq: 3 },
      content: { body: 'done for now' },
      output: { source: 'held-ask' },
    },
  ], { trusted: true })
  let child = await spawn.run({ task: 'work' }, ctx)
  let [task] = await h.g.read('.task&*')
  assertEquals((task.claim as Comp).session, child)
  h.close()
})

test('a spawn with a task and a prompt claims the task and carries both', async () => {
  let { h, ctx, spawn } = await setup()
  let child = await spawn.run({ task: 'work', prompt: 'Look here' }, ctx)
  let [task] = await h.g.read('.task&*')
  assertEquals((task.claim as Comp).session, child)
  assert(
    (await asked(h.g, child)).endsWith(
      'Title\n\nBody\n\nLook here',
    ),
  )
  await assertRejects(
    () =>
      Promise.resolve(spawn.run({ task: 'work', prompt: 'Me too' }, {
        ...ctx,
        call: { entity: { eid: 'other-call' } },
      })),
    Error,
    'already claimed',
  )
  assertEquals((await h.g.read('.spawned&*')).length, 1)
  h.close()
})

test('independent tasks spawn concurrently with ordinary child caps', async () => {
  let { h, ctx } = await setup()
  await h.g.apply([{
    entity: { eid: 'second' },
    task: {},
    doc: { title: 'Two' },
  }])
  let spawn = sessionTools(h.g, { maxChildren: 2 }).find((t) =>
    t.name == 'spawn'
  )!
  let out = await Promise.all(
    ['work', 'second'].map((task, n) =>
      spawn.run({ task }, { ...ctx, call: { entity: { eid: `call${n}` } } })
    ),
  )
  assertEquals(new Set(out).size, 2)
  assertEquals((await h.g.read('.task .claim.session&*')).length, 2)
  await assertRejects(() => Promise.resolve(spawn.run({ task: 'work' }, ctx)))
  h.close()
})

test('task wait uses done including contains/requires and cancellation; merged wait validates alternatives', async () => {
  let { h, ctx, spawn } = await setup()
  await spawn.run({ task: 'work' }, ctx)
  let wait = harnessTools(h.g).find((t) => t.name == 'wait')!
  let read = async (timeout = 0) =>
    JSON.parse(String(await wait.run({ tasks: ['work'], timeout }, ctx)))
  assertEquals(await read(), [
    { task: 'work', status: 'wip', done: false, timedOut: true },
  ])
  await h.g.apply([
    { entity: { eid: 'work' }, completed: {} },
    { entity: { eid: 'dep' }, task: {} },
    { entity: { eid: 'part' }, task: {}, cancelled: {} },
    {
      entity: { eid: 'requires-edge' },
      edge: { from: 'work', to: 'dep' },
      requires: {},
    },
    {
      entity: { eid: 'contains-edge' },
      edge: { from: 'work', to: 'part' },
      contains: {},
    },
  ])
  assertEquals(await read(), [
    { task: 'work', status: 'done', done: false, timedOut: true },
  ])
  let waiting = read(1000)
  await h.g.apply([{ entity: { eid: 'dep' }, cancelled: {} }])
  assertEquals(await waiting, [{ task: 'work', status: 'done', done: true }])
  for (
    let args of [
      { tasks: [] },
      { tasks: ['missing'] },
      { tasks: ['work'], timeout: -1 },
      { tasks: ['work'], children: [derivedEid('child:call')] },
      { tasks: ['work'], process: 'x' },
      { children: [derivedEid('child:call')], process: 'x' },
      { tasks: ['work'], children: [derivedEid('child:call')], process: 'x' },
      {},
    ]
  ) {
    await assertRejects(async () => {
      await wait.run(args, ctx)
    })
  }
  h.close()
})

test('task completion receipt is idempotent, keeps final message, and incomplete children still report', async () => {
  let { h, ctx, spawn } = await setup()
  let child = String(await spawn.run({ task: 'work' }, ctx))
  await h.g.apply([
    { entity: { eid: 'work' }, completed: {} },
    {
      entity: { eid: 'final' },
      entry: { session: child },
      content: { body: 'Final answer' },
      output: { source: 'call' },
    },
  ])
  await deliverChild(h.g, child)
  await deliverChild(h.g, child)
  let entries = await transcript(h.g, 'p')
  let receipt = entries.at(-1)!
  assertEquals(
    receipt.entity.eid,
    derivedEid(`delivery:${child}:task:work:done`),
  )
  assertEquals((receipt.result as Comp).call, 'call')
  assertEquals(textOf(receipt), 'task work done\nFinal answer')
  await h.g.apply([{ entity: { eid: 'work' }, completed: null }])
  await deliverChild(h.g, child)
  assertEquals(
    textOf((await transcript(h.g, 'p')).at(-1)!),
    `child ${child} settled\nFinal answer`,
  )
  h.close()
})

for (let finish of ['complete', 'unlink']) {
  test(`task effect returns a quiet child when dependency ${finish}s`, async () => {
    let { h, ctx, spawn } = await setup()
    let child = String(await spawn.run({ task: 'work' }, ctx))
    await h.g.apply([
      { entity: { eid: 'work' }, completed: {} },
      { entity: { eid: 'dep' }, task: {} },
      {
        entity: { eid: dependency },
        edge: { from: 'work', to: 'dep' },
        contains: {},
      },
      {
        entity: { eid: 'final' },
        entry: { session: child },
        content: { body: 'Finished my part' },
        output: { source: 'call' },
      },
    ])
    await deliverChild(h.g, child) // incomplete task still reports the child settling
    let errors: unknown[] = []
    let d = working(h, {
      model: () =>
        Promise.resolve({
          id: 'r',
          model: 'fake',
          items: [{ kind: 'assistant', text: 'Received' }],
        }),
      tools: [],
      report: (e) => errors.push(e),
    })
    await h.g.apply(
      finish == 'complete'
        ? [{ entity: { eid: 'dep' }, completed: {} }]
        : [{ entity: { eid: dependency }, tombstone: {} }] as Bundle[],
    )
    let receipt = await until(async () =>
      (await transcript(h.g, 'p')).find((b) =>
        b.entity.eid == derivedEid(`delivery:${child}:task:work:done`)
      )
    )
    assert(textOf(receipt).endsWith('\nFinished my part'))
    assertEquals(errors, [])
    await d.stop()
    h.close()
  })
}

test('child marks task done through a tool before its final answer: one final receipt', async () => {
  let h = await harness()
  await h.g.apply([{
    entity: { eid: 'work' },
    task: {},
    doc: { title: 'Child work' },
  }])
  let parentTurns = 0
  let childTurns = 0
  let tools = sessionTools(h.g)
  tools.push({
    name: 'complete',
    description: '',
    parameters: {},
    run: async () => {
      await h.g.apply([{ entity: { eid: 'work' }, completed: {} }])
      return 'intermediate tool output'
    },
  })
  let a = await local({
    h,
    tools,
    model: (req) => {
      let child = req.items.some((i) =>
        i.kind == 'user' && i.text.endsWith('Child work')
      )
      let tool = child
        ? childTurns++ == 0 ? 'complete' : null
        : parentTurns++ == 0
        ? 'spawn'
        : null
      return Promise.resolve({
        id: 'r',
        model: 'fake',
        items: tool
          ? [{
            kind: 'call',
            name: tool,
            id: tool,
            args: JSON.stringify(tool == 'spawn' ? { task: 'work' } : {}),
          }]
          : [{
            kind: 'assistant',
            text: child ? 'The final answer' : 'Parent answer',
          }],
      })
    },
  })
  let parent = await a.start('Parent work')
  await a.idle(parent)
  for (let child of await a.children(parent)) await a.idle(child.entity.eid)
  await a.idle(parent)
  let receipts = (await a.transcript(parent)).filter((b) =>
    !b.output && textOf(b).endsWith('\nThe final answer')
  )
  assertEquals(receipts.length, 1)
  assert(textOf(receipts[0]).endsWith('\nThe final answer'))
  await a.close()
})

test('cancelled task returns cancelled; stopped parents do not receive deliveries', async () => {
  let { h, ctx, spawn } = await setup()
  let child = String(await spawn.run({ task: 'work' }, ctx))
  await h.g.apply([
    { entity: { eid: 'work' }, cancelled: {} },
    {
      entity: { eid: 'final' },
      entry: { session: child },
      content: { body: 'Cancelled safely' },
      output: { source: 'call' },
    },
  ])
  await deliverChild(h.g, child)
  let receipt = (await transcript(h.g, 'p')).at(-1)!
  assertEquals(
    receipt.entity.eid,
    derivedEid(`delivery:${child}:task:work:cancelled`),
  )
  assert(textOf(receipt).endsWith('cancelled\nCancelled safely'))
  let seq = Number((receipt.entry as Comp).seq)
  await h.g.apply([
    {
      entity: { eid: 'parent-stop' },
      entry: { session: 'p', seq: seq + 1 },
      stop: {},
    },
    { entity: { eid: 'work' }, cancelled: null, completed: {} },
  ])
  await deliverChild(h.g, child)
  assertEquals((await transcript(h.g, 'p')).at(-1)!.entity.eid, 'parent-stop')
  h.close()
})

for (let writer of ['p', 'child', 'other', 'external']) {
  test(
    'completion by ' + writer +
      ': durable provenance controls only the redundant receipt',
    async () => {
      let { h, ctx, spawn } = await setup()
      let child = String(await spawn.run({ task: 'work' }, ctx))
      await h.g.apply([{
        entity: { eid: 'answer' },
        entry: { session: child },
        content: { body: 'Finished' },
        output: { source: 'call' },
      }])
      let asks = 0
      let errors: unknown[] = []
      let d = working(h, {
        model: () => {
          asks++
          return Promise.resolve({
            id: 'r',
            model: 'fake',
            items: [{ kind: 'assistant', text: 'Received' }],
          })
        },
        tools: [],
        report: (e) => errors.push(e),
      })
      await deliverChild(h.g, child)
      // Close the original tool call so any new receipt would wake the parent.
      await h.fx.idle()
      asks = 0
      let before = (await transcript(h.g, 'p')).length
      let actor = writer == 'child' ? child : writer == 'other' ? other : writer
      if (writer == 'external') {
        await h.g.apply([{ entity: { eid: 'work' }, completed: {} }])
      } else {
        let apply = harnessTools(h.g).find((t) => t.name == 'graph_apply')!
        await apply.run({
          bundles: [{
            entity: { eid: 'work' },
            completed: {},
            $actor: { by: 'spoof' },
          }],
        }, { ...ctx, session: actor })
      }
      await h.fx.idle()
      let [work] = await h.g.read('.task&*')
      let stamp = work.completed as Comp
      // The host and a session working for nobody both leave `by` unsaid,
      // whatever a bundle claimed, and name their instrument in `via`.
      assertEquals([stamp.by ?? null, stamp.via], [
        null,
        writer == 'external' ? h.me : actor,
      ])
      let receiptId = derivedEid('delivery:' + child + ':task:work:done')
      assertEquals(
        (await transcript(h.g, 'p')).some((b) => b.entity.eid == receiptId),
        writer != 'p',
      )
      if (writer == 'p') {
        assertEquals(asks, 0)
        assertEquals((await transcript(h.g, 'p')).length, before)
      }
      let after = (await transcript(h.g, 'p')).length
      // Reconstruct delivery from durable state, with no remembered actor/event.
      await assertRejects(
        async () =>
          await h.g.apply([{
            entity: { eid: 'work' },
            completed: { at: '2026-01-01T00:00:00Z' },
            $actor: { by: 'later-editor' },
          }]),
        Refused,
        'completed.at is server-owned',
      )
      await h.g.apply([{
        entity: { eid: 'work' },
        completed: {},
        $actor: { by: laterEditor },
      }])
      await deliverChild(h.g, child)
      await deliverChild(h.g, child)
      await h.fx.idle()
      assertEquals((await transcript(h.g, 'p')).length, after)
      assertEquals(errors, [])
      await d.stop()
      h.close()
    },
  )
}

test('parent completion does not suppress a later child response', async () => {
  let { h, ctx, spawn } = await setup()
  let child = String(await spawn.run({ task: 'work' }, ctx))
  let apply = harnessTools(h.g).find((t) => t.name == 'graph_apply')!
  await apply.run(
    { bundles: [{ entity: { eid: 'work' }, completed: {} }] },
    ctx,
  )
  await h.g.apply([{
    entity: { eid: 'later-answer' },
    entry: { session: child },
    content: { body: 'New response' },
    output: { source: 'call' },
  }])
  await deliverChild(h.g, child)
  let entries = await transcript(h.g, 'p')
  assertEquals(
    entries.at(-1)!.entity.eid,
    derivedEid('delivery:' + child + ':later-answer'),
  )
  assert(textOf(entries.at(-1)!).endsWith('New response'))
  h.close()
})

test('completion author survives database reopen; another parent still receives the result', async () => {
  let dir = Deno.makeTempDirSync()
  let path = dir + '/receipt.db'
  let h = await harness(path)
  try {
    await h.g.apply([
      { entity: { eid: 'p' }, session: {} },
      { entity: { eid: 'q' }, session: {} },
      { entity: { eid: 'c' }, session: {}, spawned: { parent: 'p' } },
      { entity: { eid: 'work' }, task: {}, claim: { session: 'c' } },
      {
        entity: { eid: 'final' },
        entry: { session: 'c', seq: 1 },
        content: { body: 'Finished' },
        output: { source: crypto.randomUUID() },
      },
    ])
    await deliverChild(h.g, 'c')
    await h.g.apply([{
      entity: { eid: 'work' },
      completed: {},
      $actor: { via: 'p' },
    }])
    h.close()
    h = await harness(path)
    let before = (await transcript(h.g, 'p')).length
    await deliverChild(h.g, 'c')
    assertEquals((await transcript(h.g, 'p')).length, before)
    // Suppression compares the recipient, not merely the existence of an actor.
    await h.g.apply([{ entity: { eid: 'c' }, spawned: { parent: 'q' } }])
    await deliverChild(h.g, 'c')
    assertEquals(
      (await transcript(h.g, 'q')).at(-1)!.entity.eid,
      derivedEid('delivery:c:task:work:done'),
    )
  } finally {
    h.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('reopening a task allows a new completion author', async () => {
  let { h } = await setup()
  await h.g.apply([{
    entity: { eid: 'work' },
    completed: {},
    $actor: { by: 'p' },
  }])
  await h.g.apply([{ entity: { eid: 'work' }, completed: null }])
  await h.g.apply([{
    entity: { eid: 'work' },
    completed: {},
    $actor: { by: nextAuthor },
  }])
  let [work] = await h.g.read('.task&*')
  assertEquals((work.completed as Comp).by, nextAuthor)
  h.close()
})

test('existing fork receipts do not read inherited transcript bodies on resume', async () => {
  let h = await harness()
  await h.g.apply([
    { entity: { eid: 'parent' }, session: {} },
    {
      entity: { eid: 'source' },
      entry: { session: 'parent' },
      content: { body: 'request' },
    },
    {
      entity: { eid: 'answer' },
      entry: { session: 'parent' },
      content: { body: 'large history' },
      output: { source: 'source' },
    },
    {
      entity: { eid: 'child' },
      session: {},
      spawned: { parent: 'parent' },
      fork: { from: 'answer' },
      dispatch: { state: 'settled', order: 1 },
    },
    {
      entity: { eid: 'child-answer' },
      entry: { session: 'child' },
      content: { body: 'done' },
      output: { source: 'source' },
    },
    {
      entity: { eid: derivedEid('delivery:child:child-answer') },
      entry: { session: 'parent' },
      content: { body: 'delivered' },
      output: { source: 'source' },
    },
  ])
  let reads: string[] = []
  let read = h.g.read.bind(h.g)
  h.g.read = ((query: Line, ...rest: unknown[]) => {
    reads.push(query)
    return read(query, ...rest as [])
  }) as typeof h.g.read
  let a = await local({
    h,
    name: 'fake',
    model: () => {
      throw new Error('settled children must not execute')
    },
  })
  try {
    assertEquals(await a.resume(), [])
    await a.idle('parent')
    assert(!reads.some((q) => q == '.entry.session=parent'), reads.join('\n'))
    assert(!reads.some((q) => q == '.entry.session=child'), reads.join('\n'))
    let [child] = await h.g.get(['child'])
    assertEquals((child.dispatch as Comp).state, 'settled')
    assertEquals((await read('.entry.session=parent')).length, 3)
  } finally {
    await a.close()
  }
})

test('receipt fast-path refreshes its tail when a child finishes between reads', async () => {
  let h = await harness()
  await h.g.apply([
    { entity: { eid: 'p' }, session: {} },
    {
      entity: { eid: 'p-input' },
      entry: { session: 'p' },
      content: { body: 'parent' },
    },
    { entity: { eid: 'c' }, session: {}, spawned: { parent: 'p' } },
    {
      entity: { eid: 'request' },
      entry: { session: 'c' },
      content: { body: 'work' },
    },
    {
      entity: { eid: 'attempt' },
      entry: { session: 'c' },
      ask: { through: 'request' },
      attempt: { state: 'inflight' },
    },
  ])
  let read = h.g.read.bind(h.g)
  let finished = false
  h.g.read = (async (query: Line, ...rest: unknown[]) => {
    let rows = await read(query, ...rest as [])
    if (!finished && query.includes('.order=-entry.seq')) {
      finished = true
      await h.g.apply([
        { entity: { eid: 'attempt' }, attempt: { state: 'completed' } },
        {
          entity: { eid: 'final' },
          entry: { session: 'c' },
          content: { body: 'final answer' },
          output: { source: 'attempt' },
        },
      ])
    }
    return rows
  }) as typeof h.g.read
  try {
    await deliverChild(h.g, 'c')
    let rows = await read('.entry.session=p&*')
    assertEquals(rows.length, 2)
    assertEquals(rows[1].entity.eid, derivedEid('delivery:c:final'))
    assert(textOf(rows[1]).includes('final answer'))
  } finally {
    h.close()
  }
})

test('task fork claims original task and snapshots original title/body exactly once', async () => {
  let { h, ctx } = await setup()
  try {
    let fork = sessionTools(h.g).find((t) => t.name == 'fork')!
    let before = await transcript(h.g, 'p')
    ctx = { ...ctx, entries: () => Promise.resolve(before) } as typeof ctx
    let child = await fork.run({ task: 'work' }, ctx)
    let entries = await transcript(h.g, String(child))
    assertEquals(entries.filter((b) => textOf(b) == 'Title\n\nBody').length, 1)
    assertEquals(entries[0].entity.eid, 'input')
    assertEquals((await h.g.read('.task&*')).length, 1)
    assertEquals(((await h.g.read('.task&*'))[0].claim as Comp).session, child)
    assertEquals(await fork.run({ task: 'work' }, ctx), child)
    assertEquals(await transcript(h.g, String(child)), entries)
  } finally {
    h.close()
  }
})
