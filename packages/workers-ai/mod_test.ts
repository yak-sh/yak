import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { type Item, ModelError, type Request } from '@yaks/model'
import { type Binding, routing, usageOf, workersAi } from './mod.ts'

// A binding that answers `answer` (or throws it) and keeps what it was asked.
let binding = (answer: unknown) => {
  let asked: {
    model: string
    input: unknown
    options?: Parameters<Binding['run']>[2]
  }[] = []
  let model = workersAi({
    run: (model, input, options) => {
      asked.push({ model, input, options })
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer)
    },
  })
  return { asked, model }
}

let ask = (items: Item[], more: Partial<Request> = {}): Request => ({
  model: '@cf/x/y',
  items,
  tools: [],
  ...more,
})

let calls = (items: Item[]) => items.flatMap((i) => i.kind == 'call' ? [i] : [])

test('a retired model is asked for under its successor', async () => {
  let sent: string[] = []
  let model = workersAi({
    run: (name) => (sent.push(name), Promise.resolve({ response: 'ok' })),
  }, { successors: { '@cf/x/old': '@cf/x/y' } })
  let reply = await model(ask([{ kind: 'user', text: 'hi' }], {
    model: '@cf/x/old',
  }))
  await model(ask([{ kind: 'user', text: 'hi' }]))
  assertEquals([sent, reply.model], [['@cf/x/y', '@cf/x/y'], '@cf/x/y'])
})

test('a conversation is sent as chat messages', async () => {
  let { asked, model } = binding({ response: 'ok' })
  let tool = { name: 'look', description: 'Look', parameters: {} }
  await model(ask([
    { kind: 'instruction', text: 'be brief' },
    { kind: 'user', text: 'hi' },
    { kind: 'assistant', text: 'looking' },
    { kind: 'call', id: 'a', name: 'look', args: '{"q":1}' },
    { kind: 'call', id: 'b', name: 'find', args: '{}' },
    { kind: 'result', id: 'a', output: 'seen' },
    { kind: 'call', id: 'c', name: 'look', args: '{}' },
  ], { instructions: 'you build', tools: [tool], tokens: 99, effort: 'low' }))
  assertEquals(asked[0].model, '@cf/x/y')
  assertEquals(asked[0].input, {
    messages: [
      { role: 'system', content: 'you build' },
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        content: 'looking',
        tool_calls: [
          {
            id: 'a',
            type: 'function',
            function: { name: 'look', arguments: '{"q":1}' },
          },
          {
            id: 'b',
            type: 'function',
            function: { name: 'find', arguments: '{}' },
          },
        ],
      },
      { role: 'tool', name: 'look', tool_call_id: 'a', content: 'seen' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'c',
            type: 'function',
            function: { name: 'look', arguments: '{}' },
          },
        ],
      },
    ],
    tools: [{ type: 'function', function: tool }],
    max_tokens: 99,
    reasoning_effort: 'low',
  })
})

test("a request's turn context follows its conversation", async () => {
  let { asked, model } = binding({ response: 'ok' })
  await model(ask([{ kind: 'user', text: 'hi' }], {
    turnContext: [{ kind: 'instruction', text: 'Meter: 1%.' }],
  }))
  assertEquals((asked[0].input as { messages: unknown[] }).messages, [
    { role: 'user', content: 'hi' },
    { role: 'system', content: 'Meter: 1%.' },
  ])
})

test("the binding's own answer: words, calls given ids, usage", async () => {
  let texts: string[] = []
  let { model } = binding({
    response: 'on it',
    tool_calls: [
      { name: 'look', arguments: { q: 1 } },
      { name: 'find', arguments: '{}' },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
  })
  let reply = await model(ask([{ kind: 'user', text: 'hi' }], {
    onText: (d) => texts.push(d.text),
  }))
  assertEquals(reply.items[0], { kind: 'assistant', text: 'on it' })
  assertEquals(texts, ['on it'])
  let [a, b] = calls(reply.items)
  assertEquals([a.name, a.args, b.name, b.args], [
    'look',
    '{"q":1}',
    'find',
    '{}',
  ])
  let [c] = calls((await model(ask([]))).items)
  assertEquals(new Set([a.id, b.id, c.id]).size, 3)
  assertEquals(reply.usage, {
    input_tokens: 10,
    output_tokens: 3,
    total_tokens: 13,
  })
})

test("OpenAI's answer shape is read the same", async () => {
  let { model } = binding({
    id: 'r1',
    choices: [{
      message: {
        content: null,
        tool_calls: [{ id: 'k', function: { name: 'look', arguments: '{}' } }],
      },
    }],
  })
  let reply = await model(ask([{ kind: 'user', text: 'hi' }]))
  assertEquals(reply, {
    id: 'r1',
    model: '@cf/x/y',
    items: [{ kind: 'call', id: 'k', name: 'look', args: '{}' }],
  })
})

test('a rate limit, a timeout, spent credits, an unaccepted license and an unknown model are expected; any other failure is not', async () => {
  for (
    let said of ['3040: Capacity temporarily exceeded', '3046: Request timeout']
  ) {
    let busy = binding(new Error(said))
    let e = await assertRejects(() => busy.model(ask([])), ModelError)
    assertEquals([e.code, e.retry], ['busy', {}])
  }
  let spent = binding(new Error('2021: Insufficient AI Gateway credits'))
  let refused = await assertRejects(() => spent.model(ask([])), ModelError)
  assertEquals(refused.code, 'limit')
  let gated = binding(
    new Error(
      "5016: Prior to using this model, you must submit the prompt 'agree'.",
    ),
  )
  let unoffered = await assertRejects(() => gated.model(ask([])), ModelError)
  assertEquals(unoffered.code, 'model')
  assertEquals(/agree/.test(unoffered.message), false)
  for (
    let said of [
      '5007: No such model @cf/nobody/no-such-model or task',
      '5028: @cf/zai-org/glm-5.3-flash was deprecated on 2026-11-20.',
    ]
  ) {
    let gone = await assertRejects(
      () => binding(new Error(said)).model(ask([])),
      ModelError,
    )
    assertEquals(gone.code, 'model')
  }
  for (
    let said of [
      'boom',
      '5000: upstream failed after a tool named "was deprecated"',
      "5000: internal error processing prompt 'agree'",
    ]
  ) {
    let broken = new Error(said)
    let other = await assertRejects(() => binding(broken).model(ask([])))
    assertEquals(other, broken)
  }
})

test('Workers AI 3030 lets the conversation fit its context and retry', async () => {
  let provider = binding(new Error('AiError: 3030: input too big'))
  let error = await assertRejects(() => provider.model(ask([])), ModelError)
  assertEquals(error.code, 'context_length_exceeded')
})

test('images are sent as native image parts and cancelled requests are never sent', async () => {
  let { asked, model } = binding({ response: 'ok' })
  let image: Item = {
    kind: 'image',
    bytes: new Uint8Array([1]),
    mediaType: 'image/png',
    label: 'x',
  }
  await model(ask([image]))
  assertEquals(asked[0].input, {
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'x' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AQ==' } },
      ],
    }],
  })
  await assertRejects(() => model(ask([], { signal: AbortSignal.abort() })))
  assertEquals(asked.length, 1)
})

test('structured models receive native images beside their state', async () => {
  let { asked, model } = binding({ answers: { see: { choice: 'yes' } } })
  let questions = {
    see: {
      type: 'choice' as const,
      instructions: 'What?',
      criteria: { yes: 'yes' },
    },
  }
  await model(ask([
    { kind: 'user', text: 'What is shown?' },
    {
      kind: 'image',
      bytes: new Uint8Array([1]),
      mediaType: 'image/png',
      label: 'Picture',
    },
  ], { questions }))
  assertEquals(asked[0].input, {
    state: [{ role: 'user', content: 'What is shown?' }],
    questions,
    images: ['data:image/png;base64,AQ=='],
  })
})

test('typed questions go as state and come back answered by name', async () => {
  let questions = {
    plan: {
      type: 'choice' as const,
      instructions: 'Where next?',
      criteria: { forge: 'to work', well: 'to rest' },
    },
    greet: { type: 'noul' as const, instructions: 'Greet them?' },
  }
  let plan = {
    type: 'choice' as const,
    choice: 'forge',
    confidence: 0.82,
    probabilities: { forge: 0.82, well: 0.18 },
  }
  // A third-party model answers inside AI Gateway's envelope.
  let { asked, model } = binding({
    state: 'Completed',
    result: {
      model: 'jev-1.13.0',
      answers: { plan, greet: { type: 'noul', noul: 0 } },
      usage: { input_tokens: 380, output_tokens: 45 },
    },
    gatewayMetadata: { keySource: 'Unified' },
  })
  let reply = await model(ask([{ kind: 'user', text: 'a stranger arrives' }], {
    instructions: 'you are the smith',
    questions,
  }))
  assertEquals(asked[0].input, {
    state: [
      { role: 'system', content: 'you are the smith' },
      { role: 'user', content: 'a stranger arrives' },
    ],
    questions,
  })
  assertEquals(reply.items, [])
  assertEquals(reply.answers, { plan, greet: { type: 'noul', noul: 0 } })
  assertEquals(reply.usage, { input_tokens: 380, output_tokens: 45 })

  // AI Gateway omits gatewayMetadata on some completed partner replies.
  let withoutMetadata = binding({
    state: 'Completed',
    result: {
      model: 'jev-1.13.0',
      answers: { plan, greet: { type: 'noul', noul: 0 } },
      usage: { input_tokens: 380, output_tokens: 45 },
    },
  })
  let bare = await withoutMetadata.model(ask([], { questions }))
  assertEquals(bare.answers, reply.answers)
  assertEquals(bare.usage, reply.usage)
})

test('a reply to typed questions with no answers is a defect', async () => {
  let { model } = binding({ response: 'the forge, I think' })
  let questions = { plan: { type: 'noul' as const, instructions: '?' } }
  let e = await assertRejects(() => model(ask([], { questions })))
  assertEquals(e instanceof ModelError, false)
})

test("a binding's own ModelError is passed on as it is", async () => {
  let refused = new ModelError('limit', 'This space has used its allowance')
  let e = await assertRejects(() => binding(refused).model(ask([])))
  assertEquals(e, refused)
})

test('conversation routes affinity while tool order stays stable', async () => {
  let { asked, model } = binding({ response: 'ok' })
  let tools = [
    { name: 'z', description: 'last', parameters: {} },
    { name: 'a', description: 'first', parameters: {} },
  ]
  await model(ask([], { conversation: 'chat-1', tools }))
  await model(ask([], { conversation: 'chat-1', tools: [...tools].reverse() }))
  assertEquals(asked[0].options, {
    extraHeaders: { 'x-session-affinity': 'chat-1' },
  })
  assertEquals(asked[1], asked[0])
  await model(ask([]))
  assertEquals(asked[2].options, undefined)
})

test('nested cached counts keep explicit zero distinct from unknown', () => {
  assertEquals(
    usageOf({
      usage: {
        input_tokens: 100,
        input_tokens_details: { cached_tokens: 70 },
      },
    }),
    { input_tokens: 100, cached_tokens: 70 },
  )
  assertEquals(
    usageOf({
      usage: {
        prompt_tokens: 100,
        prompt_tokens_details: { cached_tokens: 0 },
      },
    }),
    { input_tokens: 100, cached_tokens: 0 },
  )
  assertEquals(usageOf({}), {})
})

test('partner routing keeps host gateway and affinity without routing native ids', () => {
  let headers = { extraHeaders: { 'x-session-affinity': 'pilot' } }
  assertEquals(routing('minimax/music-2.6', headers, 'music'), {
    ...headers,
    gateway: { id: 'music' },
  })
  let explicit = { ...headers, gateway: { id: 'other' } }
  assertEquals(routing('elevenlabs/music-v2', explicit, 'music'), explicit)
  assertEquals(routing('@cf/x/y', headers, 'music'), headers)
  assertEquals(routing('@cf/x/y'), undefined)
})

test('gateway validation details survive message/stack-only trackers', async () => {
  let e = Object.assign(new Error('7003: User Input Error'), {
    name: 'AiGatewayError',
    errors: [{ code: 7003, message: 'Model execution failed: invalid input' }],
  })
  let failed = await assertRejects(() => binding(e).model(ask([])))
  assertEquals(failed, e)
  assertEquals(
    e.message.includes('Model execution failed: invalid input'),
    true,
  )
  assertEquals(e.stack?.includes('Model execution failed: invalid input'), true)
  assertEquals(e.errors[0].code, 7003)
})

test('paid submission is guarded before the binding and remains submitted on a lost answer', async () => {
  let events: string[] = []
  let model = workersAi({
    run: () => {
      events.push('paid')
      return Promise.reject(new Error('answer lost'))
    },
  })
  await assertRejects(
    () =>
      model(ask([], {
        onSubmit: () => Promise.resolve(void events.push('submitted')),
      })),
    Error,
    'answer lost',
  )
  assertEquals(events, ['submitted', 'paid'])
  events.length = 0
  await assertRejects(
    () =>
      model(ask([], {
        onSubmit: () => Promise.reject(new ModelError('limit', 'budget spent')),
      })),
    ModelError,
    'budget spent',
  )
  assertEquals(events, [])
})

// GLM-5.3's stream, as Workers AI sends it: OpenAI chunks with private
// reasoning, text and a tool call in pieces, then the request's usage.
let stream = () =>
  new Response(
    [
      { id: 's1', choices: [{ delta: { role: 'assistant', content: '' } }] },
      { choices: [{ delta: { reasoning: 'They want apps.' } }] },
      { choices: [{ delta: { content: 'Looking' } }] },
      { choices: [{ delta: { content: ' now.' } }] },
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: 'call-1',
              type: 'function',
              function: { name: 'app_list', arguments: '{"sp' },
            }],
          },
        }],
      },
      {
        choices: [{
          delta: {
            tool_calls: [{ index: 0, function: { arguments: 'ace":1}' } }],
          },
        }],
      },
      { response: '', usage: { prompt_tokens: 152, completion_tokens: 40 } },
    ].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') +
      'data: [DONE]\n\n',
  ).body!

test('a native model told to stream its text says each piece as it comes, and answers the same reply', async () => {
  let { asked, model } = binding(stream())
  let told: string[] = []
  let reply = await model(ask([{ kind: 'user', text: 'apps?' }], {
    onFirst: () => told.push('first'),
    onText: (d) => told.push(d.text),
  }))
  assertEquals((asked[0].input as { stream?: boolean }).stream, true)
  assertEquals(told, ['first', 'Looking', ' now.'])
  assertEquals(reply.items, [
    { kind: 'assistant', text: 'Looking now.' },
    { kind: 'call', id: 'call-1', name: 'app_list', args: '{"space":1}' },
  ])
  assertEquals(
    reply.usage,
    usageOf({ usage: { prompt_tokens: 152, completion_tokens: 40 } }),
  )
})

test('a request nobody listens to is answered whole', async () => {
  let { asked, model } = binding({ response: 'ok' })
  let first = 0
  await model(ask([{ kind: 'user', text: 'hi' }], { onFirst: () => first++ }))
  assertEquals('stream' in (asked[0].input as object), false)
  assertEquals(first, 1)
})

test('a reply stopped at its output limit is cut, streamed or whole, its last call as far as written', async () => {
  let sse = (...events: unknown[]) =>
    new Response(
      events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') +
        'data: [DONE]\n\n',
    ).body!
  let asked = (answer: unknown) =>
    binding(answer).model(
      ask([{ kind: 'user', text: 'hi' }], { onText: () => {} }),
    )
  // GLM-5.3 thinking through its whole limit, as Workers AI streams it.
  let thought = await asked(sse(
    { choices: [{ delta: { reasoning: 'hm' }, finish_reason: null }] },
    { choices: [{ delta: { reasoning: '.' }, finish_reason: 'length' }] },
    { choices: [], usage: { completion_tokens: 0 } },
    { response: '', usage: { completion_tokens: 4096 } },
  ))
  assertEquals([thought.cut, thought.items], [true, []])
  let whole = await asked({
    choices: [{
      message: {
        content: '',
        tool_calls: [{ id: 'k', function: { name: 'f', arguments: '{"a' } }],
      },
      finish_reason: 'length',
    }],
  })
  assertEquals([whole.cut, whole.items], [true, [
    { kind: 'call', id: 'k', name: 'f', args: '{"a' },
  ]])
  assertEquals((await asked(stream())).cut, undefined)
})
