// The Responses model at its seams, no network: the body a request becomes,
// the items a stream becomes, how a refusal and a dead stream read, and where
// a credential comes from.

import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import { ModelError, type Request, UNANCHORED } from '@yaks/model'
import { body, CODEX, fromChatGPT, fromEnv, items, responses } from './mod.ts'
import { input, thought } from './responses.ts'
import { tokenUsage } from './responses.ts'

let req: Request = {
  model: 'm',
  effort: 'low',
  instructions: 'be terse',
  items: [
    { kind: 'user', text: 'hi' },
    { kind: 'assistant', text: 'hello' },
    { kind: 'call', id: 'c1', name: 'echo', args: '{"a":1}' },
    { kind: 'result', id: 'c1', output: 'ok' },
  ],
  tools: [{ name: 'echo', description: 'd', parameters: { type: 'object' } }],
  anchor: 'r0',
  tokens: 64,
}

test('a request is shaped the way the API wants', () => {
  let b = body(req, true)
  assertEquals(b.input, [
    { role: 'user', content: [{ type: 'input_text', text: 'hi' }] },
    {
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'hello' }],
    },
    {
      type: 'function_call',
      call_id: 'c1',
      name: 'echo',
      arguments: '{"a":1}',
    },
    { type: 'function_call_output', call_id: 'c1', output: 'ok' },
  ])
  assertEquals(b.tools, [{
    type: 'function',
    strict: false,
    name: 'echo',
    description: 'd',
    parameters: { type: 'object' },
  }])
  assertEquals(
    [
      b.reasoning,
      b.previous_response_id,
      b.store,
      b.stream,
      b.instructions,
      b.max_output_tokens,
    ],
    [{ effort: 'low', summary: 'auto' }, 'r0', true, true, 'be terse', 64],
  )
  assertEquals(
    body({ ...req, anchor: undefined }).previous_response_id,
    undefined,
  )
  assertEquals(body(req).store, false)
})

test('a model that reasons is asked what it thought; one that does not, nothing', () => {
  let asked = (model: string) =>
    body({ ...req, model, effort: undefined }).reasoning
  assertEquals(asked('gpt-6.2-sol'), { summary: 'auto' })
  assertEquals(asked('o4-mini'), { summary: 'auto' })
  assertEquals(asked('gpt-4.1'), undefined)
})

test("a reply's reasoning summaries are its thought, a paragraph a part", () => {
  assertEquals(
    thought([
      {
        type: 'reasoning',
        summary: [
          { type: 'summary_text', text: 'Theo asked for a guide.' },
          { type: 'summary_text', text: ' Reply to his message. ' },
        ],
      },
      { type: 'reasoning', summary: [] },
      { type: 'message', content: [{ type: 'output_text', text: 'a' }] },
    ]),
    'Theo asked for a guide.\n\nReply to his message.',
  )
  assertEquals(thought([{ type: 'reasoning', summary: [] }]), undefined)
})

test('completed items come back neutral; reasoning is dropped', () => {
  assertEquals(
    items([
      { type: 'reasoning', summary: [] },
      {
        type: 'message',
        content: [{ type: 'output_text', text: 'a' }, {
          type: 'output_text',
          text: 'b',
        }],
      },
      { type: 'function_call', call_id: 'c', name: 'echo', arguments: '{}' },
    ]),
    [
      { kind: 'assistant', text: 'ab' },
      { kind: 'call', id: 'c', name: 'echo', args: '{}' },
    ],
  )
})

let sse = (...events: unknown[]) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')

let serving = (status: number, text: string) => {
  let asked: { url: string; headers: Headers; body: unknown }[] = []
  let fetcher = (url: string | URL | Request, init?: RequestInit) => {
    asked.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    })
    return Promise.resolve(
      new Response(text, {
        status,
        headers: { 'content-type': 'text/event-stream' },
      }),
    )
  }
  return { asked, fetcher: fetcher as typeof fetch }
}

let codex = { token: 't', account: 'acct', base: 'https://x.test/codex' }

test('the Codex endpoint is sent no field it refuses', async () => {
  let asked: Record<string, unknown>[] = []
  let model = responses({
    credential: () => ({ ...codex, base: CODEX }),
    fetch: (_url, init) => {
      let body = JSON.parse(String(init?.body))
      asked.push(body)
      let refused = [
        'max_output_tokens',
        'prompt_cache_options',
        'prompt_cache_breakpoint',
      ].find((key) => JSON.stringify(body).includes(`"${key}"`))
      return Promise.resolve(
        refused
          ? new Response(
            JSON.stringify({ detail: `Unsupported parameter: ${refused}` }),
            { status: 400 },
          )
          : new Response(sse({
            type: 'response.completed',
            response: { id: 'summary', model: 'm', status: 'completed' },
          })),
      )
    },
  })
  let reply = await model({
    model: 'gpt-6.2-sol',
    instructions: 'Be brief.',
    cachePrefix: { key: 'operator', length: 9, retention: 43_200 },
    items: [{ kind: 'user', text: 'Summarize this transcript.' }],
    tools: [],
    tokens: 4096,
  })
  assertEquals(reply.id, 'summary')
  assertEquals(asked.length, 1)
})

test('a streamed reply is read to its end', async () => {
  let { asked, fetcher } = serving(
    200,
    sse(
      { type: 'response.created' },
      { type: 'response.output_text.delta', delta: 'do' },
      {
        type: 'response.output_item.done',
        item: {
          type: 'message',
          content: [{ type: 'output_text', text: 'done' }],
        },
      },
      {
        type: 'response.completed',
        response: {
          id: 'r1',
          model: 'm-2',
          status: 'completed',
          usage: {
            input_tokens: 1000,
            output_tokens: 20,
            total_tokens: 1020,
            input_tokens_details: { cached_tokens: 800 },
            output_tokens_details: { reasoning_tokens: 10 },
          },
        },
      },
    ),
  )
  let model = responses({ credential: () => codex, fetch: fetcher })
  let reply = await model(req)
  assertEquals(reply, {
    id: 'r1',
    model: 'm-2',
    items: [{ kind: 'assistant', text: 'done' }],
    usage: {
      input_tokens: 1000,
      output_tokens: 20,
      total_tokens: 1020,
      cached_tokens: 800,
      reasoning_tokens: 10,
    },
  })
  assertEquals(asked[0].url, 'https://x.test/codex/responses')
  assertEquals(asked[0].headers.get('authorization'), 'Bearer t')
  assertEquals(asked[0].headers.get('chatgpt-account-id'), 'acct')
  assertEquals((asked[0].body as { store: boolean }).store, false)
})

test('a reply stopped at its output limit is cut, its last call as far as written', async () => {
  let { fetcher } = serving(
    200,
    sse(
      {
        type: 'response.output_item.done',
        item: {
          type: 'function_call',
          call_id: 'k',
          name: 'f',
          arguments: '{"a',
          status: 'incomplete',
        },
      },
      {
        type: 'response.incomplete',
        response: {
          id: 'r1',
          model: 'm',
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
        },
      },
    ),
  )
  let reply = await responses({ credential: () => codex, fetch: fetcher })(req)
  assertEquals([reply.cut, reply.items], [true, [
    { kind: 'call', id: 'k', name: 'f', args: '{"a' },
  ]])
})

test('the Codex endpoint is told which conversation a request continues', async () => {
  let done = sse({
    type: 'response.completed',
    response: { id: 'r1', model: 'm', status: 'completed' },
  })
  let sent = async (
    base: string,
    conversation?: string,
    forkedFrom?: string,
  ) => {
    let { asked, fetcher } = serving(200, done)
    let model = responses({
      credential: () => ({ ...codex, base }),
      fetch: fetcher,
    })
    await model({ ...req, anchor: undefined, conversation, forkedFrom })
    return asked[0].headers.get('session_id')
  }
  assertEquals(await sent(CODEX, 's1'), 's1')
  // A fork reads the prefix its parent cached, found under the parent's id.
  assertEquals(await sent(CODEX, 's2', 's1'), 's1')
  assertEquals(await sent(CODEX), null)
  assertEquals(await sent('https://api.openai.com/v1', 's1'), null)
})

test('a refusal, a failed stream and no credential are errors', async () => {
  let refused = serving(
    400,
    JSON.stringify({
      error: { code: 'model_not_found', message: 'gone' },
    }),
  )
  let e = await assertRejects(
    () => responses({ credential: () => codex, fetch: refused.fetcher })(req),
    ModelError,
    'HTTP 400 — gone',
  )
  assertEquals(e.code, 'model_not_found')

  let dead = serving(200, sse({ type: 'response.failed', response: {} }))
  e = await assertRejects(
    () =>
      responses({
        credential: () => codex,
        fetch: dead.fetcher,
        pause: () => Promise.resolve(),
      })(req),
    ModelError,
  )
  assertEquals([e.code, e.retry], ['failed', { after: 0 }])

  e = await assertRejects(
    () =>
      responses({
        credential: () => Promise.reject(new Error('nobody home')),
        fetch: dead.fetcher,
        pause: () => Promise.resolve(),
      })(req),
    ModelError,
    'nobody home',
  )
  assertEquals(e.code, 'no_credential')

  let idle = serving(200, '')
  let questions = { plan: { type: 'noul' as const, instructions: '?' } }
  e = await assertRejects(
    () =>
      responses({ credential: () => codex, fetch: idle.fetcher })({
        ...req,
        questions,
      }),
    ModelError,
  )
  assertEquals([e.code, idle.asked], ['questions', []])
})

test('an API key and a ChatGPT bearer identify their own endpoint', () => {
  let env = (vars: Record<string, string>) => (n: string) => vars[n]
  assertEquals(fromEnv(env({ OPENAI_API_KEY: 'k' })), {
    token: 'k',
    base: 'https://api.openai.com/v1',
  })
  assertEquals(fromEnv(env({})), undefined)
  let token = 'header.' + btoa(JSON.stringify({
    'https://api.openai.com/auth': { chatgpt_account_id: 'acct' },
  })).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') + '.sig'
  assertEquals(fromChatGPT(token), {
    token,
    account: 'acct',
    base: 'https://chatgpt.com/backend-api/codex',
  })
  assertThrows(() => fromChatGPT('bad.token'), Error, 'no account')
})

test('the Model shares refresh, redacted frame hooks, store, and anchor policy', async () => {
  let attempts = 0
  let seen: unknown[] = []
  let model = responses({
    credential: () => ({ ...codex, token: 'old-key' }),
    refresh: () => ({ ...codex, token: 'new-key' }),
    store: true,
    redact: true,
    event: (frame) => seen.push(frame.delta),
    fetch: (_url, init) => {
      assertEquals(JSON.parse(String(init?.body)).store, true)
      if (++attempts == 1) {
        return Promise.resolve(new Response('', { status: 401 }))
      }
      assertEquals(
        new Headers(init?.headers).get('authorization'),
        'Bearer new-key',
      )
      return Promise.resolve(
        new Response(sse(
          { type: 'response.output_text.delta', delta: 'new-key' },
          {
            type: 'response.completed',
            response: { id: 'r1', model: 'm', status: 'completed' },
          },
        )),
      )
    },
  })
  let reply = await model(req)
  assertEquals(seen[0], '[redacted]')
  assertEquals(model.mark!(reply), {
    openai: { response_id: 'r1', cache_expires_at: null },
  })
  assertEquals(model.anchor!(model.mark!(reply)), 'r1')
  assertEquals(
    responses({ credential: () => codex }).anchor!(model.mark!(reply)),
    undefined,
  )
})

test('a reply the API no longer holds refuses its anchor as UNANCHORED', async () => {
  let refusing = (error: Record<string, unknown>) =>
    responses({
      credential: () => ({ token: 'k', base: 'https://api.openai.com/v1' }),
      store: true,
      fetch: () => Promise.resolve(Response.json({ error }, { status: 400 })),
    })
  let gone = {
    message: "Previous response with id 'r0' not found.",
    type: 'invalid_request_error',
    param: 'previous_response_id',
    code: 'previous_response_not_found',
  }
  let code = (model: ReturnType<typeof refusing>, r: Request) =>
    model(r).then(() => 'answered', (e) => [e.name, e.code].join(' '))
  let unanchored = `ModelError ${UNANCHORED}`
  assertEquals(await code(refusing(gone), req), unanchored)
  assertEquals(await code(refusing({ ...gone, code: null }), req), unanchored)
  // Without an anchor the same refusal is the caller's defect.
  assertEquals(
    await code(refusing({ ...gone, code: null }), {
      ...req,
      anchor: undefined,
    }),
    'ResponseError invalid_request_error',
  )
})

test('the Model maps the shared watchdog to ModelError', async () => {
  let time = clock()
  let model = responses({
    credential: () => codex,
    stallMs: 20,
    retries: 0,
    clock: time,
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')))
      }),
  })
  let error = assertRejects(() => model(req), ModelError, 'transport stalled')
  await time.advance(20)
  assertEquals((await error).code, 'stalled')
})

test('usage keeps missing counts unknown and rejects invalid counts', () => {
  assertEquals(tokenUsage(undefined), {})
  assertEquals(tokenUsage({}), {})
  assertEquals(tokenUsage({ input_tokens: 42 }), {
    usage: { input_tokens: 42 },
  })
  assertEquals(
    tokenUsage({
      input_tokens: -1,
      output_tokens: 1.5,
      total_tokens: '3',
      input_tokens_details: { cached_tokens: 0 },
    }),
    { usage: { cached_tokens: 0 } },
  )
  assertEquals(
    tokenUsage({
      input_tokens: 3015,
      output_tokens: 5,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    }).usage,
    {
      input_tokens: 3015,
      output_tokens: 5,
      cached_tokens: 0,
      cache_write_tokens: 0,
    },
  )
})

test('equivalent tool registries produce an identical request prefix', () => {
  let alpha = {
    name: 'alpha',
    description: 'a',
    parameters: {
      type: 'object',
      properties: { z: { type: 'string' }, a: { type: 'number' } },
    },
  }
  let beta = { name: 'beta', description: 'b', parameters: { type: 'object' } }
  let first = body({ ...req, conversation: 'stable', tools: [beta, alpha] })
  let second = body({
    ...req,
    conversation: 'stable',
    tools: [{
      ...alpha,
      parameters: {
        properties: { a: { type: 'number' }, z: { type: 'string' } },
        type: 'object',
      },
    }, beta],
  })
  assertEquals(JSON.stringify(first), JSON.stringify(second))
  assertEquals(first.prompt_cache_key, 'stable')
  assertEquals(body(req).prompt_cache_key, undefined)
})

test('a Fast response carries the provider’s reported processing tier', async () => {
  let model = responses({
    credential: () => ({ token: 'mock', base: 'https://api.openai.com/v1' }),
    fetch: (_, init) => {
      assertEquals(JSON.parse(String(init?.body)).service_tier, 'fast')
      return Promise.resolve(
        new Response(
          sse({
            type: 'response.completed',
            response: {
              id: 'r',
              model: req.model,
              status: 'completed',
              service_tier: 'priority',
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
      )
    },
  })
  assertEquals(
    (await model({ ...req, serviceTier: 'fast' })).serviceTier,
    'fast',
  )
})

test('prefix expiry is explicit metadata, not stored response lifetime or cached tokens', async () => {
  for (let value of [1791021900, 'bad', undefined]) {
    let model = responses({
      credential: () => ({ token: 'mock', base: 'https://api.openai.com/v1' }),
      fetch: () =>
        Promise.resolve(
          new Response(
            sse({
              type: 'response.completed',
              response: {
                id: 'r',
                model: 'm',
                status: 'completed',
                expires_at: 1791025500,
                ...value !== undefined ? { cache_expires_at: value } : {},
                usage: { input_tokens_details: { cached_tokens: 1000 } },
              },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
        ),
    })
    let reply = await model({ model: 'm', items: [], tools: [] })
    assertEquals(
      model.mark?.(reply, { requestedAt: 1791021600000, retention: 300 })
        ?.openai.cache_expires_at,
      value === 'bad' ? null : '2026-10-03T10:05:00.000Z',
    )
    assertEquals(
      reply.cacheExpiresAt,
      value === undefined
        ? undefined
        : value === 'bad'
        ? null
        : '2026-10-03T10:05:00.000Z',
    )
  }
})

test('Responses caches the shared developer message before space and turn context', () => {
  let shared = 'Platform.'
  let ask: Request = {
    ...req,
    model: 'gpt-6.2-sol',
    anchor: undefined,
    instructions: shared + ' Ada.',
    conversation: 'ada-chat',
    cachePrefix: {
      key: 'operator',
      length: shared.length,
      retention: 43_200,
      tools: [],
    },
    items: [{ kind: 'user', text: 'Find the yak.' }],
    turnContext: [{ kind: 'instruction', text: 'Here now.' }],
  }
  let sent = body(ask)
  assertEquals(sent.tools, [])
  assertEquals(sent.prompt_cache_key, 'operator')
  assertEquals(sent.prompt_cache_options, { mode: 'implicit', ttl: '30m' })
  assertEquals(sent.input, [
    {
      role: 'developer',
      content: [{
        type: 'input_text',
        text: shared,
        prompt_cache_breakpoint: { mode: 'explicit', ttl: '12h' },
      }],
    },
    ...input([{ kind: 'instruction', text: ' Ada.' }]),
    {
      type: 'additional_tools',
      role: 'developer',
      tools: [{ type: 'function', strict: false, ...req.tools[0] }],
    },
    ...input([
      { kind: 'user', text: 'Find the yak.' },
      { kind: 'instruction', text: 'Here now.' },
    ]),
  ])
})

test('an anchored request keeps the cached prefix: no instructions again, and only the tools its anchor lacked', () => {
  let tool = (name: string) => ({
    name,
    description: name,
    parameters: { type: 'object' },
  })
  let ask: Request = {
    ...req,
    model: 'gpt-6.2-sol',
    anchor: 'resp_1',
    instructions: 'Platform. Ada.',
    cachePrefix: {
      key: 'operator',
      length: 9,
      retention: 43_200,
      tools: ['tool_load'],
    },
    tools: ['tool_load', 'echo', 'mail_send'].map(tool),
    held: ['tool_load', 'echo'],
    items: [{ kind: 'user', text: 'Mail Ada.' }],
    turnContext: [],
  }
  let sent = body(ask)
  assertEquals(sent.instructions, undefined)
  assertEquals(sent.previous_response_id, 'resp_1')
  assertEquals(sent.tools, [{
    type: 'function',
    strict: false,
    ...tool('tool_load'),
  }])
  assertEquals(sent.input, [
    {
      type: 'additional_tools',
      role: 'developer',
      tools: [{ type: 'function', strict: false, ...tool('mail_send') }],
    },
    ...input([{ kind: 'user', text: 'Mail Ada.' }]),
  ])
  // Nothing new to declare, nothing declared.
  assertEquals(
    body({ ...ask, held: ['tool_load', 'echo', 'mail_send'] }).input,
    input([{ kind: 'user', text: 'Mail Ada.' }]),
  )
})

test('a cached replay groups adjacent parts and keeps role and tool boundaries', () => {
  let first = { kind: 'user' as const, text: 'Read this image.' }
  let image = {
    kind: 'image' as const,
    mediaType: 'image/png',
    label: 'Attached image',
    bytes: Uint8Array.of(1),
  }
  let call = { kind: 'call' as const, id: 'c', name: 'echo', args: '{}' }
  let result = { kind: 'result' as const, id: 'c', output: 'Read.' }
  let second = { kind: 'user' as const, text: 'What did it say?' }
  let instruction = { kind: 'instruction' as const, text: 'Use the image.' }
  let ask: Request = {
    ...req,
    model: 'gpt-6.2-sol',
    anchor: 'resp_1',
    instructions: 'Platform.',
    cachePrefix: { key: 'operator', length: 9, retention: 43_200 },
    items: [first, image, call, result, second],
    turnContext: [instruction, { ...instruction, text: 'Answer briefly.' }],
  }
  let frames = input([...ask.items, ...ask.turnContext!]) as {
    role?: string
    content?: unknown[]
  }[]
  assertEquals(body(ask).input, [
    { role: 'user', content: [...frames[0].content!, ...frames[1].content!] },
    ...frames.slice(2, 5),
    {
      role: 'developer',
      content: [...frames[5].content!, ...frames[6].content!],
    },
  ])
})
