import { wakeDoc } from '@yaks/wake'
import { planWait, unwait } from './plan-wait.ts'
import { test, until } from '@yaks/testing'
import { seedIdentities } from './testing.ts'
// The runner's step over a fake model, on @yaks/ram: an input is asked, a tool
// call is run, the transcript settles; a stop is obeyed; a fork reads its
// parent's visible history; failed provider asks stop;
// and the same steps run themselves as `session_run`.

import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { graph, identityEid } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { attemptComputed } from './attempt.ts'
import { executionComputed } from '@yaks/tools'
import { effectDoc } from '@yaks/effects'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effects } from '@yaks/effects'
import {
  type Item,
  limitEid,
  type Model,
  modelDoc,
  ModelError,
  type Reply,
  type Request,
  UNANCHORED,
} from '@yaks/model'
import { toolsDoc } from '@yaks/tools/vocab'
import { CUT, toolEid } from '@yaks/tools'
import { sessionDoc } from './comp.ts'
import { contextDoc } from '@yaks/context'
import { taskDoc } from '@yaks/task/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { docDoc } from '@yaks/doc/vocab'
import { kindOf, seqOf, statusOf, textOf } from './state.ts'
import { appendEntry } from './append.ts'
import { replyOf } from './answer.ts'
import { sessionTools } from './children.ts'
import { sessions } from './plugin.ts'
import {
  type Deps,
  react,
  recent,
  ROOM_WAIT,
  ToolError,
  transcript,
} from './react.ts'
import { steered } from './answer.ts'
import { running, runningAt, settle } from './run.ts'
import { took } from './timing.ts'
import { GAP, KEEP } from './compact.ts'
import { PENDING } from './project.ts'
import { meterLine } from './meter.ts'

// What the fake provider keeps about an ask: its own comp, the way @yaks/openai
// keeps `openai{response_id}`.
let fakeDoc: VocabDoc = {
  $defs: {
    fake: {
      component: true,
      type: 'object',
      properties: { reply: { type: 'string' } },
    },
  },
}
let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  { $defs: { provisional: effectDoc.$defs!.provisional } },
  sessionDoc,
  wakeDoc,
  toolsDoc,
  modelDoc,
  fakeDoc,
  contextDoc,
  taskDoc,
  edgeDoc,
  docDoc,
], [kernelKeywords, edgeKeywords])

let ids = {
  s: 'sess',
  m: identityEid('model', ['fake-1']),
  p: identityEid('provider', ['fake']),
  t: toolEid('echo'),
  f: 'fork',
}

// A scripted model: each ask pops the next reply; the requests are kept for the
// assertions about what travelled. `kept` makes it a provider that keeps
// replies, so an ask can anchor on the newest one.
let scripted = (replies: Reply[], kept = true) => {
  let asked: Request[] = []
  let model: Model = (req: Request) => {
    asked.push(req)
    let next = replies.shift()
    if (!next) throw new ModelError('exhausted', 'no more replies')
    return Promise.resolve(next)
  }
  if (kept) {
    model.mark = (reply) => ({ fake: { reply: reply.id } })
    model.anchor = (comps) => {
      let id = (comps.fake as Record<string, unknown> | undefined)?.reply
      return id == null ? undefined : String(id)
    }
  }
  return { model, asked }
}

let echo = {
  name: 'echo',
  description: 'say it back',
  parameters: { type: 'object', properties: { text: { type: 'string' } } },
  run: (args: Record<string, unknown>) => `echo: ${String(args.text)}`,
}

let n = 0
let mint = () => `x${++n}`

let seed = (g: Graph) => {
  seedIdentities(g, 'runner', 'here')
  return g.apply([
    { entity: { eid: ids.p }, provider: { name: 'fake' } },
    { entity: { eid: ids.m }, model: { name: 'fake-1' } },
    {
      entity: { eid: ids.t },
      tool: { name: 'echo', description: 'say it back' },
    },
    { entity: { eid: ids.s }, session: { id: 'one' } },
    {
      entity: { eid: 'e1' },
      entry: { session: ids.s, seq: 1 },
      content: { body: 'echo hi, then say done' },
      using: { provider: ids.p, model: ids.m, effort: 'low' },
    },
  ])
}

let world = (): Graph => {
  let g = graph({
    storage: ram(vocab, {
      computed: { ...attemptComputed, ...executionComputed },
    }),
    vocab,
    plugins: [sessions()],
  })
  seed(g)
  return g
}

// The fake model's context window, in tokens, on its row.
let windowed = (g: Graph, context: number) =>
  g.apply([{ entity: { eid: ids.m }, model: { context } }])

let kinds = async (g: Graph, s: string) =>
  (await transcript(g, s)).map((b) => kindOf(b))

test('no model request is made while a pending input waits on plan capacity', async () => {
  let g = world()
  let { model, asked } = scripted([says('r1', 'done')])
  let r = { model, tools: [], mint }
  await g.apply([planWait(ids.s, {
    at: '2026-12-22T11:00:00.000Z',
    note: 'resume',
    resume: true,
  })])
  assertEquals((await react(g, ids.s, r)).did, 'nothing')
  assertEquals(asked.length, 0)
  await g.apply(await unwait(g, ids.s))
  await react(g, ids.s, r)
  assertEquals(asked.length, 1)
})

test('a model asked alone is never moved off when its plan is spent', async () => {
  let g = world()
  await g.apply([{ entity: { eid: 'e1' }, using: { only: true } }])
  let moved = 0
  let model: Model = () => Promise.reject(new ModelError('limit', 'spent'))
  await react(g, ids.s, {
    model,
    tools: [],
    mint,
    onward: () => {
      moved++
      return Promise.resolve({ provider: ids.p, model: ids.m })
    },
  })
  assertEquals(moved, 0)
  let asked = (await transcript(g, ids.s)).filter((b) => b.ask)
  assertEquals(asked.map((b) => (b.using as Comp).model), [ids.m])
})

test('complete tools dispatch together during a streamed reply and finish only once', async () => {
  let g = world()
  let ended = Promise.withResolvers<void>()
  let landed = [
    Promise.withResolvers<Bundle>(),
    Promise.withResolvers<Bundle>(),
  ]
  let tool = { ...echo, readOnly: true }
  let write = { ...echo, name: 'write' }
  let early = {
    kind: 'call' as const,
    id: 'stream-read',
    name: tool.name,
    args: '{}',
  }
  let later = { ...early, id: 'stream-write', name: write.name }
  let apply = g.apply.bind(g)
  g.apply = async (...args) => {
    let rows = await apply(...args)
    for (let [i, item] of [early, later].entries()) {
      let call = rows.find((row) =>
        (row.call as Comp | undefined)?.id == item.id
      )
      if (call) landed[i].resolve(call)
    }
    return rows
  }
  let deps: Deps = {
    asyncTools: true,
    streaming: true,
    tools: [tool, write],
    model: async (req) => {
      req.onCall!(early)
      req.onCall!(later)
      await ended.promise
      return { id: 'streamed', model: req.model, items: [early, later] }
    },
  }
  let step = react(g, ids.s, deps)
  try {
    let calls = await Promise.all(landed.map((slot) => slot.promise))
    await Promise.all(
      calls.map((call) =>
        react(g, ids.s, { ...deps, runCall: call.entity.eid })
      ),
    )
    assertEquals((await transcript(g, ids.s)).filter((b) => b.result).length, 2)
  } finally {
    ended.resolve()
    await step
  }
  let rows = await transcript(g, ids.s)
  assertEquals(rows.filter((b) => b.call).map((b) => (b.call as Comp).id), [
    early.id,
    later.id,
  ])
  assertEquals(rows.filter((b) => b.result).length, 2)
})

let calls = (...calls: [string, string][]): Reply => ({
  id: 'r1',
  model: 'fake-1',
  items: calls.map(([id, text]) => ({
    kind: 'call',
    id,
    name: 'echo',
    args: JSON.stringify({ text }),
  })),
})
let says = (id: string, text: string): Reply => ({
  id,
  model: 'fake-1',
  items: [{ kind: 'assistant', text }],
})

// Run the transcript to rest and answer its status: what the runner leaves it
// at, read back off its entries.
let rest = async (g: Graph, s: string, deps: Deps) => {
  await settle(g, s, { ...deps, holder: 'runner' })
  return statusOf(await transcript(g, s))
}

test('an input is asked, a tool call is run, the transcript settles', async () => {
  let g = world()
  let { model, asked } = scripted([calls(['c1', 'hi']), says('r2', 'done')])
  let deps = { model, tools: [echo], mint }
  let status = await rest(g, ids.s, deps)
  assertEquals(status, 'settled')
  let entries = await transcript(g, ids.s)
  assertEquals(entries.map(kindOf), [
    'input',
    'ask',
    'call',
    'result',
    'ask',
    'output',
  ])
  // the ask carries the provider's own comp; the output names its ask
  let [, ask, call, , , output] = entries
  assertEquals(ask.fake, { reply: 'r1' })
  assertEquals((call.call as Record<string, unknown>).source, ask.entity.eid)
  assertEquals(output.content, { body: 'done' })
  assertEquals(output.output, { source: entries[4].entity.eid })
  // the first ask replayed the whole transcript; the second anchored on r1
  assertEquals(asked[0].anchor, undefined)
  assertEquals(asked[0].model, 'fake-1')
  assertEquals(asked[0].effort, 'low')
  assertEquals(asked[1].anchor, 'r1')
  assertEquals(asked[1].items, [{
    kind: 'result',
    id: 'c1',
    output: 'From the echo tool (call c1):\n' +
      took('echo: hi', Number((entries[3].result as Comp).ms)),
  }])
})

for (
  let [kind, error, words] of [
    ['defect', new Error('no such table'), 'Error: no such table'],
    ['refusal', new ToolError('missing', 'No such file'), 'No such file'],
  ] as const
) {
  test(`the model reads what a failed tool call said (${kind})`, async () => {
    let g = world()
    let { model, asked } = scripted([calls(['c1', 'hi']), says('r2', 'done')])
    let broken = { ...echo, readOnly: true, run: () => Promise.reject(error) }
    await rest(g, ids.s, { model, tools: [broken], mint })
    let [answer] = asked[1].items.flatMap((i) =>
      i.kind == 'result' ? [i.output] : []
    )
    assertStringIncludes(answer, `From the echo tool (call c1):\n${words}\n`)
  })
}

test('a reply with nothing in it is kept as the ending of the turn', async () => {
  let g = world()
  let empty: Reply = { id: 'r1', model: 'fake-1', items: [] }
  let { model } = scripted([empty])
  assertEquals(await rest(g, ids.s, { model, tools: [], mint }), 'settled')
  let entries = await transcript(g, ids.s)
  assertEquals(entries.map(kindOf), ['input', 'ask', 'output'])
  assertEquals(replyOf(entries).fault, 'ended without an answer')
})

test('words said while an empty reply was on its way are still answered', async () => {
  let g = world()
  let { model, asked } = scripted([says('r2', 'done')])
  let late: Model = async (req) => {
    late = model
    await appendEntry(g, ids.s, 'and then?')
    return { id: 'r1', model: req.model, items: [] }
  }
  let deps = { model: (req: Request) => late(req), tools: [], mint }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assert(!JSON.stringify(asked[0].items).includes('ended without an answer'))
})

test('a background turn uses the brief and its own inputs, then direct chat can read the transcript', async () => {
  let g = world()
  let { model, asked } = scripted([
    says('r1', 'Earlier answer'),
    { ...calls(['c1', 'from the watch']), id: 'r2' },
    says('r3', 'Watch done'),
    says('r4', 'Direct answer'),
  ])
  let deps: Deps = {
    model,
    tools: [echo],
    mint,
    background: (entry) => (entry.channel as Comp | undefined)?.name == 'watch',
    turnItems: ({ background }) =>
      Promise.resolve(
        background ? [{ kind: 'instruction', text: 'Standing brief' }] : [],
      ),
  }
  let give = (body: string, channel: string) =>
    g.apply([{
      entity: { eid: mint() },
      entry: { session: ids.s },
      content: { body },
      channel: { name: channel },
    }])
  await rest(g, ids.s, deps)
  await give('First new watch', 'watch')
  await give('Second new watch', 'watch')
  await rest(g, ids.s, deps)
  assertEquals(asked[1].anchor, undefined)
  let watch = JSON.stringify(asked[1].items)
  for (let text of ['First new watch', 'Second new watch', 'Standing brief']) {
    assertEquals(watch.includes(text), true, text)
  }
  assertEquals(watch.includes('Earlier answer'), false)
  assertEquals(asked[2].anchor, 'r2')
  await give('Can you recall the earlier answer?', 'chat')
  await rest(g, ids.s, deps)
  assertEquals(asked[3].anchor, undefined)
  let chat = JSON.stringify(asked[3].items)
  assertEquals(chat.includes('Earlier answer'), true)
  assertEquals(chat.includes('Standing brief'), false)
})

test("a reply's thought is kept before what it wrote, and never sent again", async () => {
  let g = world()
  let { model, asked } = scripted([
    { ...calls(['c1', 'hi']), thought: 'Echo first.' },
    { ...says('r2', 'done'), thought: 'Now say done.' },
  ], false)
  assertEquals(await rest(g, ids.s, { model, tools: [echo], mint }), 'settled')
  let entries = await transcript(g, ids.s)
  assertEquals(entries.map((b) => [kindOf(b), textOf(b)]).slice(1), [
    ['ask', ''],
    ['reasoning', 'Echo first.'],
    ['call', ''],
    ['result', textOf(entries[4])],
    ['ask', ''],
    ['reasoning', 'Now say done.'],
    ['output', 'done'],
  ])
  assertEquals(asked[1].items.map((i) => i.kind), ['user', 'call', 'result'])
})

test("what a provider's web tools read is read again by the next request", async () => {
  let g = world()
  let { model, asked } = scripted([
    {
      ...calls(['c1', 'hi']),
      web: [{ tool: 'WebFetch', asked: 'https://yak.example/', got: 'Yaks.' }],
    },
    says('r2', 'done'),
  ], false)
  assertEquals(await rest(g, ids.s, { model, tools: [echo], mint }), 'settled')
  assertEquals(asked[1].items.map((i) => i.kind), [
    'user',
    'user',
    'call',
    'result',
  ])
  assertEquals(asked[1].items[1], {
    kind: 'user',
    text: 'From the WebFetch tool:\nhttps://yak.example/\n\nYaks.',
  })
  // The page steers the turn that read it, and not the person's next words.
  let entries = await transcript(g, ids.s)
  assertEquals(steered(entries, undefined), true)
  let next = {
    entity: { eid: 'next' },
    entry: { session: ids.s, seq: 99 },
    content: { body: 'now add Eve' },
  }
  assertEquals(steered([...entries, next], undefined), false)
})

test("a provider's search of the request's own tools is read again, and is no stranger's words", async () => {
  let g = world()
  let { model, asked } = scripted([
    {
      ...calls(['c1', 'hi']),
      web: [{ tool: 'ToolSearch', asked: 'land', got: 'Not run.', own: true }],
    },
    says('r2', 'done'),
  ], false)
  assertEquals(await rest(g, ids.s, { model, tools: [echo], mint }), 'settled')
  assertEquals(asked[1].items[1], {
    kind: 'user',
    text: 'From the ToolSearch tool:\nland\n\nNot run.',
  })
  assertEquals(steered(await transcript(g, ids.s), undefined), false)
})

test('an anchor the provider no longer holds is answered by the whole conversation, once', async () => {
  let g = world()
  let { model, asked } = scripted([
    calls(['c1', 'hi']),
    says('r2', 'done'),
    says('r3', 'again'),
  ])
  let refusing: Model = Object.assign((req: Request) => {
    if (req.anchor == 'r1' && !asked.some((a) => a.anchor == 'r1')) {
      asked.push(req)
      return Promise.reject(new ModelError(UNANCHORED, 'gone'))
    }
    return model(req)
  }, model)
  let deps = { model: refusing, tools: [echo], mint }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  await appendEntry(g, ids.s, 'and again')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(asked.map((a) => [a.anchor, a.items.length]), [
    [undefined, 1],
    ['r1', 1],
    [undefined, 3],
    ['r2', 1],
  ])
  let refused = (await transcript(g, ids.s)).find((b) =>
    (b.interrupted as Comp | undefined)?.code == UNANCHORED
  )
  assertEquals(!!refused?.ask, true)
})

// The meter lines a request carried, in its items or beside them.
let metered = (r: Request) =>
  [...r.items, ...r.turnContext ?? []].flatMap((i) =>
    i.kind == 'instruction' && i.text.includes('Meter:')
      ? [i.text.slice(i.text.indexOf('Meter:'))]
      : []
  )

test('each turn tells its model the context its provider counted, the window and the spend', async () => {
  let g = world()
  await windowed(g, 200_000)
  let { model, asked } = scripted([
    { ...calls(['c1', 'hi']), usage: { input_tokens: 41_203 }, cost: 0.42 },
    says('r2', 'done'),
  ])
  assertEquals(await rest(g, ids.s, { model, tools: [echo], mint }), 'settled')
  assertEquals(asked.map((r) => metered(r).map((m) => m.split('\n')[0])), [
    [meterLine({ window: 200_000 })],
    [meterLine({ context: 41_203, window: 200_000, spent: 0.42 })],
  ])
})

test('delegation calls point to the budget snapshot their model saw', async () => {
  let g = world()
  await g.apply([
    {
      entity: { eid: ids.m },
      model: { grade: 'small', context: 200_000, output: 8192 },
      price: {
        input: 0.1,
        output: 0.5,
        long: { above: 100_000, input: 0.5, output: 2.5 },
      },
    },
    { entity: { eid: 'kid' }, session: {}, spawned: { parent: ids.s } },
    {
      entity: { eid: 'kid-ask' },
      entry: { session: 'kid' },
      ask: { to: ids.m },
      cost: { dollars: 0.2 },
    },
  ], { trusted: true })
  let { model, asked } = scripted([{
    id: 'decision',
    model: 'fake-1',
    items: ['spawn', 'fork', 'session_spawn'].map((name) => ({
      kind: 'call' as const,
      id: name,
      name,
      args: '{}',
    })),
  }])
  let step = await react(g, ids.s, { model, tools: [], mint })
  let request = step.added.find((b) => b.ask)!
  let text = (request.turn_meter as Comp).text as string
  assertStringIncludes(text, '1 descendant; subtree spend $0.20')
  assertStringIncludes(text, 'Children: #kid: $0.20')
  assertStringIncludes(text, 'output limit 8,192 tokens')
  assertStringIncludes(
    text,
    'over 100,000 input tokens: $0.50 input / $2.50 output',
  )
  assertStringIncludes(text, 'keep background usage near zero')
  assertStringIncludes(metered(asked[0])[0], text)
  let decisions = step.added.filter((b) => b.call)
  assertEquals(
    decisions.map((b) => (b.call as Comp).source),
    Array(3).fill(request.entity.eid),
  )
  assertEquals(
    (await g.read(
      '.call.name=spawn,fork,session_spawn .call.source.turn_meter.grade=small',
    )).length,
    3,
  )
})

test("a host words the meter line from the turn's figures, beside the transcript", async () => {
  let g = world()
  await windowed(g, 200_000)
  let { model, asked } = scripted([says('r1', 'hello')])
  let figures: unknown[] = []
  assertEquals(
    await rest(g, ids.s, {
      model,
      tools: [echo],
      mint,
      requestInstructions: () => Promise.resolve({ instructions: 'Be brief.' }),
      meter: (_, f) => {
        figures.push(f)
        return Promise.resolve('Meter: 9% of the budget is left.')
      },
    }),
    'settled',
  )
  assertEquals(figures, [{ context: undefined, window: 200_000 }])
  assertEquals(
    asked.map((r) => metered({ ...r, items: [] })),
    [['Meter: 9% of the budget is left.']],
  )
})

test("a host that words its meter is told the session's own spend, and its tree is not read", async () => {
  let g = world()
  await windowed(g, 200_000)
  await g.apply([
    {
      entity: { eid: 'helper' },
      session: {},
      spawned: { parent: ids.s },
    },
    {
      entity: { eid: 'helper-ask' },
      entry: { session: 'helper', seq: 1 },
      ask: {},
      cost: { dollars: 4 },
    },
    {
      entity: { eid: 'own-ask' },
      entry: { session: ids.s },
      ask: {},
      cost: { dollars: 0.5 },
    },
    {
      entity: { eid: 'next-words' },
      entry: { session: ids.s },
      content: { body: 'And then?' },
    },
  ], { trusted: true })
  let read: string[] = []
  let watched = {
    ...g,
    read: (q: never, o: never) => {
      read.push(String(q))
      return g.read(q, o)
    },
  } as typeof g
  let { model } = scripted([says('r1', 'hello')])
  let spent: unknown[] = []
  await react(watched, ids.s, {
    model,
    tools: [echo],
    mint,
    meter: (_, f) => {
      spent.push(f.spent)
      return Promise.resolve('Meter: some is left.')
    },
  })
  assertEquals(spent, [0.5])
  assertEquals(read.filter((q) => q.includes('.spawned.parent=')), [])
})

test('current context reads while the tool offer is assembled', async () => {
  let g = world()
  let { model, asked } = scripted([says('r1', 'Done')])
  let reading = false
  await rest(g, ids.s, {
    model,
    tools: [],
    mint,
    toolSnapshot: async () => {
      await Promise.resolve()
      assertEquals(reading, true)
      return []
    },
    turnItems: () => {
      reading = true
      return Promise.resolve([{ kind: 'instruction', text: 'Where Ada is' }])
    },
  })
  assertEquals(
    asked[0]?.items.some((i) =>
      i.kind == 'instruction' && i.text.includes('Where Ada is')
    ),
    true,
  )
})

test('a note that follows the words in reaches their request, and asks for nothing more', async () => {
  let g = world()
  let { model, asked } = scripted([says('r1', 'Done'), says('r2', 'again')])
  let note = {
    entity: { eid: 'recalled' },
    entry: { session: ids.s },
    prompt: { scope: 'turn' },
    notice: {},
    content: { body: 'Ada said this before' },
  }
  assertEquals(
    await rest(g, ids.s, {
      model,
      tools: [],
      mint,
      requestInstructions: () => Promise.resolve({ instructions: 'Be brief.' }),
      // Written once the step has read the words, as the Operator's are.
      arriving: async (_, entries) => {
        if (entries.some((b) => b.entity.eid == note.entity.eid)) return []
        await g.apply([note])
        return await g.get([note.entity.eid]) as Bundle[]
      },
    }),
    'settled',
  )
  assertEquals(asked.length, 1)
  assertEquals(
    asked[0].turnContext?.some((i) =>
      i.kind == 'instruction' && i.text.includes('Ada said this before')
    ),
    true,
  )
})

test('an anchored turn sends only what its conversation lacks, and continues only while the host instructions stand', async () => {
  let g = world()
  let { model, asked } = scripted([
    calls(['c1', 'hi']),
    says('r2', 'done'),
    says('r3', 'again'),
    says('r4', 'and again'),
    says('r5', 'new reader'),
    says('r6', 'new instructions'),
  ])
  let told = 'Be brief.'
  let here = 'Ada is home.'
  let reader = 'Ada'
  let deps: Deps = {
    model,
    tools: [echo],
    mint,
    requestInstructions: () => Promise.resolve({ instructions: told }),
    instructionScope: () => reader,
    requestItems: () =>
      Promise.resolve([
        { kind: 'instruction', text: 'Help' },
        { kind: 'instruction', text: 'Help' },
      ]),
    turnItems: () => Promise.resolve([{ kind: 'instruction', text: here }]),
  }
  // The host's context each request carried, beside the meter line.
  let sent = () =>
    asked.map((a) => [
      a.anchor,
      a.held,
      a.turnContext?.flatMap((i) =>
        i.kind == 'instruction' && !i.text.includes('Meter:')
          ? [i.text.split('\n').at(-1)]
          : []
      ),
    ])
  assertEquals(await rest(g, ids.s, deps), 'settled')
  // The anchored turn's conversation holds the tools and the context.
  assertEquals(sent(), [
    [undefined, undefined, ['Help', here]],
    ['r1', ['echo', 'tool_call'], []],
  ])
  // Current context travels whenever it changes, including a return to a
  // value sent before. A new reader or different instructions starts over.
  here = 'Ada is out.'
  await appendEntry(g, ids.s, 'where is she?')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  here = 'Ada is home.'
  await appendEntry(g, ids.s, 'and now?')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  reader = 'Bea'
  await appendEntry(g, ids.s, 'Bea asks too')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  told = 'Be thorough.'
  await appendEntry(g, ids.s, 'how about now?')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(sent().slice(2), [
    ['r2', ['echo', 'tool_call'], ['Ada is out.']],
    ['r3', ['echo', 'tool_call'], ['Ada is home.']],
    [undefined, undefined, ['Help', 'Ada is home.']],
    [undefined, undefined, ['Help', 'Ada is home.']],
  ])
})

test('a conversation anchored under another projection of its history is sent whole once, then anchors again', async () => {
  let g = world()
  let { model, asked } = scripted([
    says('r1', 'one'),
    says('r2', 'two'),
    says('r3', 'three'),
  ])
  let deps: Deps = {
    model,
    tools: [echo],
    mint,
    requestInstructions: () => Promise.resolve({ instructions: 'Be brief.' }),
  }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  for (let words of ['files now go as text', 'and again']) {
    await appendEntry(g, ids.s, words)
    deps = { ...deps, projection: 'documents as text' }
    assertEquals(await rest(g, ids.s, deps), 'settled')
  }
  assertEquals(asked.map((a) => a.anchor), [undefined, undefined, 'r2'])
})

test('an ask answered by another model than it asked names the one that answered', async () => {
  let answered = async (name: string) => {
    let g = world()
    let { model } = scripted([{ ...says('r1', 'done'), model: name }])
    await rest(g, ids.s, { model, tools: [echo], mint })
    let { ask } = (await transcript(g, ids.s)).find((b) => b.ask)!
    let served = (ask as Comp).served as string | undefined
    return [served, served && (await g.get([served]))[0]?.model]
  }
  let release = identityEid('model', ['fake-1-20261111'])
  assertEquals(await answered('fake-1-20261111'), [release, {
    name: 'fake-1-20261111',
  }])
  assertEquals(await answered('fake-1'), [undefined, undefined])
})

test('a turn whose using names tools is offered those alone, the runner’s by name too', async () => {
  let g = world()
  let shout = {
    ...echo,
    name: 'shout',
    run: (args: Record<string, unknown>) => String(args.text).toUpperCase(),
  }
  await g.apply([
    { entity: { eid: toolEid('shout') }, tool: { name: 'shout' } },
    { entity: { eid: 'e1' }, sending: { tools: ['shout', 'nothing'] } },
  ])
  let { model, asked } = scripted([{
    id: 'r1',
    model: 'fake-1',
    items: [{ kind: 'call', id: 'c1', name: 'shout', args: '{"text":"hi"}' }],
  }, says('r2', 'done')])
  let deps = { model, tools: [echo], named: () => [shout], mint }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(asked.map((a) => a.tools?.map((t) => t.name)), [
    ['shout', 'tool_call'],
    ['shout', 'tool_call'],
  ])
  assertEquals(textOf((await transcript(g, ids.s))[3]), 'HI')
})

test('a deferred tool is listed by tool_load and sent once a call loads it', async () => {
  let g = world()
  let shout = {
    ...echo,
    name: 'shout',
    title: 'Shout words',
    deferred: true,
    run: (args: Record<string, unknown>) => String(args.text).toUpperCase(),
  }
  let { model, asked } = scripted([{
    id: 'r1',
    model: 'fake-1',
    items: [{
      kind: 'call',
      id: 'c1',
      name: 'tool_load',
      args: '{"names":["shout"]}',
    }],
  }, {
    id: 'r2',
    model: 'fake-1',
    items: [{ kind: 'call', id: 'c2', name: 'shout', args: '{"text":"hi"}' }],
  }, says('r3', 'done')])
  assertEquals(
    await rest(g, ids.s, { model, tools: [echo, shout], mint }),
    'settled',
  )
  assertEquals(asked.map((a) => a.tools?.map((t) => t.name)), [
    ['echo', 'tool_load', 'tool_call'],
    ['echo', 'shout', 'tool_load', 'tool_call'],
    ['echo', 'shout', 'tool_load', 'tool_call'],
  ])
  let load = asked[0].tools!.find((t) => t.name == 'tool_load')!
  assertEquals(load.description.split('\n').at(-1), '- shout: Shout words')
  assertEquals(
    (await transcript(g, ids.s)).some((b) => textOf(b) == 'HI'),
    true,
  )
})

test('provider tool search keeps the catalog unchanged after a deferred tool is used', async () => {
  let g = world()
  let shout = {
    ...echo,
    name: 'shout',
    deferred: true,
    run: (args: Record<string, unknown>) => String(args.text).toUpperCase(),
  }
  let hidden = {
    ...echo,
    name: 'hidden',
    deferred: true,
    withheld: 'not permitted',
  }
  let { model, asked } = scripted([{
    id: 'r1',
    model: 'fake-1',
    items: [{ kind: 'call', id: 'c1', name: 'shout', args: '{"text":"hi"}' }],
  }, says('r2', 'done')], false)
  model.toolSearch = true
  assertEquals(
    await rest(g, ids.s, { model, tools: [echo, shout, hidden], mint }),
    'settled',
  )
  assertEquals(asked[0].tools.map(({ name, deferred }) => [name, deferred]), [
    ['echo', undefined],
    ['shout', true],
    ['tool_call', undefined],
  ])
  assertEquals(asked[1].tools, asked[0].tools)
  assertEquals(
    (await transcript(g, ids.s)).some((b) => textOf(b) == 'HI'),
    true,
  )
})

// A turn anchored on an ask long after the load reads no tool_load (a page of
// the transcript holds 64 lines), yet sends the newest ask's tools: a set that
// drops a tool changes the provider's whole cached prefix.
test('a loaded tool stays sent after the turns read past its load', async () => {
  let g = world()
  let shout = { ...echo, name: 'shout', deferred: true }
  let echoes = Array.from({ length: 25 }, (_, i) => ({
    ...calls([`c${i}`, 'hi']),
    id: `r${i}`,
  }))
  let { model, asked } = scripted([
    {
      id: 'load',
      model: 'fake-1',
      items: [{
        kind: 'call',
        id: 'load',
        name: 'tool_load',
        args: '{"names":["shout"]}',
      }],
    },
    ...echoes,
    says('done', 'done'),
  ])
  assertEquals(
    await rest(g, ids.s, { model, tools: [echo, shout], mint }),
    'settled',
  )
  assertEquals(asked.at(-1)!.anchor, 'r24')
  assertEquals(
    [...new Set(asked.slice(1).map((a) => a.tools?.map((t) => t.name).join()))],
    ['echo,shout,tool_load,tool_call'],
  )
})

test('a tool_load naming its tools in one string of JSON loads them as a list would', async () => {
  let g = world()
  let shout = { ...echo, name: 'shout', deferred: true }
  let { model, asked } = scripted([{
    id: 'r1',
    model: 'fake-1',
    items: [{
      kind: 'call',
      id: 'c1',
      name: 'tool_load',
      args: JSON.stringify({ names: '["shout"]' }),
    }],
  }, says('r2', 'done')])
  assertEquals(
    await rest(g, ids.s, { model, tools: [echo, shout], mint }),
    'settled',
  )
  assertEquals(asked[1].tools?.map((t) => t.name), [
    'echo',
    'shout',
    'tool_load',
    'tool_call',
  ])
})

// The declaration is available before any process has registered its tool row.
const freshTools = world()
const freshCalls: unknown[] = []
const fresh = {
  ...echo,
  name: 'fresh',
  run: (args: Record<string, unknown>) => {
    freshCalls.push(args)
    return 'first use worked'
  },
}
const freshModel = scripted([{
  id: 'fresh-reply',
  model: 'fake-1',
  items: [{
    kind: 'call',
    id: 'fresh-call',
    name: 'fresh',
    args: '{"text":"hi"}',
  }],
}])
await react(freshTools, ids.s, {
  model: freshModel.model,
  tools: [fresh],
  asyncTools: true,
  mint,
})
const freshCall = (await transcript(freshTools, ids.s)).find((b) => b.call)!
await react(freshTools, ids.s, {
  model: freshModel.model,
  tools: [fresh],
  runCall: freshCall.entity.eid,
  mint,
})
const freshEntries = await transcript(freshTools, ids.s)

test('a newly offered tool records its identity and executes on first async use', () => {
  assertEquals((freshCall.call as Comp).to, toolEid('fresh'))
  assertEquals(freshCalls, [{ text: 'hi' }])
  let result = freshEntries.find((b) => b.result)!
  assertEquals((result.result as Comp).call, freshCall.entity.eid)
  assertEquals(textOf(result), 'first use worked')
})

test('an anchored ask can include a late result from an earlier call', async () => {
  let g = world()
  await g.apply([{
    entity: { eid: 'old-ask' },
    entry: { session: ids.s },
    ask: { to: ids.m, through: 'e1' },
    fake: { reply: 'old' },
  }, {
    entity: { eid: 'old-call' },
    entry: { session: ids.s },
    call: { to: ids.t, id: 'c1', args: { text: 'hi' }, source: 'old-ask' },
  }, {
    entity: { eid: 'anchor' },
    entry: { session: ids.s },
    ask: { to: ids.m, through: 'old-call' },
    using: { provider: ids.p, model: ids.m },
    fake: { reply: 'anchor' },
  }, {
    entity: { eid: 'late-result' },
    entry: { session: ids.s },
    result: { call: 'old-call' },
    content: { body: 'echo: hi' },
  }, {
    entity: { eid: 'follow-up' },
    entry: { session: ids.s },
    content: { body: 'Continue.' },
  }], { trusted: true })
  let { model, asked } = scripted([says('done', 'Done.')])
  assertEquals(await rest(g, ids.s, { model, tools: [echo] }), 'settled')
  assertEquals(asked[0].anchor, 'anchor')
  assertEquals(asked[0].items, [
    {
      kind: 'result',
      id: 'c1',
      output: 'From the echo tool (call c1):\necho: hi',
    },
    { kind: 'user', text: 'From an unknown sender:\nContinue.' },
  ])
})

test('a tool answering words with components puts them on its result entry', async () => {
  let g = world()
  let { model, asked } = scripted([calls(['c1', 'hi']), says('r2', 'done')])
  let shot: Item = {
    kind: 'image',
    bytes: new Uint8Array([1]),
    mediaType: 'image/png',
    label: 'shot.png',
  }
  await rest(g, ids.s, {
    model,
    mint,
    tools: [{
      ...echo,
      run: () => ({ text: 'Shown.', with: { doc: { title: 'shot.png' } } }),
    }],
    // A host shows what an entry carries beside it, as the Operator does.
    contextItems: (window) =>
      Promise.resolve(
        new Map(window.filter((b) => b.doc).map((b) => [b.entity.eid, [shot]])),
      ),
  })
  let result = (await transcript(g, ids.s)).find((b) => b.result)!
  assertEquals([result.content, result.doc], [{ body: 'Shown.' }, {
    title: 'shot.png',
  }])
  assertEquals(asked[1].items.map((i) => i.kind), ['result', 'image'])
})

test('an interrupted tool call gets a result and the model continues without replay', async () => {
  let g = world()
  await g.apply([{
    entity: { eid: 'old-ask' },
    entry: { session: ids.s },
    ask: { to: ids.m, through: 'e1' },
  }, {
    entity: { eid: 'old-call' },
    entry: { session: ids.s },
    call: { to: ids.t, id: 'tool-1', args: { text: 'hi' }, source: 'old-ask' },
    execution: {},
  }], { trusted: true })
  let runs = 0
  let { model, asked } = scripted([says('next', 'done')])
  let status = await rest(g, ids.s, {
    model,
    tools: [{
      ...echo,
      run: () => {
        runs++
        return 'repeated'
      },
    }],
    mint,
  })
  let entries = await transcript(g, ids.s)
  assertEquals(status, 'settled')
  assertEquals(runs, 0)
  assertEquals(entries.filter((b) => b.result).length, 1)
  assertEquals(
    (entries.find((b) => b.entity.eid == 'old-call')!.execution as Comp).state,
    'interrupted',
  )
  assertEquals(asked.length, 1)
  assertEquals(
    asked[0].items.some((i) =>
      i.kind == 'result' && i.output.includes('may have completed')
    ),
    true,
  )
})

test('a legacy unfinished-call exception recovers without replay', async () => {
  let g = world()
  await g.apply([{
    entity: { eid: 'old-ask' },
    entry: { session: ids.s },
    ask: { to: ids.m, through: 'e1' },
  }, {
    entity: { eid: 'old-call' },
    entry: { session: ids.s },
    call: { to: ids.t, id: 'tool-1', args: { text: 'hi' }, source: 'old-ask' },
    execution: {},
  }, {
    entity: { eid: 'old-exception' },
    entry: { session: ids.s },
    content: {
      body: 'Unfinished tool execution; inspect before retrying: old-call',
    },
    exception: {},
  }], { trusted: true })
  let runs = 0
  let recovers = 0
  let { model, asked } = scripted([says('next', 'done')])
  let status = await rest(g, ids.s, {
    model,
    tools: [{
      ...echo,
      run: () => {
        runs++
        return 'repeated'
      },
      recover: () => {
        recovers++
        return 'Shell execution has no process receipt; inspect before retrying.'
      },
    }],
    mint,
  })
  let entries = await transcript(g, ids.s)
  assertEquals(status, 'settled')
  assertEquals({ runs, recovers }, { runs: 0, recovers: 1 })
  assertEquals(entries.filter((b) => b.result).length, 1)
  assertEquals(
    (entries.find((b) => b.entity.eid == 'old-call')!.execution as Comp).state,
    'done',
  )
  assertEquals(asked.length, 1)
  assertEquals(
    asked[0].items.some((i) =>
      i.kind == 'result' && i.output.includes('no process receipt')
    ),
    true,
  )
})

test('a stop is obeyed: nothing is asked or run after it', async () => {
  // A stop lands while the model answers, while a tool runs, or while a turn
  // is prepared, before its ask: as a stop line, or as the session ending.
  for (let during of ['model', 'tool', 'turn', 'end']) {
    let g = world(), asked = 0, called = 0, prepared = 0
    let idle = 0
    let stop = async () => {
      await g.apply([
        during == 'end'
          ? { entity: { eid: ids.s }, session: { ended: true } }
          : { entity: { eid: 'stop1' }, entry: { session: ids.s }, stop: {} },
      ])
      assertEquals(await runningAt(g, ids.s), true)
    }
    let model: Model = async () => {
      asked++
      if (during == 'model') await stop()
      return asked == 1
        ? calls(['c1', 'hi'], ['c2', 'bye'])
        : says('r2', 'done')
    }
    let tools = [{
      ...echo,
      run: async () => {
        called++
        await stop()
        return 'done'
      },
    }]
    let deps = {
      model,
      tools,
      toolSnapshot: async () => {
        if ((during == 'turn' || during == 'end') && !prepared++) await stop()
        return tools
      },
      mint,
    }
    await settle(g, ids.s, {
      ...deps,
      holder: 'runner',
      idle: async () => {
        idle++
        assertEquals(await runningAt(g, ids.s), false)
      },
    })
    let step = await react(g, ids.s, deps)
    assertEquals([step.did, step.status], ['nothing', 'stopped'])
    assertEquals(asked, during == 'model' || during == 'tool' ? 1 : 0)
    assertEquals(called, during == 'tool' ? 1 : 0)
    assertEquals(idle, 1)
  }
})

test('a fork replays visible history instead of inheriting its parent’s hidden provider state', async () => {
  let g = world()
  let { model, asked } = scripted([says('r1', 'done'), says('r2', 'again')])
  let deps = { model, tools: [echo], mint }
  await rest(g, ids.s, deps)
  let entries = await transcript(g, ids.s)
  let ask = entries.find((b) => kindOf(b) == 'ask')!
  g.apply([
    {
      entity: { eid: ids.f },
      session: { id: 'two' },
      fork: { from: ask.entity.eid },
    },
    {
      entity: { eid: 'f1' },
      entry: { session: ids.f, seq: 3 },
      content: { body: 'and once more' },
    },
  ])
  // the fork's transcript is the parent's prefix through the anchor, then its own
  assertEquals(await kinds(g, ids.f), ['input', 'ask', 'input'])
  assertEquals(await rest(g, ids.f, deps), 'settled')
  assertEquals(asked[1].anchor, undefined)
  // it is its own conversation, and names the one its prefix is cached under
  assertEquals(asked.map((r) => [r.conversation, r.forkedFrom]), [
    [ids.s, undefined],
    [ids.f, ids.s],
  ])
  assertEquals(asked[1].items, [{
    kind: 'user',
    text: 'From an unknown sender:\necho hi, then say done',
  }, {
    kind: 'user',
    text: 'From an unknown sender:\nand once more',
  }])
  // the parent is untouched
  assertEquals(statusOf(await transcript(g, ids.s)), 'settled')
})

test('a fork reads its context once for its first request', async () => {
  let g = world()
  let { model, asked } = scripted([says('r1', 'done'), says('r2', 'again')])
  let read: string[] = []
  let deps: Deps = {
    model,
    tools: [echo],
    mint,
    turnItems: ({ session }) => {
      read.push(session)
      return Promise.resolve([])
    },
  }
  await rest(g, ids.s, deps)
  let ask = (await transcript(g, ids.s)).find((b) => kindOf(b) == 'ask')!
  await g.apply([
    {
      entity: { eid: ids.f },
      session: { id: 'two' },
      fork: { from: ask.entity.eid },
    },
    {
      entity: { eid: 'f1' },
      entry: { session: ids.f, seq: 3 },
      content: { body: 'and once more' },
    },
  ])
  assertEquals(await rest(g, ids.f, deps), 'settled')
  assertEquals(asked.length, 2)
  assertEquals(read, [ids.s, ids.f])
})

test('a fork replays an older request that offered fork, then continues from its own reply', async () => {
  let g = world()
  let { model, asked } = scripted([
    says('old', 'first reply'),
    says('current', 'second reply'),
    says('next', 'third reply'),
  ])
  await g.apply([{
    entity: { eid: ids.f },
    session: {},
    fork: { from: 'e1' },
  }])
  let tools = sessionTools(g)
  let old = tools.map((t) => ({ ...t, excludeFromForks: false }))
  await appendEntry(g, ids.f, 'first request')
  await rest(g, ids.f, { model, tools: old, mint })
  await appendEntry(g, ids.f, 'second request')
  await rest(g, ids.f, { model, tools, mint })
  await appendEntry(g, ids.f, 'third request')
  await rest(g, ids.f, { model, tools, mint })

  assertEquals(asked.map((r) => r.tools.some((t) => t.name == 'fork')), [
    true,
    false,
    false,
  ])
  assertEquals(asked.map((r) => r.anchor), [undefined, undefined, 'current'])
})

test('a fork told to load fork hears that it is a fork, not that no such tool exists', async () => {
  let g = world()
  let shout = { ...echo, name: 'shout', deferred: true }
  let { model } = scripted([{
    id: 'r1',
    model: 'fake-1',
    items: [{
      kind: 'call',
      id: 'c1',
      name: 'tool_load',
      args: '{"names":["fork"]}',
    }],
  }, says('r2', 'done')])
  await g.apply([{
    entity: { eid: ids.f },
    session: {},
    fork: { from: 'e1' },
  }])
  await appendEntry(g, ids.f, 'build it, then fork the follow-up')
  await rest(g, ids.f, {
    model,
    tools: [echo, shout, ...sessionTools(g)],
    mint,
  })
  let said = (await transcript(g, ids.f)).map((b) => textOf(b) ?? '').join('\n')
  assertEquals(
    said.includes('fork is not held in this turn: you are a fork'),
    true,
  )
  assertEquals(said.includes('There is no tool called fork'), false)
})

test('a provider that keeps nothing replays the whole transcript', async () => {
  let g = world()
  let { model, asked } = scripted(
    [calls(['c1', 'hi']), says('r2', 'done')],
    false,
  )
  await rest(g, ids.s, { model, tools: [echo], mint })
  assertEquals(asked[1].anchor, undefined)
  assertEquals(asked[1].items.map((i) => i.kind), ['user', 'call', 'result'])
  let ask = (await transcript(g, ids.s)).find((b) => kindOf(b) == 'ask')!
  assertEquals(ask.fake, undefined)
})

test('an imported compaction resumes from its summary and later entries', async () => {
  let g = world()
  await g.apply([
    {
      entity: { eid: 'old' },
      entry: { session: ids.s },
      content: { body: 'obsolete detail' },
    },
    {
      entity: { eid: 'summary' },
      entry: { session: ids.s },
      content: { body: 'The plan is to keep the bridge.' },
      checkpoint: {},
    },
    {
      entity: { eid: 'after' },
      entry: { session: ids.s },
      content: { body: 'The bridge must be blue.' },
    },
    {
      entity: { eid: 'continue' },
      entry: { session: ids.s },
      content: { body: 'What is the plan and color?' },
      using: { provider: ids.p, model: ids.m },
    },
  ])
  let { model, asked } = scripted([says('r1', 'Keep the blue bridge.')])
  assertEquals(await rest(g, ids.s, { model, tools: [] }), 'settled')
  assertEquals(asked[0].items, [
    {
      kind: 'instruction',
      text: 'From the checkpoint summarizer:\nThe plan is to keep the bridge.',
    },
    { kind: 'user', text: 'From an unknown sender:\nThe bridge must be blue.' },
    {
      kind: 'user',
      text: 'From an unknown sender:\nWhat is the plan and color?',
    },
  ])
})

test('a checkpoint keeps a call whose result followed an input', async () => {
  let g = world()
  await g.apply([
    {
      entity: { eid: 'old-ask' },
      entry: { session: ids.s, seq: 2 },
      ask: { to: ids.m, through: 'e1' },
    },
    {
      entity: { eid: 'old-call' },
      entry: { session: ids.s, seq: 3 },
      call: { to: ids.t, id: 'c1', args: { text: 'hi' }, source: 'old-ask' },
    },
    {
      entity: { eid: 'between' },
      entry: { session: ids.s, seq: 4 },
      content: { body: 'One more thing.' },
    },
    {
      entity: { eid: 'old-result' },
      entry: { session: ids.s, seq: 5 },
      result: { call: 'old-call' },
      content: { body: 'echo: hi' },
    },
    {
      entity: { eid: 'summary' },
      entry: { session: ids.s, seq: 6 },
      checkpoint: { through: 'old-call', seq: 3 },
      content: { body: 'The user asked to echo hi.' },
    },
  ], { trusted: true })
  let runs = 0
  let { model, asked } = scripted([says('next', 'Done.')], false)
  assertEquals(
    await rest(g, ids.s, {
      model,
      tools: [{ ...echo, run: () => String(runs++) }],
      mint,
    }),
    'settled',
  )
  assertEquals(runs, 0)
  assertEquals(asked[0].items, [
    {
      kind: 'instruction',
      text: 'From the checkpoint summarizer:\nThe user asked to echo hi.',
    },
    { kind: 'call', id: 'c1', name: 'echo', args: '{"text":"hi"}' },
    {
      kind: 'result',
      id: 'c1',
      output: 'From the echo tool (call c1):\necho: hi',
    },
    { kind: 'user', text: 'From an unknown sender:\nOne more thing.' },
  ])
})

test('a long native transcript writes a checkpoint before continuing', async () => {
  let g = world()
  await windowed(g, 260)
  await g.apply([{ entity: { eid: ids.m }, model: { efforts: 'low high' } }])
  await g.apply([{
    entity: { eid: 'later' },
    entry: { session: ids.s },
    content: { body: 'Remember the blue bridge. '.repeat(24) },
  }])
  let { model, asked } = scripted([
    says('summary', 'Keep the blue bridge.'),
    says('reply', 'Remembered.'),
  ], false)
  assertEquals(
    await rest(g, ids.s, {
      model,
      tools: [],
      compactAt: 0.5,
      compactModel: { model, name: 'fake-1' },
    }),
    'settled',
  )
  let entries = await transcript(g, ids.s)
  let mark = entries.find((b) => b.checkpoint)!
  assertEquals((mark.checkpoint as Comp).through, 'later')
  assertEquals((mark.checkpoint as Comp).seq, 2)
  assertEquals(asked.length, 2)
  // A reasoning summarizer is held to its lowest effort, never to a cap its
  // reasoning could spend.
  assertEquals([asked[0].effort, asked[0].tokens], ['low', undefined])
  assertEquals(asked[1].items, [{
    kind: 'instruction',
    text: 'From the checkpoint summarizer:\nKeep the blue bridge.',
  }])
  await g.apply([
    { entity: { eid: 'later' }, $delete: true },
    {
      entity: { eid: 'again' },
      entry: { session: ids.s },
      content: { body: 'Say it again.' },
      using: { provider: ids.p, model: ids.m },
    },
  ])
  let resumed = scripted([says('next', 'Remembered.')], false)
  assertEquals(
    await rest(g, ids.s, {
      model: resumed.model,
      tools: [],
    }),
    'settled',
  )
  assertEquals(resumed.asked[0].items[0], {
    kind: 'instruction',
    text: 'From the checkpoint summarizer:\nKeep the blue bridge.',
  })
})

// A provider that counts what it was sent, about four characters a token,
// the way a provider reports `usage.input_tokens`.
let counting = (reply: (req: Request) => Reply) => {
  let asked: Request[] = []
  let model: Model = (req: Request) => {
    asked.push(req)
    let sent = JSON.stringify([req.instructions, req.tools, req.items])
    return Promise.resolve({
      ...reply(req),
      usage: { input_tokens: Math.ceil(sent.length / 4) },
    })
  }
  return { model, asked }
}

test('a transcript compacts where its window fits beside the reply, or at its row’s compact_at', async () => {
  // Whether a transcript of about `tokens` (four characters a token) is
  // summarized under a 100k window whose model replies with up to 20k.
  let summarized = async (tokens: number, row: Record<string, number> = {}) => {
    let g = world()
    await g.apply([{
      entity: { eid: ids.m },
      model: { context: 100_000, output: 20_000, ...row },
    }])
    let summarizer = counting(() => says('sum', 'The story so far.'))
    await appendEntry(g, ids.s, 'x'.repeat(tokens * 4))
    await rest(g, ids.s, {
      model: counting(() => says('r', 'ok')).model,
      tools: [],
      mint,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    })
    return summarizer.asked.length > 0
  }
  // 100k less the reply and a margin is 75,904.
  assertEquals(await summarized(70_000), false)
  assertEquals(await summarized(80_000), true)
  assertEquals(await summarized(40_000, { compact_at: 50_000 }), false)
  assertEquals(await summarized(60_000, { compact_at: 50_000 }), true)
})

test('a step of two messages fills the context its last one held, not their sum', async () => {
  let g = world()
  await g.apply([{
    entity: { eid: ids.m },
    model: { context: 100_000, compact_at: 50_000 },
  }])
  let summarizer = counting(() => says('sum', 'The story so far.'))
  let { model, asked } = scripted([
    {
      ...calls(['c1', 'hi']),
      usage: {
        input_tokens: 80_000,
        output_tokens: 300,
        context_tokens: 40_200,
      },
    },
    says('r2', 'done'),
  ])
  await rest(g, ids.s, {
    model,
    tools: [echo],
    mint,
    compactModel: { model: summarizer.model, name: 'fake-1' },
  })
  assertEquals(summarizer.asked.length, 0)
  assertStringIncludes(metered(asked[1])[0], 'held 40,200 of a 100,000-token')
})

test('while warm, a summary follows once as many long requests were made as make it pay', async () => {
  // Every rate doubles over 30,000 tokens, so from 40,000 a summary, its own
  // reading included, pays after 2 requests.
  let rate = (n: number) => ({ input: n, cached: n, cache_write: n, output: n })
  let summaries = async (used: number[]) => {
    let g = world()
    await g.apply([{
      entity: { eid: ids.m },
      model: { context: 1_000_000 },
      price: { ...rate(0.1), long: { above: 30_000, ...rate(0.2) } },
    }])
    let summarizer = counting(() => says('sum', 'The story so far.'))
    let { model } = scripted([
      ...used.map((input_tokens, i) => ({
        ...calls([`c${i}`, 'hi']),
        usage: { input_tokens },
      })),
      says('end', 'done'),
    ], false)
    await rest(g, ids.s, {
      model,
      tools: [echo],
      mint,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    })
    return summarizer.asked.length
  }
  assertEquals(await summaries([20_000, 20_000]), 0)
  assertEquals(await summaries([20_000, 40_000]), 0)
  assertEquals(await summaries([40_000, 40_000]), 1)
})

test('a summary leaves the newest lines as they were', async () => {
  let g = world()
  await g.apply([{
    entity: { eid: ids.m },
    model: { context: 100_000, compact_at: 50_000 },
  }])
  let summarizer = counting(() => says('sum', 'The story so far.'))
  await appendEntry(g, ids.s, 'old ' + 'x'.repeat(240_000))
  for (let n = 0; n < 30; n++) await appendEntry(g, ids.s, `${n} words`)
  assertEquals(
    await rest(g, ids.s, {
      model: counting(() => says('r', 'ok')).model,
      tools: [],
      mint,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    }),
    'settled',
  )
  assertEquals(summarizer.asked.length, 1)
  let entries = await transcript(g, ids.s)
  let mark = entries.find((b) => b.checkpoint)!
  let through = seqOf(
    entries.find((b) => b.entity.eid == (mark.checkpoint as Comp).through)!,
  )
  let kept = entries.filter((b) =>
    kindOf(b) == 'input' && !b.checkpoint && seqOf(b) > through
  )
  assertEquals(kept.map(textOf).map((t) => t.split(' ')[0]), [
    ...Array.from({ length: KEEP }, (_, i) => String(30 - KEEP + i)),
  ])
})

test('context fitting includes instructions, schemas, turn context and attachments', async () => {
  let g = world()
  let window = 10_000
  await windowed(g, window)
  let older = 'old attachment'
  await appendEntry(g, ids.s, older)
  await appendEntry(g, ids.s, 'Keep this latest instruction.')
  let summarize = scripted([says('summary', 'Earlier work.')], false)
  let asked: Request[] = []
  let instructions = 'Persona '.repeat(1000)
  let tool = { ...echo, description: 'Tool schema '.repeat(750) }
  let besides = 'Recent facts '.repeat(750)
  let data = new Uint8Array(32_000)
  assertEquals(
    await rest(g, ids.s, {
      model: (req) => {
        asked.push(req)
        let text = JSON.stringify([
          req.instructions,
          req.tools,
          req.items,
          req.turnContext,
        ], (key, value) => key == 'bytes' ? undefined : value)
        let attachments = req.items.filter((i) => i.kind == 'document')
          .reduce((n, item) => n + item.bytes.length / 4, 0)
        if (text.length / 4 + attachments > window * 0.9) throw lengthError()
        return Promise.resolve(says('r', 'Fits.'))
      },
      tools: [tool],
      mint,
      requestInstructions: () => Promise.resolve({ instructions }),
      turnItems: () =>
        Promise.resolve([{ kind: 'instruction', text: besides }]),
      contextItems: (entries) =>
        Promise.resolve(
          new Map<string, Item[]>(
            entries.filter((b) => textOf(b) == older).map((
              b,
            ) => [b.entity.eid, [
              {
                kind: 'document',
                label: 'notes.pdf',
                mediaType: 'application/pdf',
                bytes: data,
              },
            ]]),
          ),
        ),
      compactModel: { model: summarize.model, name: 'fake-1' },
    }),
    'settled',
  )
  assertEquals(summarize.asked.length, 1)
  assertEquals(asked.length, 1)
  assertEquals(asked[0].instructions, instructions)
  assertEquals(
    asked[0].tools.some((t) => t.description == tool.description),
    true,
  )
  assertEquals(
    asked[0].turnContext?.some((i) => 'text' in i && i.text.includes(besides)),
    true,
  )
})

test('a step withdrawn while it summarizes writes and reports nothing, and the next step summarizes', async () => {
  let g = world()
  await windowed(g, 100_000)
  await appendEntry(g, ids.s, 'x'.repeat(240_000))
  // The step's signal aborts mid-summary, as a Stop does; the provider
  // throws its reason, as a request relaying the signal does.
  let stop = new AbortController()
  let reported: string[] = []
  let deps = {
    model: counting(() => says('r', 'ok')).model,
    tools: [],
    mint,
    report: (e: unknown, _: string, phase: string) =>
      reported.push(`${phase}: ${e}`),
  }
  let before = await kinds(g, ids.s)
  await react(g, ids.s, {
    ...deps,
    signal: stop.signal,
    compactAt: 0.5,
    compactModel: {
      model: () => {
        stop.abort()
        return Promise.reject(stop.signal.reason)
      },
      name: 'fake-1',
    },
  })
  assertEquals(await kinds(g, ids.s), before)
  assertEquals(reported, [])
  let summarizer = counting(() => says('sum', 'The story so far.'))
  assertEquals(
    await rest(g, ids.s, {
      ...deps,
      compactAt: 0.5,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    }),
    'settled',
  )
  assertEquals(summarizer.asked.length, 1)
})

test('a heavy fixed part makes a cut summarize the newest asks, not only the oldest line', async () => {
  let g = world()
  await windowed(g, 100_000)
  // About 35k tokens of tools every request carries, beside 20k of lines:
  // over half the window, though the lines alone fit half its limit.
  await g.apply([{
    entity: { eid: toolEid('manual') },
    tool: { name: 'manual', description: 'm'.repeat(140_000) },
  }])
  let manual = {
    name: 'manual',
    description: 'm'.repeat(140_000),
    parameters: { type: 'object', properties: {} },
    run: () => 'read',
  }
  await appendEntry(g, ids.s, 'Just checking that you are still connected.')
  await appendEntry(
    g,
    ids.s,
    'Add a logo to the wedding app. ' + 'w'.repeat(80_000),
  )
  let summarizer = counting(() => says('sum', 'Adding a logo.'))
  assertEquals(
    await rest(g, ids.s, {
      model: counting(() => says('r', 'ok')).model,
      tools: [manual],
      mint,
      compactAt: 0.5,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    }),
    'settled',
  )
  assertEquals(summarizer.asked.length, 1)
  assertEquals(
    JSON.stringify(summarizer.asked[0].items).includes('Add a logo'),
    true,
  )
})

test('a transcript of huge tool results is not compacted again on the next steps', async () => {
  let g = world()
  let window = 40_000
  await windowed(g, window)
  await g.apply([{
    entity: { eid: toolEid('dump') },
    tool: { name: 'dump', description: 'a lot' },
  }])
  let dump = {
    name: 'dump',
    description: 'a lot',
    parameters: { type: 'object', properties: {} },
    run: () => 'z'.repeat(28_000),
  }
  let n = 0
  let worker = counting(() =>
    ++n > 16 ? says('done', 'done') : {
      id: `r${n}`,
      model: 'fake-1',
      items: [{ kind: 'call', id: `c${n}`, name: 'dump', args: '{}' }],
    }
  )
  let summarizer = counting(() => says('sum', 'Dumped a lot.'))
  assertEquals(
    await rest(g, ids.s, {
      model: worker.model,
      tools: [dump],
      mint,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    }),
    'settled',
  )
  // The asks between one checkpoint and the next.
  let gaps: number[] = [], asks = -1
  for (let b of await transcript(g, ids.s)) {
    if (b.checkpoint) {
      if (asks >= 0) gaps.push(asks)
      asks = 0
    } else if (kindOf(b) == 'ask' && asks >= 0) asks++
  }
  assertEquals(gaps.length > 0, true)
  assertEquals(gaps.filter((n) => n < GAP), [])
  assertEquals(summarizer.asked.length > 1, true)
  assertEquals(new Set(summarizer.asked.map((r) => r.conversation)).size, 1)
  let sent = worker.asked.map((req) =>
    JSON.stringify([req.instructions, req.tools, req.items]).length / 4
  )
  assertEquals(sent.filter((n) => n > window), [])
})

// A hand-set window above a provider's enforced ceiling. The existing
// checkpoint is younger than GAP: a length refusal must bypass that guard.
let overflowing = async () => {
  let g = world()
  await windowed(g, 1_000_000)
  await g.apply([{
    entity: { eid: 'old-summary' },
    entry: { session: ids.s },
    checkpoint: { through: 'e1', seq: 1 },
    notice: {},
    content: { body: 'Old summary.' },
  }])
  await appendEntry(g, ids.s, 'x'.repeat(60_000))
  return g
}
let lengthError = () =>
  new ModelError(
    'context_length_exceeded',
    "This model's maximum context length is 10,000 tokens. " +
      'Your request contains 15,000 tokens.',
    undefined,
    { body: '{"error":{"code":"context_length_exceeded"}}' },
  )

// An ask names the instructions it sent by their sha, kept once however
// many asks send them; an input's own instructions are in force until another
// input selects others, through the asks that named them.
test('asks name the instructions they sent, each text kept once', async () => {
  let g = world()
  let { model, asked } = scripted([
    says('r1', 'One.'),
    says('r2', 'Two.'),
    says('r3', 'Three.'),
    says('r4', 'Four.'),
  ], false)
  let deps = { model, tools: [], mint, instructions: 'The stable persona.' }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  await appendEntry(g, ids.s, 'again')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  await g.apply([{
    entity: { eid: 'chosen' },
    entry: { session: ids.s },
    content: { body: 'now differently' },
    sending: { instructions: 'Chosen.' },
  }])
  assertEquals(await rest(g, ids.s, deps), 'settled')
  await appendEntry(g, ids.s, 'and on')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(asked.map((r) => r.instructions), [
    'The stable persona.',
    'The stable persona.',
    'Chosen.',
    'Chosen.',
  ])
  let asks = (await transcript(g, ids.s)).filter((b) => b.ask)
  assertEquals(
    asks.map((b) => b.sending),
    ['The stable persona.', 'The stable persona.', 'Chosen.', 'Chosen.']
      .map((text) => ({ told: sha256(text) })),
  )
  assertEquals(
    (await g.read('.told&.fields=told.instructions')).map((b) =>
      (b.told as Comp).instructions
    ).sort(),
    ['Chosen.', 'The stable persona.'],
  )
})

test('a length refusal bypasses GAP, compacts deeply and retries once', async () => {
  let g = await overflowing()
  let asked: Request[] = []
  let model: Model = (req) => {
    asked.push(req)
    if (JSON.stringify(req.items).length / 4 > 10_000) throw lengthError()
    return Promise.resolve(says('ok', 'It fits.'))
  }
  let summarizer = scripted([says('sum', 'Short summary.')], false)
  let deps = {
    model,
    tools: [echo],
    mint,
    instructions: 'The stable persona.',
    compactAt: 0.5,
    compactModel: { model: summarizer.model, name: 'fake-1' },
  }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(asked.length, 2)
  assertEquals(summarizer.asked.length, 1)
  assertEquals(asked[1].items, [{
    kind: 'instruction',
    text: 'From the checkpoint summarizer:\nShort summary.',
  }])
  assertEquals(asked[1].instructions, asked[0].instructions)
  assertEquals(asked[1].tools, asked[0].tools)
  assertEquals(asked[1].conversation, asked[0].conversation)
  let row = (await g.get([ids.m]))[0].model as Comp
  assertEquals(row.context, 1_000_000)
  assertEquals(row.enforced, 10_000)
  // The enforced ceiling is used on later turns, not only on this retry.
  for (let i = 0; i < GAP; i++) {
    await appendEntry(g, ids.s, 'small')
    assertEquals(await rest(g, ids.s, deps), 'settled')
  }
  summarizer.model = scripted([says('sum2', 'Later summary.')], false).model
  deps.compactModel.model = summarizer.model
  await appendEntry(g, ids.s, 'y'.repeat(24_000))
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(asked.length, 2 + GAP + 1)
  assertEquals(asked.at(-1)!.items, [{
    kind: 'instruction',
    text: 'From the checkpoint summarizer:\nLater summary.',
  }])
})

test('a second length refusal fails visibly in the provider’s words', async () => {
  let g = await overflowing()
  let calls = 0
  let model: Model = () => {
    calls++
    throw lengthError()
  }
  let summarizer = scripted([says('sum', 'Short summary.')], false)
  let deps = {
    model,
    tools: [],
    mint,
    compactModel: { model: summarizer.model, name: 'fake-1' },
  }
  assertEquals(await rest(g, ids.s, deps), 'failed')
  assertEquals(calls, 2)
  assertEquals(summarizer.asked.length, 1)
  let entries = await transcript(g, ids.s)
  assertEquals(textOf(entries.at(-1)!), lengthError().message)
  assertEquals(
    (entries.at(-1)!.refusal as Comp).code,
    'context_length_exceeded',
  )
  assertEquals(
    (entries.at(-1)!.response as Comp).body,
    lengthError().response!.body,
  )
  await react(g, ids.s, deps)
  assertEquals(calls, 2)
})

test('a provider’s equivalent length message with no ceiling also recovers', async () => {
  let g = await overflowing()
  let asks = 0
  let model: Model = () => {
    if (++asks == 1) {
      throw new ModelError('invalid_request_error', 'Prompt is too long')
    }
    return Promise.resolve(says('ok', 'Recovered.'))
  }
  assertEquals(
    await rest(g, ids.s, {
      model,
      tools: [],
      mint,
      compactModel: {
        model: scripted([says('sum', 'Short summary.')], false).model,
        name: 'fake-1',
      },
    }),
    'settled',
  )
  assertEquals(asks, 2)
  assertEquals(((await g.get([ids.m]))[0].model as Comp).enforced, undefined)
})

test('compaction restores admitted persona, skills and claimed tasks verbatim', async () => {
  let g = world()
  await windowed(g, 30_000)
  let persona = 'Persona: build small composable parts.'
  let skill = 'Skill: use graph patches, never driver SQL.'
  let title = 'Keep the owner’s draft'
  let body = 'Never lose it, even across interfaces.'
  await g.apply([
    {
      entity: { eid: 'persona' },
      entry: { session: ids.s },
      prompt: { source: 'persona:common', scope: 'shared' },
      content: { body: persona },
    },
    {
      entity: { eid: 'skill' },
      entry: { session: ids.s },
      prompt: { source: 'skill:effects-and-rules', scope: 'local' },
      content: { body: skill },
    },
    {
      entity: { eid: 'held-task' },
      task: {},
      doc: { title, body },
      claim: { session: ids.s },
    },
    {
      entity: { eid: 'other-task' },
      task: {},
      doc: { title: 'Somebody else’s work', body: 'Not this session.' },
      claim: { session: ids.f },
    },
    { entity: { eid: ids.f }, session: { id: 'other' } },
  ])
  await appendEntry(g, ids.s, title + '\n\n' + body)
  await appendEntry(
    g,
    ids.s,
    'Progress: the draft is synced. ' + 'x'.repeat(100_000),
  )
  let summary = 'The draft is synced; check offline recovery next.'
  let summarizer = scripted([says('sum', summary)], false)
  let worker = scripted([says('ok', 'Ready.')], false)
  let deps = {
    model: worker.model,
    tools: [],
    mint,
    compactAt: 0.5,
    compactModel: { model: summarizer.model, name: 'fake-1' },
  }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  let compacted = JSON.stringify(summarizer.asked[0].items)
  assertEquals(compacted.includes(persona), false)
  assertEquals(compacted.includes(skill), false)
  assertEquals(compacted.includes(body), false)
  assertEquals(compacted.includes('Progress: the draft is synced.'), true)
  assertEquals(worker.asked[0].items, [
    { kind: 'instruction', text: 'From the system:\n' + persona },
    { kind: 'instruction', text: 'From the system:\n' + skill },
    {
      kind: 'instruction',
      text:
        'From the system (claimed task specification):\nClaimed task held-task\n' +
        title + '\n\n' + body,
    },
    {
      kind: 'instruction',
      text: 'From the checkpoint summarizer:\n' + summary,
    },
  ])
  // Two cuts still keep the original instruction text, not its summary.
  for (let i = 0; i < GAP; i++) {
    worker = scripted([says('r' + i, 'Ready.')], false)
    deps.model = worker.model
    await appendEntry(g, ids.s, 'Continue.')
    assertEquals(await rest(g, ids.s, deps), 'settled')
  }
  await g.apply([{
    entity: { eid: 'held-task' },
    doc: { body: 'Updated task: preserve edits while offline.' },
  }])
  let second = scripted([says('sum2', 'Offline recovery remains.')], false)
  deps.compactModel.model = second.model
  let next = scripted([says('next', 'Ready.')], false)
  deps.model = next.model
  await appendEntry(g, ids.s, 'y'.repeat(100_000))
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(JSON.stringify(second.asked[0].items).includes(persona), false)
  assertEquals(JSON.stringify(second.asked[0].items).includes(skill), false)
  assertEquals(JSON.stringify(second.asked[0].items).includes(body), false)
  assertEquals(next.asked[0].items.slice(0, 4), [
    { kind: 'instruction', text: 'From the system:\n' + persona },
    { kind: 'instruction', text: 'From the system:\n' + skill },
    {
      kind: 'instruction',
      text:
        'From the system (claimed task specification):\nClaimed task held-task\n' +
        title +
        '\n\nUpdated task: preserve edits while offline.',
    },
    {
      kind: 'instruction',
      text: 'From the checkpoint summarizer:\nOffline recovery remains.',
    },
  ])
  // A release appends a correction without changing the frozen prefix.
  await g.apply([{ entity: { eid: 'held-task' }, claim: null }])
  let released = scripted([says('released', 'Ready.')], false)
  deps.model = released.model
  await appendEntry(g, ids.s, 'Continue without that task.')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(
    JSON.stringify(released.asked[0].items).includes('Released task held-task'),
    true,
  )
})

test('task edits and claim changes append context without rewriting the checkpoint prefix', async () => {
  for (let kept of [false, true]) {
    let g = world()
    await windowed(g, 100_000)
    await g.apply([
      {
        entity: { eid: 'held' },
        task: {},
        doc: { title: 'Draft', body: 'Old spec.' },
        claim: { session: ids.s },
      },
      {
        entity: { eid: 'summary' },
        entry: { session: ids.s },
        notice: {},
        checkpoint: {
          through: 'e1',
          seq: 1,
          tasks: { held: { title: 'Draft', body: 'Old spec.' } },
        },
        content: { body: 'History summary.' },
      },
    ])
    await appendEntry(g, ids.s, 'Continue.')
    let worker = scripted([
      says('one', 'Ready.'),
      says('two', 'Ready.'),
      says('three', 'Ready.'),
      says('four', 'Ready.'),
    ], kept)
    let summarizer = scripted([], false)
    let deps = {
      model: worker.model,
      tools: [],
      mint,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    }
    assertEquals(await rest(g, ids.s, deps), 'settled')
    let first = JSON.stringify(worker.asked[0].items)
    await g.apply([{ entity: { eid: 'held' }, doc: { body: 'New spec.' } }])
    await appendEntry(g, ids.s, 'Apply my changes.')
    assertEquals(await rest(g, ids.s, deps), 'settled')
    assertEquals(
      JSON.stringify(worker.asked[1].items).includes('New spec.'),
      true,
    )
    if (kept) {
      assertEquals(worker.asked[1].anchor, 'one')
      assertEquals(
        JSON.stringify(worker.asked[1].items).includes('Old spec.'),
        false,
      )
    } else {
      assertEquals(JSON.stringify(worker.asked[1].items.slice(0, 3)), first)
    }
    await g.apply([
      { entity: { eid: 'held' }, claim: null },
      {
        entity: { eid: 'new-held' },
        task: {},
        doc: { body: 'New claim.' },
        claim: { session: ids.s },
      },
    ])
    await appendEntry(g, ids.s, 'Move on.')
    assertEquals(await rest(g, ids.s, deps), 'settled')
    let sent = JSON.stringify(worker.asked[2].items)
    assertEquals(sent.includes('Released task held'), true)
    assertEquals(sent.includes('New claim.'), true)
    if (!kept) {
      assertEquals(JSON.stringify(worker.asked[2].items.slice(0, 3)), first)
    }
    let entries = await transcript(g, ids.s)
    let mark = entries.find((b) => b.entity.eid == 'summary')!
    assertEquals((mark.checkpoint as Comp).tasks, {
      held: { title: 'Draft', body: 'Old spec.' },
    })
    assertEquals(entries.filter((b) => b.task_context).length, 2)
    // Restarting the runner/another ordinary turn doesn't append duplicate notices.
    await appendEntry(g, ids.s, 'Continue again.')
    assertEquals(await rest(g, ids.s, { ...deps }), 'settled')
    assertEquals(
      (await transcript(g, ids.s)).filter((b) => b.task_context).length,
      2,
    )
    assertEquals(summarizer.asked.length, 0)
  }
})

test('ordinary turns keep the admitted prefix byte-stable without a summary call', async () => {
  let g = world()
  await windowed(g, 100_000)
  await g.apply([{
    entity: { eid: 'persona' },
    entry: { session: ids.s },
    prompt: { source: 'persona:common' },
    content: { body: 'Verbatim persona.' },
  }])
  let worker = scripted([says('one', 'Ready.'), says('two', 'Ready.')], false)
  let summarizer = scripted([], false)
  let deps = {
    model: worker.model,
    tools: [],
    mint,
    compactModel: { model: summarizer.model, name: 'fake-1' },
  }
  assertEquals(await rest(g, ids.s, deps), 'settled')
  let prefix = JSON.stringify(worker.asked[0].items)
  await appendEntry(g, ids.s, 'Continue.')
  assertEquals(await rest(g, ids.s, deps), 'settled')
  assertEquals(JSON.stringify(worker.asked[1].items.slice(0, 2)), prefix)
  assertEquals(summarizer.asked.length, 0)
})

test('a forced overflow cut also restores admitted context above the summary', async () => {
  let g = await overflowing()
  await g.apply([{
    entity: { eid: 'persona' },
    entry: { session: ids.s },
    prompt: { source: 'persona:common' },
    content: { body: 'Keep me verbatim.' },
  }])
  let requests: Request[] = []
  let model: Model = (req) => {
    requests.push(req)
    if (requests.length == 1) throw lengthError()
    return Promise.resolve(says('ok', 'Ready.'))
  }
  let summarizer = scripted([says('sum', 'Short summary.')], false)
  assertEquals(
    await rest(g, ids.s, {
      model,
      tools: [],
      mint,
      compactModel: { model: summarizer.model, name: 'fake-1' },
    }),
    'settled',
  )
  assertEquals(
    JSON.stringify(summarizer.asked[0].items).includes('Keep me verbatim.'),
    false,
  )
  assertEquals(requests[1].items, [
    { kind: 'instruction', text: 'From the system:\nKeep me verbatim.' },
    {
      kind: 'instruction',
      text: 'From the checkpoint summarizer:\nShort summary.',
    },
  ])
})

test('media transcripts compact only through a text model without persona instructions', async () => {
  let g = world()
  await windowed(g, 200)
  let media = scripted([says('media', 'Audio ready.')], false)
  let text = scripted([says('summary', 'Remember the blue bridge.')], false)
  let persona = 'PRIVATE PERSONA: never forward this'
  await g.apply([
    {
      entity: { eid: 'later' },
      entry: { session: ids.s },
      content: { body: 'Remember the blue bridge. '.repeat(20) },
    },
    { entity: { eid: 'e1' }, sending: { instructions: persona } },
  ])
  assertEquals(
    await rest(g, ids.s, {
      model: media.model,
      tools: [],
      compactModel: { model: text.model, name: 'text-only' },
    }),
    'settled',
  )
  assertEquals(text.asked.length, 1)
  assertEquals(text.asked[0].model, 'text-only')
  assertEquals(text.asked[0].instructions?.includes(persona), false)
  assertEquals(text.asked[0].tools, [])
  assertEquals(media.asked.length, 1)
  assertEquals(media.asked[0].instructions?.includes(persona), true)
  assertEquals((await transcript(g, ids.s)).some((b) => !!b.checkpoint), true)
})

test('an over-budget media transcript without a summarizer never asks for a summary', async () => {
  let g = world()
  await windowed(g, 200)
  let media = scripted([says('media', 'Audio ready.')], false)
  await g.apply([{
    entity: { eid: 'later' },
    entry: { session: ids.s },
    content: { body: 'Remember the blue bridge. '.repeat(20) },
  }])
  assertEquals(
    await rest(g, ids.s, {
      model: media.model,
      tools: [],
    }),
    'settled',
  )
  assertEquals(media.asked.length, 1)
  assertEquals(
    media.asked[0].instructions?.includes('Summarize this transcript') ?? false,
    false,
  )
  assertEquals((await transcript(g, ids.s)).some((b) => !!b.checkpoint), false)
})

test('no model is a deliberate refusal and does not keep the runner pending', async () => {
  let g = world()
  await g.apply([{ entity: { eid: ids.m }, $delete: true }])
  let { model, asked } = scripted([])
  await react(g, ids.s, { model, tools: [], mint })
  let entries = await transcript(g, ids.s)
  assertEquals(entries.map(kindOf), ['input', 'refusal'])
  assertEquals(entries.at(-1)?.refusal, { code: 'no_model' })
  assertEquals(statusOf(entries), 'failed')
  assertEquals(asked.length, 0)
})

test('a refused model ask ends without another provider call', async () => {
  let g = world()
  let { model, asked } = scripted([])
  let deps = { model, tools: [echo], mint }
  assertEquals(await rest(g, ids.s, deps), 'failed')
  assertEquals(asked.length, 1)
  assertEquals(await kinds(g, ids.s), [
    'input',
    'ask',
    'refusal',
  ])
})

test('input arriving during a provider refusal remains pending for another ask', async () => {
  let g = world()
  let model: Model = async () => {
    await appendEntry(g, ids.s, 'and one more thing')
    throw new ModelError('http_400', 'invalid request')
  }
  let step = await react(g, ids.s, { model, tools: [], mint })
  assertEquals(step.status, 'pending')
  let entries = await transcript(g, ids.s)
  assertEquals(entries.map(kindOf), ['input', 'ask', 'input', 'refusal'])
  assertEquals(entries.at(-1)?.output, { source: entries[1].entity.eid })
})

test('an audio provider refusal keeps its cause and makes one ask', async () => {
  let g = world(), calls = 0
  await g.apply([{
    entity: { eid: ids.m },
    model: { modalities: ['audio'] },
  }])
  let model: Model = () => {
    calls++
    throw new ModelError('http_400', 'OpenRouter speech request failed (400)')
  }
  assertEquals(await rest(g, ids.s, { model, tools: [], mint }), 'failed')
  let entries = await transcript(g, ids.s)
  assertEquals(calls, 1)
  assertEquals(entries.map(kindOf), ['input', 'ask', 'refusal'])
  assertEquals((entries.at(-1)?.refusal as Comp).code, 'http_400')
  assertEquals(
    textOf(entries.at(-1)!),
    'OpenRouter speech request failed (400)',
  )
})

test('a retryable audio failure never resends an ambiguous request', async () => {
  let g = world(), calls = 0
  await g.apply([{
    entity: { eid: ids.m },
    model: { modalities: ['audio'] },
  }])
  let model: Model = () => {
    calls++
    throw new ModelError('http_503', 'provider unavailable', { after: 0 })
  }
  assertEquals(await rest(g, ids.s, { model, tools: [], mint }), 'failed')
  assertEquals(calls, 1)
  assertEquals(await kinds(g, ids.s), ['input', 'ask', 'output'])
})

// A failing model, counting its calls.
let failing = (error: () => ModelError) => {
  let seen = { calls: 0 }
  let model: Model = () => {
    seen.calls++
    return Promise.reject(error())
  }
  return { model, seen }
}

// The ask and outcome line a failed turn leaves: its attempt state, and the
// refusal or interruption code and prose.
let outcome = async (g: Graph) => {
  let [ask, error] = (await transcript(g, ids.s)).slice(-2)
  return [
    (ask.attempt as Comp | undefined)?.state,
    ((error.refusal ?? ask.interrupted) as Comp).code,
    textOf(error),
  ]
}

test('outside the pool, a failure that may pass stands at once as an interruption, in the provider’s words', async () => {
  let response = { body: '{"type":"response.failed"}' }
  for (
    let error of [
      () => new ModelError('transport', 'connection reset'),
      () => new ModelError('http_503', 'provider unavailable', { after: 0 }),
      () =>
        new ModelError('unknown', 'responses: failed — unknown', {}, response),
    ]
  ) {
    for (let streaming of [false, true]) {
      let g = world()
      let { model, seen } = failing(error)
      let deps = { model, tools: [], streaming, mint }
      // Nobody here would ask again: the request stands interrupted, for a
      // person to continue from.
      assertEquals(await rest(g, ids.s, deps), 'failed')
      assertEquals(seen.calls, 1)
      assertEquals(await outcome(g), [
        'interrupted',
        error().code,
        'Response interrupted: ' + String(error()),
      ])
      let line = (await transcript(g, ids.s)).at(-1)!
      assertEquals(line.response, error().response)
    }
  }
})

test('a graded step with no subscription room waits in the pool, and refuses outside it', async () => {
  let g = world()
  await g.apply([{
    entity: { eid: 'e1' },
    using: { provider: null, model: null, effort: null, grade: 'mid' },
  }])
  let why = 'No subscription has verified room.'
  let waits: unknown[] = []
  let deps: Deps = {
    model: scripted([]).model,
    tools: [],
    mint,
    account: () => Promise.resolve({ spent: why }),
  }
  let attempt = {
    last: () => true,
    progressed: () => Promise.resolve(),
    defer: (ms: number, reason?: string) =>
      Promise.resolve(void waits.push([ms, reason])),
  }
  assertEquals((await react(g, ids.s, { ...deps, attempt })).did, 'nothing')
  assertEquals(waits, [[ROOM_WAIT, why]])
  assertEquals(await kinds(g, ids.s), ['input'])
  await react(g, ids.s, deps)
  let last = (await transcript(g, ids.s)).at(-1)!
  assertEquals([last.refusal, textOf(last)], [
    { code: 'subscription_capacity' },
    why,
  ])
})

test('a step whose plan is spent, with no other to move on to, waits in the pool instead of failing', async () => {
  let g = world()
  let why = 'No eligible account has plan capacity.'
  let waits: unknown[] = []
  let { model, asked } = scripted([])
  let attempt = {
    last: () => true,
    progressed: () => Promise.resolve(),
    defer: (ms: number, reason?: string) =>
      Promise.resolve(void waits.push([ms, reason])),
  }
  let step = await react(g, ids.s, {
    model,
    tools: [],
    mint,
    attempt,
    account: (using) => Promise.resolve({ using: using ?? {}, spent: why }),
    onward: () => Promise.resolve(undefined),
  })
  assertEquals(step.did, 'nothing')
  assertEquals(waits, [[ROOM_WAIT, why]])
  assertEquals(asked.length, 0)
  assertEquals(await kinds(g, ids.s), ['input'])
})

test('an ask says why its tier was chosen, then why its account was, and a later ask only its own', async () => {
  let g = world()
  let [first] = await g.get(['e1'], ['using'])
  let { provider, model } = first!.using as Comp
  await g.apply([{
    entity: { eid: 'e1' },
    using: { provider: null, model: null, effort: 'low' },
  }])
  let deps: Deps = {
    model: scripted([says('r1', 'One.'), says('r2', 'Two.')], false).model,
    tools: [],
    mint,
    selectUsing: (using) =>
      Promise.resolve(
        using?.grade ? using : { grade: 'mid', why: 'the default', ...using },
      ),
    account: (using) =>
      Promise.resolve({
        using: { ...using, provider, model, why: 'has room' },
        home: '/h',
      }),
  }
  let whys = async () =>
    (await transcript(g, ids.s)).filter((b) => b.ask)
      .map((b) => (b.using as Comp).why)
  await rest(g, ids.s, deps)
  assertEquals(await whys(), ['the default; has room'])
  await appendEntry(g, ids.s, 'Again.')
  await rest(g, ids.s, deps)
  assertEquals(await whys(), ['the default; has room', 'has room'])
})

test('a wait for something outside stays owed on its last try, files nothing, and one turn answers what came meanwhile', async () => {
  let g = world(), reported: unknown[] = []
  let away = () =>
    new ModelError('stalled', 'machine away', { after: 0, defer: true })
  let deps = {
    model: failing(away).model,
    tools: [],
    mint,
    report: (e: unknown) => void reported.push(e),
    attempt: { last: () => true, progressed: () => Promise.resolve() },
  }
  let error = await react(g, ids.s, deps).catch((e) => e)
  assertEquals(error.retry, { after: 0, defer: true })
  let [ask] = (await transcript(g, ids.s)).filter((b) => b.ask)
  assertEquals(ask.provisional != null, true)
  assertEquals(reported, [])
  for (let i = 0; i < 20; i++) await appendEntry(g, ids.s, `knock ${i}`)
  let { model, asked } = scripted([says('r1', 'all seen')])
  await react(g, ids.s, { ...deps, model })
  assertEquals(asked.length, 1)
  assertEquals(JSON.stringify(asked[0].items).includes('knock 19'), true)
})

test('a provider’s refusal is final and keeps its own code, streamed or not', async () => {
  for (
    let [code, said] of [
      ['http_400', 'invalid request'],
      ['usage_limit_reached', 'The usage limit has been reached'],
    ]
  ) {
    for (let streaming of [false, true]) {
      let g = world()
      let { model, seen } = failing(() => new ModelError(code, said))
      let deps = { model, tools: [], streaming, mint }
      assertEquals(await rest(g, ids.s, deps), 'failed')
      assertEquals(seen.calls, 1)
      assertEquals(await kinds(g, ids.s), ['input', 'ask', 'refusal'])
      assertEquals(await outcome(g), ['completed', code, said])
      let entries = await transcript(g, ids.s)
      assertEquals(entries.at(-1)?.output, { source: entries[1].entity.eid })
      assertEquals(entries.at(-1)?.error, undefined)
    }
  }
})

test('a summary the provider keeps failing ends the transcript, never loops', async () => {
  for (
    let error of [
      () => new ModelError('http_429', 'Rate limit exceeded', { after: 0 }),
      () => new ModelError('usage_limit_reached', 'The usage limit is reached'),
    ]
  ) {
    let g = world()
    await windowed(g, 280)
    await rest(g, ids.s, {
      model: scripted([says('r1', 'hi')]).model,
      tools: [],
    })
    await appendEntry(g, ids.s, 'Remember the blue bridge. '.repeat(50))
    // A summarizer that would answer on its tenth call, if it got one.
    let { model, seen } = failing(error)
    let summarizer: Model = (req) =>
      seen.calls == 9 ? Promise.resolve(says('sum', 'Blue.')) : model(req)
    let deps = {
      model: scripted([says('r2', 'ok')], false).model,
      tools: [],
      mint,
      compactModel: { model: summarizer, name: 'fake-1' },
    }
    assertEquals(await rest(g, ids.s, deps), 'failed')
    // Passing failures use the retry bound; a provider refusal is final.
    let count = error().retry ? 3 : 1
    assertEquals(seen.calls, count)
    assertEquals(
      (await kinds(g, ids.s)).slice(-(count + 1)),
      ['input', ...Array(count).fill(error().retry ? 'ask' : 'refusal')],
    )
    assertEquals((await outcome(g))[1], error().code)
  }
})

test('two tool calls in one reply are both answered before the next ask', async () => {
  let g = world()
  let { model, asked } = scripted([
    calls(['c1', 'a'], ['c2', 'b']),
    says('r2', 'done'),
  ])
  assertEquals(
    await rest(g, ids.s, { model, tools: [echo], mint }),
    'settled',
  )
  assertEquals(
    asked[1].items.filter((i) => i.kind == 'result').map((i) => i.id),
    ['c1', 'c2'],
  )
})

test('a call for a tool this session does not serve is refused, not left open', async () => {
  let g = world()
  let { model, asked } = scripted(
    [calls(['c1', 'hi']), says('r2', 'done')],
    false,
  )
  let heard: [string, string | undefined, string][] = []
  // The tool row is in the graph and the session serves no function for it.
  assertEquals(
    await rest(g, ids.s, {
      model,
      tools: [],
      mint,
      refused: (r, call, tool) => {
        heard.push([r.code, tool, call.entity.eid])
      },
    }),
    'settled',
  )
  let entries = await transcript(g, ids.s)
  // Whoever hears the session's refusals hears this one, with its call and
  // the name the model asked for.
  assertEquals(heard, [[
    'tool',
    'echo',
    entries.find((b) => kindOf(b) == 'call')!.entity.eid,
  ]])
  // The refusal is the call's result, as any expected failure lands — one
  // entry: the model hears it and the transcript goes on.
  assertEquals(entries.map(kindOf), [
    'input',
    'ask',
    'call',
    'result',
    'ask',
    'output',
  ])
  let refused = entries.find((b) => kindOf(b) == 'result')!
  assertEquals(refused.refusal, { code: 'tool' })
  assertEquals(
    (refused.content as Comp).body,
    'There is no tool called echo. The tools you were given are all this session has.',
  )
  // And the model is told of its call by the name it wrote.
  assertEquals(
    asked[1].items.find((item) => item.kind == 'call'),
    { kind: 'call', id: 'c1', name: 'echo', args: '{"text":"hi"}' },
  )
})

test('a reply cut at its output limit never ends the run: its unfinished call is refused, an empty one asked again', async () => {
  let cut = (reply: Reply): Reply => ({ ...reply, cut: true })
  let g = world()
  let { model, asked } = scripted([
    cut({
      ...calls(['c1', 'a']),
      items: [...calls(['c1', 'a']).items, {
        kind: 'call',
        id: 'c2',
        name: 'echo',
        // As far as it was written, whatever that spells: here arguments
        // the tool's schema refuses.
        args: '{"text":5}',
      }],
    }),
    cut({ id: 'r2', model: 'fake-1', items: [] }),
    says('r3', 'done'),
  ])
  assertEquals(await rest(g, ids.s, { model, tools: [echo], mint }), 'settled')
  let entries = await transcript(g, ids.s)
  assertEquals(entries.map(kindOf), [
    'input',
    'ask',
    'call',
    'call',
    'result',
    'result',
    'ask',
    'ask',
    'output',
  ])
  let [ran, refused] = entries.filter((b) => kindOf(b) == 'result')
  assertEquals(ran.refusal, undefined)
  assertEquals([refused.refusal, textOf(refused)], [{ code: 'cut' }, CUT])
  assertEquals((entries[6].interrupted as Comp).code, 'cut')
  assertEquals(asked.length, 3)
  // Each reply cut with nothing in it is asked again, RETRIES in a row at most.
  let { model: quiet, asked: again } = scripted(
    Array.from(
      { length: 5 },
      () => cut({ id: 'r', model: 'fake-1', items: [] }),
    ),
  )
  let h = world()
  assertEquals(
    await rest(h, ids.s, { model: quiet, tools: [echo], mint }),
    'failed',
  )
  assertEquals(again.length, 3)
})

test('a fork must name an entry, a using a model', () => {
  let g = world()
  let bad = (b: Bundle) => {
    try {
      g.apply([b])
      return false
    } catch {
      return true
    }
  }
  assertEquals(
    bad({ entity: { eid: 'z' }, session: { id: 'z' }, fork: { from: ids.m } }),
    true,
  )
  assertEquals(
    bad({
      entity: { eid: 'z2' },
      entry: { session: ids.s, seq: 5 },
      content: { body: 'x' },
      using: { model: ids.t },
    }),
    true,
  )
  assertEquals(
    bad({
      entity: { eid: 'z3' },
      entry: { session: ids.s, seq: 5 },
      content: { body: 'x' },
      using: { model: ids.m },
    }),
    false,
  )
})

test('as `session_run`, the steps run themselves until the transcript settles', async () => {
  let fx = effects(vocab)
  let g = graph({
    storage: ram(vocab, {
      computed: { ...attemptComputed, ...executionComputed },
    }),
    vocab,
    plugins: [sessions(), fx],
  })
  let { model, asked } = scripted([calls(['c1', 'hi']), says('r2', 'done')])
  let steps: string[] = []
  fx.handle(running(g, {
    holder: 'here',
    model,
    tools: [echo],
    mint,
    each: (s) => void steps.push(s.did),
  }))
  await seed(g) // the input entry owes the run
  await fx.idle()
  assertEquals(statusOf(await transcript(g, ids.s)), 'settled')
  assertEquals(asked.length, 2)
  assertEquals(steps.filter((s) => s != 'nothing'), ['asked', 'ran', 'asked'])
})

test('usage is persisted once on its ask, not on output entries', async () => {
  let g = world()
  let usage = {
    input_tokens: 1000,
    cached_tokens: 800,
    output_tokens: 20,
    total_tokens: 1020,
  }
  let { model } = scripted([{ ...says('r1', 'done'), usage }])
  await rest(g, ids.s, { model, tools: [echo], mint })
  let entries = await transcript(g, ids.s)
  assertEquals(entries.filter((b) => b.usage).length, 1)
  assertEquals(entries[1].usage, usage)
  assertEquals(kindOf(entries[1]), 'ask')
})

test('unexpected model failures reach diagnostics, expected model errors do not', async () => {
  let reported: unknown[] = []
  for (
    let error of [
      new Error('defect', { cause: new Error('root') }),
      new ModelError('busy', 'retry'),
    ]
  ) {
    let g = world()
    let step = await react(g, ids.s, {
      model: () => Promise.reject(error),
      tools: [],
      mint,
      report: (e, session, phase) => {
        assertEquals(session, ids.s)
        assertEquals(phase, 'model')
        reported.push(e)
      },
    })
    let exceptions = step.added.filter((b) => b.exception)
    assertEquals(exceptions.length, error instanceof ModelError ? 0 : 1)
    if (!(error instanceof ModelError)) {
      assertEquals(exceptions[0].exception, {
        type: error.name,
        value: error.message,
      })
    }
  }
  assertEquals(reported.length, 1)
})

test('tools a host cannot assemble end the step at once, a defect reported and a refusal said, and nothing is asked', async () => {
  for (
    let [error, reports] of [
      [new Error('Two tools share a name: guide'), 1],
      [new ToolError('model', 'Choose a model'), 0],
    ] as const
  ) {
    let g = world()
    let { model, asked } = scripted([says('r1', 'done')])
    let reported: string[] = []
    let step = await react(g, ids.s, {
      model,
      tools: [],
      mint,
      toolSnapshot: () => Promise.reject(error),
      report: (e, _, phase) => reported.push(`${phase}: ${e}`),
    })
    assertEquals(
      [step.status, asked.length, reported.length, textOf(step.added.at(-1)!)],
      ['failed', 0, reports, reports ? String(error) : error.message],
    )
  }
})

test('provider completion allocates positions after concurrently admitted notices', async () => {
  let g = world()
  let release!: (reply: Reply) => void
  let entered!: () => void
  let started = new Promise<void>((r) => entered = r)
  let pending = react(g, ids.s, {
    tools: [],
    model: () => {
      entered()
      return new Promise<Reply>((r) => release = r)
    },
  })
  await started
  await g.apply([{
    entity: { eid: 'during' },
    entry: { session: ids.s },
    notice: {},
    content: { body: 'followup' },
  }])
  release({
    id: 'response',
    model: 'fake-1',
    items: [{ kind: 'assistant', text: 'done' }],
  })
  await pending
  let all = await transcript(g, ids.s)
  assertEquals(all.map((b) => (b.entry as Comp).seq), [1, 2, 3, 4])
  assertEquals(all[2].entity.eid, 'during')
  assertEquals((all[1].ask as Comp).through, 'e1')
})

test('recovery excludes a stale streamed provider reply', async () => {
  let g = world()
  let releaseOld!: () => void, startedOld!: () => void
  let oldGate = new Promise<void>((done) => releaseOld = done)
  let oldStarted = new Promise<void>((done) => startedOld = done)
  let old = react(g, ids.s, {
    tools: [echo],
    streaming: true,
    mint,
    model: async () => {
      startedOld()
      await oldGate
      return {
        id: 'late',
        model: 'fake-1',
        items: [
          { kind: 'assistant', text: 'late reply' },
          {
            kind: 'call',
            id: 'late-call',
            name: 'echo',
            args: '{"text":"late"}',
          },
        ],
      }
    },
  })
  await oldStarted
  await react(g, ids.s, {
    tools: [],
    streaming: true,
    mint,
    model: () => Promise.reject(new Error('not dispatched')),
  })

  let releaseNew!: () => void, startedNew!: () => void
  let newGate = new Promise<void>((done) => releaseNew = done)
  let newStarted = new Promise<void>((done) => startedNew = done)
  let fresh = react(g, ids.s, {
    tools: [],
    streaming: true,
    mint,
    model: async () => {
      startedNew()
      await newGate
      return says('fresh', 'fresh reply')
    },
  })
  await newStarted
  releaseOld()
  assertEquals((await old).did, 'nothing')
  let midway = await transcript(g, ids.s)
  assertEquals(midway.filter((b) => b.output).length, 0)
  assertEquals(midway.filter((b) => b.call).length, 0)
  assertEquals(midway.filter((b) => b.exception).length, 0)
  assertEquals(
    (midway.filter((b) => b.ask)[0].attempt as Comp).state,
    'interrupted',
  )
  assertEquals(
    (midway.filter((b) => b.ask)[1].attempt as Comp).state,
    'inflight',
  )

  releaseNew()
  await fresh
  let done = await transcript(g, ids.s)
  assertEquals(done.filter((b) => b.output).map(textOf), ['fresh reply'])
  assertEquals(done.filter((b) => b.call).length, 0)
  assertEquals(done.filter((b) => b.exception).length, 0)
})

test('a request cut off by a restart goes on as the same work, and new words after it are new', async () => {
  let g = world()
  let continuing: boolean[] = []
  let started!: () => void, release!: () => void
  let sent = new Promise<void>((done) => started = done)
  let gate = new Promise<void>((done) => release = done)
  let deps = {
    tools: [],
    streaming: true,
    mint,
    account: (using: Comp | undefined, step?: { continuing: boolean }) => {
      continuing.push(!!step?.continuing)
      return Promise.resolve({ using })
    },
  }
  let cut = react(g, ids.s, {
    ...deps,
    model: async () => {
      started()
      await gate
      return says('late', 'late reply')
    },
  })
  await sent
  let { model } = scripted([says('next', 'done'), says('more', 'done again')])
  // One step records the cut, the next asks again.
  await react(g, ids.s, { ...deps, model })
  await react(g, ids.s, { ...deps, model })
  release()
  await cut
  await g.apply([{
    entity: { eid: 'more-words' },
    entry: { session: ids.s },
    content: { body: 'something else' },
  }])
  await react(g, ids.s, { ...deps, model })
  assertEquals(continuing, [false, true, false])
})

test('recovery leaves an interrupted nonstream request for inspection', async () => {
  let g = world(), calls = 0
  let release!: () => void, started!: () => void
  let gate = new Promise<void>((done) => release = done)
  let entered = new Promise<void>((done) => started = done)
  let model: Model = async (req) => {
    calls++
    await req.onSubmit?.()
    started()
    await gate
    return says('late', 'late reply')
  }
  let old = react(g, ids.s, { model, tools: [] })
  await entered
  let [ask] = (await transcript(g, ids.s)).filter((b) => b.ask)
  assertEquals((ask.attempt as Comp).state, 'inflight')
  // The send is on record, for whoever finds the ask cut off.
  assert((await g.get([ask.entity.eid]))[0].submitted)
  await react(g, ids.s, { model, tools: [] })
  release()
  await old
  let entries = await transcript(g, ids.s)
  assertEquals(calls, 1)
  assertEquals(statusOf(entries), 'failed')
  assertEquals(entries.filter((b) => b.output && !b.notice).length, 0)
  assertEquals(
    (entries.find((b) => b.ask)!.interrupted as Comp).code,
    'restart',
  )
})

test('unstarted older calls get results without replay or provider dispatch', async () => {
  let g = world()
  let { model, asked } = scripted([
    calls(['old-one', 'hi'], ['old-two', 'bye']),
    says('next', 'done'),
  ])
  let runs = 0
  let deps = {
    model,
    tools: [{
      ...echo,
      run: () => {
        runs++
        return 'ok'
      },
    }],
  }
  await react(g, ids.s, deps)
  await g.apply([
    {
      entity: { eid: 'new-ask' },
      entry: { session: ids.s },
      ask: { to: ids.m, through: 'e1' },
    },
    {
      entity: { eid: 'new-input' },
      entry: { session: ids.s },
      content: { body: 'continue' },
    },
  ])
  let step = await react(g, ids.s, deps)
  assertEquals(step.did, 'ran')
  assertEquals(step.added.filter((b) => b.result).length, 2)
  assertEquals(step.added.filter((b) => b.interrupted).length, 2)
  assertEquals(runs, 0)
  assertEquals(asked.length, 1)
  let entries = await transcript(g, ids.s)
  assertEquals(entries.filter((b) => b.result).length, 2)
  assertEquals(
    entries.filter((b) => b.call).map((b) => (b.execution as Comp).state),
    ['interrupted', 'interrupted'],
  )
  let resumed = await react(g, ids.s, deps)
  assertEquals(resumed.did, 'asked')
  assertEquals(asked.length, 2)
  assertEquals(
    asked[1].items.filter((i) => i.kind == 'result').length,
    2,
  )
  assertEquals(runs, 0)
})

test('a claimed older call still fails for manual inspection', async () => {
  let g = world()
  let { model, asked } = scripted([
    calls(['unstarted', 'hi'], ['claimed', 'bye']),
  ])
  await react(g, ids.s, { model, tools: [echo] })
  let call = (await transcript(g, ids.s)).find((b) =>
    (b.call as Comp | undefined)?.id == 'claimed'
  )!
  await g.apply([
    { entity: call.entity, execution: { by: ids.s } },
    {
      entity: { eid: 'new-ask' },
      entry: { session: ids.s },
      ask: { to: ids.m, through: 'e1' },
    },
    {
      entity: { eid: 'new-input' },
      entry: { session: ids.s },
      content: { body: 'continue' },
    },
  ])
  let safe = await react(g, ids.s, { model, tools: [echo] })
  assertEquals(safe.did, 'ran')
  assertEquals(safe.added.filter((b) => b.result).length, 1)
  let step = await react(g, ids.s, { model, tools: [echo] })
  assertEquals(step.status, 'failed')
  assertEquals(step.added.some((b) => !!b.exception), true)
  assertEquals((await transcript(g, ids.s)).filter((b) => b.result).length, 1)
  assertEquals(asked.length, 1)
})

test('legacy older calls are recovered even after a newer turn settled', async () => {
  for (let claimed of [false, true]) {
    let g = world()
    let { model, asked } = scripted([calls(['older', 'hi'])])
    await react(g, ids.s, { model, tools: [echo] })
    let call = (await transcript(g, ids.s)).find((b) => b.call)!
    await g.apply([
      ...claimed ? [{ entity: call.entity, execution: { by: ids.s } }] : [],
      {
        entity: { eid: 'newer-ask' },
        entry: { session: ids.s },
        ask: { to: ids.m, through: 'e1' },
        attempt: {},
      },
      {
        entity: { eid: 'newer-output' },
        entry: { session: ids.s },
        output: { source: 'newer-ask' },
        content: { body: 'done' },
      },
    ], { trusted: true })
    assertEquals(statusOf(await transcript(g, ids.s)), 'settled')
    let recovered = await react(g, ids.s, { model, tools: [echo] })
    assertEquals(recovered.did, claimed ? 'asked' : 'ran')
    assertEquals(recovered.added.some((b) => !!b.exception), claimed)
    assertEquals(
      recovered.added.filter((b) => b.result).length,
      claimed ? 0 : 1,
    )
    assertEquals(asked.length, 1)
  }
})

test('typed questions are asked once and answered one entry each', async () => {
  let g = world()
  let questions = {
    plan: { type: 'choice' as const, instructions: 'Where next?' },
    greet: { type: 'noul' as const, instructions: 'Greet them?' },
  }
  await g.apply([{
    entity: { eid: 'e2' },
    entry: { session: ids.s, seq: 2 },
    content: { body: 'a stranger arrives' },
    questions: { asked: questions },
  }])
  let answered: Reply = {
    id: 'r1',
    model: 'fake-1',
    items: [],
    answers: {
      plan: { type: 'choice', choice: 'forge', confidence: 0.8249 },
      greet: { type: 'noul', noul: 0.81 },
    },
  }
  let { model, asked } = scripted([answered, says('r2', 'hello')])
  assertEquals(await rest(g, ids.s, { model, tools: [], mint }), 'settled')
  assertEquals(asked[0].questions, questions)
  let said = (await transcript(g, ids.s)).filter((b) => b.answer)
  assertEquals(said.map((b) => [b.answer, textOf(b)]), [
    [
      { question: 'plan', choice: 'forge', confidence: 0.8249 },
      'plan: forge, 0.82',
    ],
    [{ question: 'greet', noul: 0.81 }, 'greet: 0.81'],
  ])
  // the next turn is a chat, which reads the conversation and not the
  // answers kept beside it
  await appendEntry(g, ids.s, 'what did you decide?')
  await rest(g, ids.s, { model, tools: [], mint })
  assertEquals(asked[1].questions, undefined)
  assertEquals(asked[1].items, [{
    kind: 'user',
    text: 'From an unknown sender:\nwhat did you decide?',
  }])
})

test('questions are not asked of a model a later line chose', async () => {
  let g = world()
  await g.apply([{
    entity: { eid: 'e2' },
    entry: { session: ids.s, seq: 2 },
    content: { body: 'the smith hears a knock' },
    using: { provider: ids.p, model: ids.m },
    questions: { asked: { open: { type: 'noul', instructions: 'Open up?' } } },
  }, {
    entity: { eid: 'e3' },
    entry: { session: ids.s, seq: 3 },
    content: { body: 'Bramble: anyone home?' },
    using: { provider: ids.p, model: ids.m },
  }])
  let { model, asked } = scripted([says('r1', 'coming')])
  assertEquals(await rest(g, ids.s, { model, tools: [], mint }), 'settled')
  assertEquals(asked[0].questions, undefined)
})

test('a request refused at its limit is not retried', async () => {
  let g = world()
  let asked = 0
  let model: Model = () => {
    asked++
    return Promise.reject(
      new ModelError('limit', 'This space is at its limit'),
    )
  }
  assertEquals(await rest(g, ids.s, { model, tools: [], mint }), 'failed')
  assertEquals([asked, await kinds(g, ids.s)], [1, [
    'input',
    'ask',
    'refusal',
  ]])
  await appendEntry(g, ids.s, 'and now?')
  assertEquals(statusOf(await transcript(g, ids.s)), 'pending')
})

test('a window sends the newest entries, from the input that began their turn', async () => {
  let g = world()
  let { model, asked } = scripted([
    says('r1', 'one'),
    calls(['c1', 'hi']),
    says('r3', 'two'),
    says('r4', 'three'),
    says('r5', 'four'),
  ], false)
  let deps = { model, tools: [echo], mint }
  let say = async (eid: string, body: string, window?: number) => {
    g.apply([{
      entity: { eid },
      entry: { session: ids.s },
      content: { body },
      using: { provider: ids.p, model: ids.m },
      sending: { window },
    }])
    await rest(g, ids.s, deps)
    return asked.at(-1)!.items.map((i) => i.kind)
  }
  await rest(g, ids.s, deps)
  await say('e2', 'echo hi')
  // the newest four begin at the result: the turn it answers is sent whole
  assertEquals(await say('e3', 'and?', 4), [
    'user',
    'call',
    'result',
    'assistant',
    'user',
  ])
  assertEquals(await say('e4', 'last', 1), ['user'])
})

test('a window keeps a call whose result followed an input', () => {
  let entries = [
    { entity: { eid: 'call' }, call: { to: ids.t, id: 'c1' } },
    { entity: { eid: 'input' }, content: { body: 'while it runs' } },
    { entity: { eid: 'result' }, result: { call: 'call' } },
  ]
  assertEquals(recent(entries, 2), entries)
})

test("a window counts the conversation, never a wake's typed questions", async () => {
  let g = world()
  let decided: Reply = {
    id: 'q',
    model: 'fake-1',
    items: [],
    answers: { go: { type: 'choice', choice: 'home', confidence: 0.6 } },
  }
  let { model, asked } = scripted(
    [says('r1', 'hello'), decided, decided, decided, says('r2', 'well')],
    false,
  )
  let deps = { model, tools: [], mint }
  await rest(g, ids.s, deps)
  let say = async (eid: string, body: string, more: object = {}) => {
    await g.apply([{
      entity: { eid },
      entry: { session: ids.s },
      content: { body },
      using: { provider: ids.p, model: ids.m },
      sending: { window: 3 },
      ...more,
    }])
    await rest(g, ids.s, deps)
    return asked.at(-1)!.items
  }
  let go = { asked: { go: { type: 'choice', instructions: 'Where?' } } }
  for (let eid of ['w1', 'w2']) {
    await say(eid, 'A while passes.', { questions: go })
  }
  let conversation: Item[] = [
    { kind: 'user', text: 'From an unknown sender:\necho hi, then say done' },
    { kind: 'assistant', text: 'hello' },
  ]
  assertEquals(await say('w3', 'A while passes.', { questions: go }), [
    ...conversation,
    { kind: 'user', text: 'From an unknown sender:\nA while passes.' },
  ])
  assertEquals(await say('e2', 'and now?'), [
    ...conversation,
    { kind: 'user', text: 'From an unknown sender:\nand now?' },
  ])
})

test('compaction asks keep their own usage and provenance outside parent history', async () => {
  let g = world()
  await windowed(g, 100_000)
  await appendEntry(g, ids.s, 'x'.repeat(240_000))
  let requests: Request[] = []
  let usage = {
    input_tokens: 60_010,
    cached_tokens: 10_000,
    output_tokens: 12,
    total_tokens: 60_022,
  }
  let summarizer: Model = (req) => {
    requests.push(req)
    return Promise.resolve({ ...says('sum', 'The story.'), usage, cost: 0.03 })
  }
  summarizer.mark = () => ({ fake: { reply: 'sum' } })
  let deps = {
    model: scripted([says('r', 'ok')], false).model,
    tools: [],
    mint,
    compactAt: 0.5,
    compactModel: { model: summarizer, name: 'fake-1', provider: ids.p },
  }
  await rest(g, ids.s, deps)
  let [session] = await g.get([requests[0].conversation!])
  let [source] = await g.get([String((session.session as Comp).source)])
  let [tool] = await g.get([String((source.call as Comp).to)])
  assertEquals((tool.tool as Comp).name, 'session_compact')
  assertEquals(typeof (source.call as Comp).source, 'string')
  let own = await transcript(g, session.entity.eid)
  let ask = own.find((b) => b.ask)!
  assertEquals(ask.usage, usage)
  assertEquals(ask.cost, { dollars: 0.03, reported: true })
  assertEquals(ask.fake, { reply: 'sum' })
  assertEquals((ask.using as Comp).provider, ids.p)
  assertEquals((ask.attempt as Comp).state, 'completed')
  assertEquals(
    (await transcript(g, ids.s)).some((b) => b.usage == usage),
    false,
  )
  assertEquals(own.filter((b) => b.output).every((b) => !b.usage), true)
})

test('a finished reply prepares its next checkpoint off the send path', async () => {
  for (let overlap of [false, true]) {
    let g = world()
    await g.apply([{
      entity: { eid: 'old-call' },
      entry: { session: ids.s },
      call: { to: ids.t, id: 'old', args: { text: 'earlier' } },
    }, {
      entity: { eid: 'old-answer' },
      entry: { session: ids.s },
      result: { call: 'old-call' },
      content: { body: 'Earlier echo.' },
    }])
    await appendEntry(g, ids.s, 'Earlier decision. '.repeat(5000))
    await appendEntry(g, ids.s, 'Keep this latest request.')
    let usage = {
      input_tokens: 40_000,
      cached_tokens: 39_000,
      output_tokens: 4,
      total_tokens: 40_004,
    }
    let begun = Promise.withResolvers<Request>()
    let release = Promise.withResolvers<void>()
    let kept: Promise<void>[] = []
    let { model, asked } = scripted([
      { ...says('first', 'First answer.'), usage },
      says('second', 'Second answer.'),
    ])
    let summarizer = {
      model: async (request: Request) => {
        begun.resolve(request)
        await release.promise
        return says('summary', 'Prior decision kept.')
      },
      name: 'fake-1',
      provider: ids.p,
    }
    let deps = {
      model,
      tools: [{ ...echo, deferred: true }],
      mint,
      compactIdle: {
        tokens: 30_000,
        schedule: (work: () => Promise<void>) => kept.push(work()),
      },
      // One for every session, or chosen for the session stepping.
      compactModel: overlap ? summarizer : (session: string) => {
        assertEquals(session, ids.s)
        return Promise.resolve(summarizer)
      },
    }
    try {
      assertEquals(await rest(g, ids.s, deps), 'settled')
      assertEquals(asked[0].tools.map((t) => t.name), [
        'echo',
        'tool_load',
        'tool_call',
      ])
      assertEquals(
        (await transcript(g, ids.s)).some((b) => b.checkpoint),
        false,
      )
      assertEquals(
        JSON.stringify((await begun.promise).items).includes(
          'Earlier decision.',
        ),
        true,
      )
      if (overlap) {
        await appendEntry(g, ids.s, 'And this, while the summary runs.')
        assertEquals(await rest(g, ids.s, deps), 'settled')
        assertEquals(asked[1].anchor, 'first')
      }
      release.resolve()
      await Promise.all(kept)
      let lines = await transcript(g, ids.s)
      assertEquals(lines.some((b) => b.checkpoint), !overlap)
      assertEquals(
        lines.some((b) => textOf(b).startsWith('Earlier decision.')),
        true,
      )
      if (!overlap) {
        await appendEntry(g, ids.s, 'Use that earlier decision.')
        assertEquals(await rest(g, ids.s, deps), 'settled')
        assertEquals(asked[1].anchor, undefined)
        assertEquals(asked[1].tools.map((t) => t.name), [
          'tool_load',
          'tool_call',
        ])
        let parts = JSON.stringify(asked[1].items)
        assertEquals(parts.includes('Prior decision kept.'), true)
        assertEquals(parts.includes('Keep this latest request.'), true)
        assertEquals(parts.includes('Use that earlier decision.'), true)
      }
    } finally {
      release.resolve()
      await Promise.all(kept)
    }
  }
})

test('a summary signs in on the account chosen for the provider it asks', async () => {
  // Due before the reply, or prepared after it; on the session's provider,
  // which keeps its account, or on another; and where no account has room.
  for (let idle of [true, false]) {
    for (let at of ['same', 'other', 'spent'] as const) {
      let g = world()
      let other = identityEid('provider', ['other'])
      await g.apply([{
        entity: { eid: other },
        provider: { name: 'other' },
      }])
      let homeOf = (provider: unknown) => `/home/${provider}`
      let accountOf = (provider: unknown) =>
        identityEid('account', [homeOf(provider)])
      await g.apply([ids.p, other].map((provider) => ({
        entity: { eid: accountOf(provider) },
        account: { provider, home: homeOf(provider) },
      })))
      if (!idle) await windowed(g, 100_000)
      await appendEntry(g, ids.s, 'Earlier decision. '.repeat(14_000))
      await appendEntry(g, ids.s, 'Keep this latest request.')
      let usage = { input_tokens: 70_000, output_tokens: 4 }
      let kept: Promise<void>[] = []
      let requests: Request[] = []
      let signing: (Comp | undefined)[] = []
      let reported: unknown[] = []
      let provider = at == 'same' ? ids.p : other
      await rest(g, ids.s, {
        model: scripted([{ ...says('first', 'Answer.'), usage }], false).model,
        tools: [],
        mint,
        report: (error) => reported.push(error),
        account: (using) => {
          if (using?.provider == other && at == 'spent') {
            return Promise.resolve({ using, spent: 'No account has room.' })
          }
          signing.push(using)
          return Promise.resolve({
            using: { ...using, account: accountOf(using?.provider) },
            home: homeOf(using?.provider),
          })
        },
        ...idle
          ? {
            compactIdle: {
              tokens: 30_000,
              schedule: (work: () => Promise<void>) => kept.push(work()),
            },
          }
          : { compactAt: 0.5 },
        compactModel: {
          model: (req) => {
            requests.push(req)
            return Promise.resolve(says('sum', 'The story.'))
          },
          name: 'fake-1',
          provider,
        },
      })
      await Promise.all(kept)
      assertEquals(reported, [])
      assertEquals(
        requests.map((r) => r.account),
        at == 'spent' ? [] : [homeOf(provider)],
      )
      if (at == 'spent') continue
      let ask = (await transcript(g, requests[0].conversation!))
        .find((b) => b.ask)!
      assertEquals((ask.using as Comp).account, accountOf(provider))
      // The session's own account is offered only to its own provider.
      let summary = signing.find((u) =>
        u?.provider == provider && (at == 'other' || u?.account)
      )
      assertEquals(
        summary?.account,
        at == 'same' ? accountOf(provider) : undefined,
      )
    }
  }
})

test('a prepared checkpoint reports its defects, not a provider failure that may pass', async () => {
  for (let passes of ['retry', 'limit', false] as const) {
    let g = world()
    await appendEntry(g, ids.s, 'Earlier decision. '.repeat(5000))
    await appendEntry(g, ids.s, 'Keep this latest request.')
    let usage = {
      input_tokens: 40_000,
      cached_tokens: 39_000,
      output_tokens: 4,
      total_tokens: 40_004,
    }
    let kept: Promise<void>[] = []
    let reported: unknown[] = []
    let { model } = scripted([{ ...says('first', 'First answer.'), usage }])
    await rest(g, ids.s, {
      model,
      tools: [],
      mint,
      report: (error) => reported.push(error),
      compactIdle: {
        tokens: 30_000,
        schedule: (work: () => Promise<void>) => kept.push(work()),
      },
      compactModel: {
        model: () => {
          throw passes == 'retry'
            ? new ModelError('server_error', 'responses: failed', { after: 0 })
            : passes == 'limit'
            ? new ModelError('limit', 'No eligible account has plan capacity.')
            : new TypeError('broken summarizer')
        },
        name: 'fake-1',
        provider: ids.p,
      },
    })
    await Promise.all(kept)
    assertEquals(reported.length, passes ? 0 : 1)
    assertEquals(
      (await transcript(g, ids.s)).some((b) => b.checkpoint),
      false,
    )
  }
})

test('a summary declined on usage policy is asked of a subscription that accepts it, while one has room', async () => {
  for (let idle of [true, false]) {
    for (let then of ['answers', 'spent', 'declines', 'breaks'] as const) {
      let g = world()
      let careful = identityEid('model', ['careful'])
      let provider = identityEid('provider', ['careful-plan'])
      let account = identityEid('account', ['/home/careful'])
      await g.apply([
        { entity: { eid: careful }, model: { name: 'careful' } },
        { entity: { eid: provider }, provider: { name: 'careful-plan' } },
        {
          entity: { eid: account },
          account: { provider, home: '/home/careful' },
        },
      ])
      if (!idle) await windowed(g, 100_000)
      await appendEntry(g, ids.s, 'Earlier decision. '.repeat(14_000))
      await appendEntry(g, ids.s, 'Keep this latest request.')
      let flagged = () =>
        new ModelError(
          'invalid_prompt',
          'Invalid prompt: your prompt was flagged as potentially violating our usage policy.',
        )
      let refusal = flagged()
      let broken = new TypeError('broken fallback')
      let kept: Promise<void>[] = []
      let reported: unknown[] = []
      let routed: Comp[] = []
      let took: Request[] = []
      let declines = 0
      let { model } = scripted([{
        ...says('first', 'Answer.'),
        usage: { input_tokens: 70_000, output_tokens: 4 },
      }], false)
      await rest(g, ids.s, {
        model,
        tools: [],
        mint,
        report: (error) => reported.push(error),
        account: (using) => {
          if (!using?.grade) {
            return Promise.resolve(
              using?.provider == provider
                ? { using, home: '/home/careful' }
                : { using },
            )
          }
          routed.push(using)
          return Promise.resolve(
            then == 'spent'
              ? { spent: 'No subscription has verified room.' }
              : {
                using: { ...using, provider, model: careful, account },
                home: '/home/careful',
              },
          )
        },
        resolveModel: (using) =>
          Promise.resolve(
            using?.grade
              ? {
                name: 'careful',
                provider,
                model: (req) => {
                  took.push(req)
                  if (then == 'declines') throw flagged()
                  if (then == 'breaks') throw broken
                  return Promise.resolve(says('sum', 'The story.'))
                },
              }
              : { name: 'fake-1', provider: ids.p, model },
          ),
        ...idle
          ? {
            compactIdle: {
              tokens: 30_000,
              schedule: (work: () => Promise<void>) => kept.push(work()),
            },
          }
          : { compactAt: 0.5 },
        compactModel: {
          name: 'fake-1',
          provider: ids.p,
          model: () => {
            declines++
            throw refusal
          },
        },
      })
      await Promise.all(kept)
      let lines = await transcript(g, ids.s)
      assertEquals(declines, 1)
      assertEquals(routed, [{ grade: 'strong', work: 'security' }])
      assertEquals(
        took.map((r) => [r.model, r.account]),
        then == 'spent' ? [] : [['careful', '/home/careful']],
      )
      assertEquals(lines.some((b) => b.checkpoint), then == 'answers')
      assertEquals(reported.filter((e) => e === refusal).length, 1)
      assertEquals(reported.includes(broken), then == 'breaks')
    }
  }
})

test('a failed compaction records reported failure usage and never invents counts', async () => {
  for (let reported of [true, false]) {
    let g = world()
    await windowed(g, 100_000)
    await appendEntry(g, ids.s, 'x'.repeat(240_000))
    let conversation = ''
    let model: Model = (req) => {
      conversation = req.conversation!
      throw new ModelError('refused', 'No summary', undefined, {
        body: JSON.stringify({
          response: {
            usage: reported
              ? {
                input_tokens: 1234,
                input_tokens_details: { cached_tokens: 1024 },
                output_tokens: 1,
              }
              : {},
          },
        }),
      })
    }
    await rest(g, ids.s, {
      model: scripted([], false).model,
      tools: [],
      mint,
      compactAt: 0.5,
      compactModel: { model, name: 'fake-1' },
    })
    let own = await transcript(g, conversation)
    let ask = own.find((b) => b.ask)!
    assertEquals(
      ask.usage,
      reported
        ? { input_tokens: 1234, cached_tokens: 1024, output_tokens: 1 }
        : undefined,
    )
    assertEquals((ask.attempt as Comp).state, 'completed')
    assertEquals((ask.refusal as Comp).code, 'refused')
  }
})

test('empty compaction replies retain billed usage without runnable orphan sessions', async () => {
  let g = world()
  await windowed(g, 100_000)
  await appendEntry(g, ids.s, 'x'.repeat(240_000))
  let conversation = ''
  let model: Model = (req) => {
    conversation = req.conversation!
    return Promise.resolve({
      id: 'empty',
      model: 'fake-1',
      items: [],
      usage: { input_tokens: 1234, output_tokens: 0 },
    })
  }
  assertEquals(
    await rest(g, ids.s, {
      model: scripted([], false).model,
      tools: [],
      mint,
      compactAt: 0.5,
      compactModel: { model, name: 'fake-1' },
    }),
    'failed',
  )
  let own = await transcript(g, conversation)
  assertEquals(statusOf(own), 'settled')
  let ask = own.find((b) => b.ask)!
  assertEquals(ask.failed != null, true)
  assertEquals(ask.usage, { input_tokens: 1234, output_tokens: 0 })
  assertEquals((ask.attempt as Comp).state, 'completed')
  assertEquals(own.some((b) => b.output && textOf(b) == 'Empty summary'), true)
})
// A reply save may fail before commit, or after commit while reading status.
// The effect retries only finalization, with the same reply and entry ids.
for (let committed of [false, true]) {
  test(`completed reply survives ${committed ? 'post' : 'pre'}-commit failure`, async () => {
    let g = world()
    let { model, asked } = scripted([calls(['c1', 'hi']), says('r2', 'done')])
    let apply = g.apply, read = g.read
    let failed = false, saves = 0, landed = false
    g.apply = (bundles, opts) => {
      if (
        bundles.some((b) =>
          b.attempt && (b.attempt as Comp).by === null && !b.interrupted
        )
      ) {
        saves++
        if (!committed && !failed) {
          failed = true
          throw new Error('no such column: model.enforced')
        }
        landed = true
      }
      return apply(bundles, opts)
    }
    g.read = (...args) => {
      if (committed && landed && !failed) {
        failed = true
        throw new Error('no such column: model.enforced')
      }
      return read(...args)
    }
    let retried = 0
    let deps = {
      model,
      tools: [echo],
      mint,
      attempt: {
        last: () => false,
        progressed: () => Promise.resolve(),
        retry: async <T>(body: () => Promise<T>): Promise<T> => {
          try {
            return await body()
          } catch {
            retried++
            return body()
          }
        },
      },
    }
    assertEquals(await rest(g, ids.s, deps), 'settled')
    assertEquals(retried, 1)
    assertEquals(asked.length, 2)
    assertEquals(saves, 3)
    let entries = await transcript(g, ids.s)
    assertEquals(entries.filter((b) => b.call).length, 1)
    assertEquals(entries.filter((b) => b.result).length, 1)
    assertEquals(entries.filter((b) => b.exception).length, 0)
  })
}

test('explicit native model input reaches the provider and the recorded ask', async () => {
  let g = world()
  let input = { lyrics: '[Chorus]\nOoh\nAh', is_instrumental: false }
  await g.apply([{ entity: { eid: 'e1' }, sending: { input } }])
  let { model, asked } = scripted([says('r1', 'done')])
  await rest(g, ids.s, { model, tools: [], mint })
  assertEquals(asked[0].input, input)
  let entries = await transcript(g, ids.s)
  assertEquals((entries.find((e) => e.ask)?.sending as Comp).input, input)
})

test('a reply length the transcript sends reaches the provider', async () => {
  let g = world()
  await g.apply([{ entity: { eid: 'e1' }, sending: { tokens: 24000 } }])
  let { model, asked } = scripted([says('r1', 'done')])
  await rest(g, ids.s, { model, tools: [], mint })
  assertEquals(asked[0].tokens, 24000)
})

test('private media checkpoint records cost on the original ask before delivery fails', async () => {
  let g = world()
  let original = ''
  let model: Model = async (req) => {
    original = req.call!
    await req.onMedia!({
      call: original,
      id: 'provider-recording',
      model: req.model,
      input: {},
      response: {},
      cost: 0.45,
      costReported: true,
    })
    let [ask] = await g.get([original])
    assertEquals(ask.cost, { dollars: 0.45, reported: true })
    throw new ModelError(
      'media_download',
      'Delivery failed; recover original call',
    )
  }
  await react(g, ids.s, { model, tools: [], mint })
  let [ask] = await g.get([original])
  assertEquals(ask.cost, { dollars: 0.45, reported: true })
  let entries = await transcript(g, ids.s)
  assertEquals(entries.filter((b) => b.cost).length, 1)
})

test('a text-only turn never enumerates the graph tool catalog', async () => {
  let g = world()
  let read = g.read.bind(g), catalog = 0
  g.read = (q, opts) => {
    if (q == '.tool') catalog++
    return read(q, opts)
  }
  let { model } = scripted([says('no-call', 'Done.')])
  assertEquals(await rest(g, ids.s, { model, tools: [echo], mint }), 'settled')
  assertEquals(catalog, 0)
})

// A final committed while a provider was answering has a lower sequence than
// the completed ask, but was not part of that ask's frozen input boundary. The
// anchored reply's own words are the provider's already.
const asyncAnchorRace = world()
await asyncAnchorRace.apply([{
  entity: { eid: 'async-anchor-origin' },
  entry: { session: ids.s },
  ask: { to: ids.m, through: 'e1' },
  using: { provider: ids.p, model: ids.m },
  fake: { reply: 'origin' },
}, {
  entity: { eid: 'async-anchor-call' },
  entry: { session: ids.s },
  call: {
    to: ids.t,
    id: 'async-c1',
    args: { text: 'hi' },
    source: 'async-anchor-origin',
  },
  tool_async: {},
}, {
  entity: { eid: 'async-anchor-progress' },
  entry: { session: ids.s },
  tool_progress: { call: 'async-anchor-call' },
  content: { body: 'in progress' },
}, {
  entity: { eid: 'async-anchor-final' },
  entry: { session: ids.s },
  result: { call: 'async-anchor-call' },
  content: { body: 'FINAL_DURING_ANCHORED_ASK' },
}, {
  entity: { eid: 'async-anchor-held' },
  entry: { session: ids.s },
  ask: { to: ids.m, through: 'async-anchor-progress' },
  using: { provider: ids.p, model: ids.m },
  fake: { reply: 'held-anchor' },
}, {
  entity: { eid: 'async-anchor-held-output' },
  entry: { session: ids.s },
  output: { source: 'async-anchor-held' },
  content: { body: 'held reply' },
}], { trusted: true })

const asyncAnchorContinuation = scripted([
  says('async-anchor-done', 'saw final'),
])
await react(asyncAnchorRace, ids.s, {
  model: asyncAnchorContinuation.model,
  tools: [echo],
  asyncTools: true,
})

test('an anchored continuation includes a tool final committed during its preceding ask', () => {
  let { asked } = asyncAnchorContinuation
  assertEquals(asked.length, 1)
  assertEquals(asked[0].anchor, 'held-anchor')
  assertEquals(asked[0].items, [
    {
      kind: 'user',
      text:
        'From the echo tool (call async-c1):\nThe pending echo call async-c1 {"text":"hi"} finished:\n' +
        'FINAL_DURING_ANCHORED_ASK',
    },
  ])
})

// An async call's Pending travels only where an earlier request sent it: that
// request's boundary reached the Pending before its final had landed.
let resend = async (boundary: string) => {
  let g = world()
  await g.apply([
    {
      entity: { eid: 'fast-ask' },
      entry: { session: ids.s },
      ask: { to: ids.m, through: 'e1' },
    },
    {
      entity: { eid: 'fast-call' },
      entry: { session: ids.s },
      call: { to: ids.t, id: 'fast-c1', args: {}, source: 'fast-ask' },
      tool_async: {},
    },
    {
      entity: { eid: 'fast-progress' },
      entry: { session: ids.s },
      tool_progress: { call: 'fast-call' },
      content: { body: 'Pending.' },
    },
    {
      entity: { eid: 'fast-final' },
      entry: { session: ids.s },
      result: { call: 'fast-call' },
      content: { body: 'FAST' },
    },
    {
      entity: { eid: 'fast-next' },
      entry: { session: ids.s },
      ask: { to: ids.m, through: boundary },
    },
    {
      entity: { eid: 'fast-seen' },
      entry: { session: ids.s },
      output: { source: 'fast-next' },
      content: { body: 'seen' },
    },
  ], { trusted: true })
  await appendEntry(g, ids.s, 'And now?')
  let next = scripted([says('fast-r3', 'ok')], false)
  await react(g, ids.s, { model: next.model, tools: [echo], asyncTools: true })
  return next.asked[0].items.flatMap((item) =>
    item.kind == 'result' ? [item.output] : []
  )
}
let pendingSent = await resend('fast-progress')
let finalFirst = await resend('fast-final')

test('a Pending is resent only when an earlier request sent it', () => {
  assertEquals(pendingSent, ['From the system:\nPending.'])
  assertEquals(finalFirst, ['From the echo tool (call fast-c1):\nFAST'])
})

const pendingSession = world()
const pendingModel = scripted([
  calls(['pending-c1', 'hi']),
  says('pending-r2', 'working'),
], false)
await react(pendingSession, ids.s, {
  model: pendingModel.model,
  tools: [echo],
  asyncTools: true,
  mint,
})
// A new user turn may ask while the independently-owned tool is pending.
await appendEntry(pendingSession, ids.s, 'Continue while the tool runs.')

await react(pendingSession, ids.s, {
  model: pendingModel.model,
  tools: [echo],
  asyncTools: true,
  mint,
})

const pendingEntries = await transcript(pendingSession, ids.s)

test('an async call is answered by a Pending paired with it', () => {
  // A call within its patience has no Pending entry: the request derives it.
  assertEquals(pendingEntries.filter((b) => b.tool_progress), [])
  let req = pendingModel.asked[1]
  assertEquals(req.items.filter((item) => item.kind == 'result'), [{
    kind: 'result',
    id: 'pending-c1',
    output: 'From the system:\n' + PENDING,
  }])
})

// Hold the Pending before its transaction, or after it commits while an
// observer is still running. Neither wait belongs to the tool's answer.
let outlasting = async (delay: 'before' | 'after') => {
  let g = world()
  let started = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let answer = Promise.withResolvers<void>()
  let submitted = false
  let pending: Promise<Bundle[]> | undefined
  let held: Graph = Object.assign(Object.create(g), {
    apply: (bundles: Bundle[], o?: Parameters<Graph['apply']>[1]) => {
      if (delay == 'before' && bundles.some((b) => b.result)) {
        submitted = true
        return answer.promise.then(() => g.apply(bundles, o))
      }
      if (!bundles.some((b) => b.tool_progress)) return g.apply(bundles, o)
      return pending = (async () => {
        if (delay == 'before') {
          started.resolve()
          await release.promise
        }
        return await g.apply(bundles, o)
      })()
    },
  })
  if (delay == 'after') {
    g.use({
      name: 'pending observer',
      hooks: {
        effect: (bundles) => {
          if (!bundles.some((b) => b.tool_progress)) return bundles
          started.resolve()
          return release.promise.then(() => bundles)
        },
      },
    })
  }
  let late = { ...echo, run: async () => (await started.promise, 'the answer') }
  let deps: Deps = {
    model: scripted([calls(['held-c1', 'hi'])]).model,
    tools: [late],
    asyncTools: true,
    mint,
  }
  await react(g, ids.s, deps)
  let call = (await transcript(g, ids.s)).find((b) => b.call)!
  let reported: string[] = []
  let finished = false
  let run = react(held, ids.s, {
    ...deps,
    runCall: call.entity.eid,
    patience: 0,
    report: (e, _, phase) => reported.push(`${phase}: ${e}`),
  }).then(() => finished = true)
  try {
    if (delay == 'before') {
      await Promise.race([
        run,
        until(() => submitted, {
          label: 'the final write to be submitted while Pending is held',
        }),
      ])
      // Let the queued Pending reach the transaction first. The tool already
      // finished, but the final result is not yet in the store to prove it.
      release.resolve()
      await pending
      assertEquals(
        (await transcript(g, ids.s)).filter((b) => b.tool_progress),
        [],
      )
      answer.resolve()
    }
    await Promise.race([
      run,
      until(() => finished, {
        label: 'the final answer to land',
      }),
    ])
  } finally {
    started.resolve()
    release.resolve()
    answer.resolve()
    await run
    await pending
  }
  return {
    words: (await transcript(g, ids.s)).flatMap((b) =>
      b.tool_progress || b.result ? [textOf(b)] : []
    ),
    reported,
  }
}

test('a queued Pending is skipped if the call finished before it entered the transaction', async () => {
  assertEquals(await outlasting('before'), {
    words: ['the answer'],
    reported: [],
  })
})

test('the answer follows an already committed Pending without waiting for its observers', async () => {
  assertEquals(await outlasting('after'), {
    words: [PENDING, 'the answer'],
    reported: [],
  })
})

test('the plan limits a provider answers with are kept as each window’s latest reading, a refusal’s too', async () => {
  let g = world()
  let codex = identityEid('provider', ['codex'])
  let week = (used: number) => ({ provider: 'codex', window: 10080, used })
  let kept = async () =>
    (await g.read('.rate_limit')).map((b) => {
      let { at, ...reading } = b.rate_limit as Comp
      return [b.entity.eid, reading, typeof at]
    })
  let { model } = scripted([{ ...says('r1', 'done'), limits: [week(21)] }])
  await rest(g, ids.s, { model, tools: [], mint })
  let row = [limitEid(codex, 10080), {
    provider: codex,
    window: 10080,
    used: 21,
  }, 'string']
  assertEquals(await kept(), [row])
  assertEquals((await g.get([codex]))[0]?.provider, { name: 'codex' })
  await appendEntry(g, ids.s, 'again')
  let refusing: Model = () =>
    Promise.reject(
      Object.assign(new ModelError('usage_limit_reached'), {
        limits: [week(100)],
      }),
    )
  await rest(g, ids.s, { model: refusing, tools: [], mint })
  assertEquals(await kept(), [[
    row[0],
    { ...row[1] as Comp, used: 100 },
    'string',
  ]])
})
