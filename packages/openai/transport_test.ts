// The Responses client against scripted SSE: provider drift and secret
// boundaries are transport facts, so every case stops before runner logic.
import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import {
  ResponseEvent,
  ResponseFault,
  type ResponseOptions,
  transport,
} from './mod.ts'

let responses = (options: ResponseOptions) =>
  transport({ ...options, redact: true })

let sse = (...events: unknown[]) =>
  new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    {
      headers: {
        'content-type': 'text/event-stream',
        'x-ratelimit-remaining-requests': '9',
      },
    },
  )

let complete = (
  items: Record<string, unknown>[] = [],
  extra: Record<string, unknown> = {},
) =>
  sse(
    { type: 'response.created', response: { status: 'in_progress' } },
    ...items.map((item) => ({ type: 'response.output_item.done', item })),
    {
      type: 'response.completed',
      response: {
        status: 'completed',
        model: 'gpt-5.6-sol-2026-08-01',
        usage: {
          input_tokens: 12,
          input_tokens_details: { cached_tokens: 5 },
          output_tokens: 7,
          output_tokens_details: { reasoning_tokens: 3 },
        },
        ...extra,
      },
    },
  )

let auth = (
  refresh?: () => Promise<{ token: string; account?: string; base?: string }>,
) => ({
  get: () => Promise.resolve({ token: 'secret-old', account: 'acct-1' }),
  refresh,
})

test('responses keeps completed items, replay state, usage, and deltas', async () => {
  let init: RequestInit | undefined
  let streamed: string[] = []
  let client = responses({
    credentials: auth(),
    id: () => 'request-1',
    fetch: (_input, value) => {
      init = value
      return Promise.resolve(sse(
        { type: 'response.output_text.delta', delta: 'hi' },
        {
          type: 'response.output_item.done',
          item: {
            type: 'reasoning',
            id: 'reason-1',
            encrypted_content: 'opaque',
          },
        },
        {
          type: 'response.output_item.done',
          item: {
            type: 'message',
            id: 'message-1',
            phase: 'final_answer',
            content: [{ type: 'output_text', text: 'hi' }],
          },
        },
        {
          type: 'response.completed',
          response: {
            status: 'completed',
            model: 'gpt-5.6-sol-2026-08-01',
            output: [],
            usage: {
              input_tokens: 12,
              input_tokens_details: { cached_tokens: 5 },
              output_tokens: 7,
              output_tokens_details: { reasoning_tokens: 3 },
            },
          },
        },
      ))
    },
  })
  let out = await client.run({
    model: 'gpt-5.6-sol',
    instructions: 'developer words',
    input: [{
      role: 'user',
      content: [
        { type: 'input_text', text: 'hello' },
        { type: 'input_image', image_url: 'data:image/png;base64,eA==' },
      ],
    }],
    tools: [{ type: 'function', name: 'marker' }],
    parallel_tool_calls: true,
    reasoning: { effort: 'high' },
    context_management: [{ type: 'compaction', compact_threshold: 1000 }],
    prompt_cache_key: 'stable',
  }, { event: (event) => streamed.push(event.type) })

  let headers = new Headers(init?.headers)
  let body = JSON.parse(String(init?.body))
  assertEquals(headers.get('authorization'), 'Bearer secret-old')
  assertEquals(headers.get('chatgpt-account-id'), 'acct-1')
  assertEquals(headers.get('x-client-request-id'), 'request-1')
  assertEquals(String(init?.body).includes('secret-old'), false)
  assertEquals(body.store, false)
  assertEquals(body.stream, true)
  assertEquals(body.include, ['reasoning.encrypted_content'])
  assertEquals(body.instructions, 'developer words')
  assertEquals(body.input[0].content[1].type, 'input_image')
  assertEquals(body.parallel_tool_calls, true)
  assertEquals(body.reasoning, { effort: 'high' })
  assertEquals(body.context_management, [{
    type: 'compaction',
    compact_threshold: 1000,
  }])
  assertEquals(body.prompt_cache_key, 'stable')
  assertEquals(streamed[0], 'response.output_text.delta')
  assertEquals(out.items.map((item) => item.type), ['reasoning', 'message'])
  assertEquals(out.items[1].phase, 'final_answer')
  assertEquals(out.usage, {
    input: 12,
    cached: 5,
    output: 7,
    reasoning: 3,
    raw: {
      input_tokens: 12,
      input_tokens_details: { cached_tokens: 5 },
      output_tokens: 7,
      output_tokens_details: { reasoning_tokens: 3 },
    },
  })
  assertEquals(out.limits, { 'x-ratelimit-remaining-requests': '9' })
})

test('responses round trips a correlated function result without provider state', async () => {
  let bodies: Record<string, unknown>[] = []
  let call = {
    type: 'function_call',
    id: 'item-1',
    call_id: 'call-1',
    name: 'marker',
    arguments: '{"value":1}',
  }
  let other = {
    ...call,
    id: 'item-2',
    call_id: 'call-2',
    arguments: '{"value":2}',
  }
  let replies = [
    complete([call, other]),
    complete([{
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'done' }],
    }]),
  ]
  let client = responses({
    credentials: auth(),
    fetch: (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return Promise.resolve(replies.shift()!)
    },
  })
  let first = await client.run({ model: 'gpt-5.6-sol', input: ['start'] })
  await client.run({
    model: 'gpt-5.6-sol',
    input: [
      ...first.items,
      { type: 'function_call_output', call_id: 'call-1', output: 'ok' },
      { type: 'function_call_output', call_id: 'call-2', output: 'also ok' },
    ],
  })
  assertEquals(bodies[1].input, [
    call,
    other,
    { type: 'function_call_output', call_id: 'call-1', output: 'ok' },
    { type: 'function_call_output', call_id: 'call-2', output: 'also ok' },
  ])
  assertEquals('previous_response_id' in bodies[1], false)
})

test('responses retains well-formed unknown events and items by name', async () => {
  let future = { type: 'response.future.delta', payload: { x: 1 } }
  let item = { type: 'future_item', payload: { y: 2 } }
  let client = responses({
    credentials: auth(),
    fetch: () =>
      Promise.resolve(sse(
        future,
        { type: 'response.output_item.done', item },
        {
          type: 'response.completed',
          response: { status: 'completed', model: 'future-model' },
        },
      )),
  })
  let out = await client.run({ model: 'wanted', input: [] })
  assertEquals(out.unknown, [future])
  assertEquals(out.unknownItems, [item])
  assertEquals(out.items, [item])
})

test('responses rejects malformed stream data and missing item types', async () => {
  let malformed = responses({
    credentials: auth(),
    fetch: () => Promise.resolve(new Response('data: {no}\n\n')),
  })
  await assertRejects(
    () => malformed.run({ model: 'm', input: [] }),
    Error,
    'malformed SSE data',
  )

  let noType = responses({
    credentials: auth(),
    fetch: () =>
      Promise.resolve(sse(
        { type: 'response.output_item.done', item: { id: 'x' } },
        {
          type: 'response.completed',
          response: { status: 'completed', model: 'm' },
        },
      )),
  })
  await assertRejects(
    () => noType.run({ model: 'm', input: [] }),
    Error,
    'completed item has no type',
  )
})

test('responses scrubs failed-stream evidence and credential errors', async () => {
  let failed = responses({
    credentials: auth(),
    pause: () => Promise.resolve(),
    fetch: () =>
      Promise.resolve(sse(
        { type: 'response.future.delta', value: 'secret-old' },
        {
          type: 'response.output_item.done',
          item: { type: 'message', content: 'before failure' },
        },
        {
          type: 'response.failed',
          response: {
            status: 'failed',
            error: { code: 'schema_changed', message: 'acct-1 secret-old' },
          },
        },
      )),
  })
  let error = await assertRejects(
    () => failed.run({ model: 'm', input: [] }),
  ) as ResponseFault
  assertEquals(
    error.message,
    'responses: failed — schema_changed: [redacted] [redacted]',
  )
  assertEquals(error.body?.includes('secret-old'), false)
  assertEquals(error.code, 'schema_changed')
  assertEquals(error.items?.length, 1)
  assertEquals(JSON.stringify(error.evidence).includes('secret-old'), false)
  assertEquals(JSON.stringify(error.evidence).includes('acct-1'), false)

  let attempts = 0
  let waits: number[] = []
  let recovered = responses({
    credentials: {
      get: () =>
        ++attempts == 1
          ? Promise.reject(new Error('secret-old'))
          : Promise.resolve({ token: 'secret-new' }),
    },
    retries: 2,
    pause: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
    fetch: () =>
      Promise.resolve(sse({
        type: 'response.completed',
        response: { status: 'completed', model: 'm' },
      })),
  })
  assertEquals((await recovered.run({ model: 'm', input: [] })).model, 'm')
  assertEquals(attempts, 2)
  assertEquals(waits, [200])

  attempts = 0
  waits = []
  let unavailable = responses({
    credentials: {
      get: () => {
        attempts++
        return Promise.reject(new Error('secret-old'))
      },
    },
    retries: 2,
    pause: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
    fetch: () => {
      throw Error('credential failure reached HTTP')
    },
  })
  let bare = await assertRejects(
    () => unavailable.run({ model: 'm', input: [] }),
    Error,
    'credential unavailable',
  )
  assertEquals(attempts, 3)
  assertEquals(waits, [200, 400])
  // The source's own diagnosis stays out of it — a credential error can carry
  // the credential ('secret-old' here) — but its hint, which the source wrote,
  // is what a human needs and rides the fault (T-35017).
  assertEquals(bare.message.includes('secret-old'), false)
  let hinted = responses({
    credentials: {
      get: () => Promise.reject(new Error('secret-old')),
      hint: 'sign in again: somewhere',
    },
    pause: () => Promise.resolve(),
    fetch: () => {
      throw Error('credential failure reached HTTP')
    },
  })
  await assertRejects(
    () => hinted.run({ model: 'm', input: [] }),
    Error,
    'responses: credential unavailable — sign in again: somewhere',
  )
})

test('responses fails an incomplete response with its reason, unless it stopped at its output limit', async () => {
  let run = (reason: string) =>
    responses({
      credentials: auth(),
      fetch: () =>
        Promise.resolve(sse({
          type: 'response.incomplete',
          response: {
            model: 'm',
            status: 'incomplete',
            incomplete_details: { reason },
          },
        })),
    }).run({ model: 'm', input: [] })
  let error = await assertRejects(() => run('content_filter')) as ResponseFault
  assertEquals(error.message, 'responses: incomplete — content_filter')
  assertEquals(error.code, 'content_filter')
  assertEquals((await run('max_output_tokens')).cut, true)
})

test('responses refreshes once on 401 and never returns credentials', async () => {
  let calls = 0
  let refreshed = 0
  let observed: ResponseEvent[] = []
  let client = responses({
    credentials: {
      get: () =>
        Promise.resolve({
          token: 'secret-old',
          account: 'acct-1',
          base: 'https://chatgpt.example/codex',
        }),
      refresh: (stale) => {
        assertEquals(stale.token, 'secret-old')
        refreshed++
        return Promise.resolve({
          token: 'secret-new',
          base: 'https://api.example/v1',
        })
      },
    },
    fetch: (input, init) => {
      calls++
      let headers = new Headers(init?.headers)
      if (calls == 1) {
        assertEquals(input, 'https://chatgpt.example/codex/responses')
        assertEquals(headers.get('authorization'), 'Bearer secret-old')
        return Promise.resolve(
          new Response(
            '{"error":{"code":"expired","message":"secret-old acct-1"}}',
            { status: 401 },
          ),
        )
      }
      assertEquals(input, 'https://api.example/v1/responses')
      assertEquals(headers.get('authorization'), 'Bearer secret-new')
      assertEquals(headers.get('chatgpt-account-id'), null)
      return Promise.resolve(sse(
        {
          type: 'response.output_text.delta',
          delta: 'secret-old secret-new acct-1 safe',
        },
        {
          type: 'response.completed',
          response: { status: 'completed', model: 'served' },
        },
      ))
    },
  })
  let out = await client.run(
    { model: 'm', input: [] },
    { event: (event) => observed.push(event) },
  )
  assertEquals(calls, 2)
  assertEquals(refreshed, 1)
  assertEquals(JSON.stringify(out).includes('secret-'), false)
  assertEquals(JSON.stringify(out).includes('acct-'), false)
  assertEquals(JSON.stringify(observed).includes('secret-'), false)
  assertEquals(JSON.stringify(observed).includes('acct-'), false)
  assertEquals(
    observed[0].delta,
    '[redacted] [redacted] [redacted] safe',
  )
})

test('responses names 429 limits after bounded retries without echoing secrets', async () => {
  let calls = 0
  let client = responses({
    credentials: auth(),
    pause: () => Promise.resolve(),
    fetch: () => {
      calls++
      return Promise.resolve(
        new Response(
          '{"error":{"code":"rate_limit","message":"secret-old"}}',
          {
            status: 429,
            headers: {
              'retry-after': '2',
              'x-ratelimit-remaining-requests': '0',
              'x-request-id': 'private-trace',
            },
          },
        ),
      )
    },
  })
  let error = await assertRejects(
    () => client.run({ model: 'm', input: [] }),
  ) as ResponseFault
  assertEquals(calls, 3)
  // The body message rides into the fault message, redacted along the way.
  assertEquals(
    error.message,
    'responses: HTTP 429 — [redacted] (rate limited; asked to wait 2s)',
  )
  assertEquals(
    error.body,
    '{"error":{"code":"rate_limit","message":"[redacted]"}}',
  )
  assertEquals(error.code, 'rate_limit')
  assertEquals(error.retry, { after: 2000 })
  assertEquals(error.limits, {
    'retry-after': '2',
    'x-ratelimit-remaining-requests': '0',
  })
  assertEquals(JSON.stringify(error).includes('secret-old'), false)
  assertEquals(JSON.stringify(error).includes('private-trace'), false)
})

test('responses carries a 400 body reason into the fault message', async () => {
  // The poisoned-session 400: the machine `code` is null, the class lives in
  // `type`, and the whole complaint lives in `message`. The stamp keeps only
  // .message, so the reason must ride there or the failure is
  // undiagnosable (T-16887).
  let client = responses({
    credentials: auth(),
    fetch: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: {
              message:
                'No tool output found for function call call_9 (acct-1).',
              type: 'invalid_request_error',
              code: null,
            },
          }),
          { status: 400 },
        ),
      ),
  })
  let error = await assertRejects(
    () => client.run({ model: 'm', input: [] }),
  ) as ResponseFault
  assertEquals(
    error.message,
    'responses: HTTP 400 — No tool output found for function call ' +
      'call_9 ([redacted]).',
  )
  assertEquals(error.status, 400)
  assertEquals(error.code, 'invalid_request_error')
  assertEquals(JSON.stringify(error).includes('acct-1'), false)
})

test('responses retries bounded server failures before reading events', async () => {
  let calls = 0
  let pauses: number[] = []
  let client = responses({
    credentials: auth(),
    retries: 2,
    pause: (ms) => {
      pauses.push(ms)
      return Promise.resolve()
    },
    fetch: () => {
      calls++
      return Promise.resolve(
        calls < 3
          ? new Response('', { status: calls == 1 ? 500 : 503 })
          : complete(),
      )
    },
  })
  await client.run({ model: 'm', input: [] })
  assertEquals(calls, 3)
  assertEquals(pauses, [1000, 4000])
})

test('responses retries a network interruption with bounded evidence', async () => {
  let calls = 0
  let client = responses({
    credentials: auth(),
    retries: 1,
    pause: () => Promise.resolve(),
    fetch: () => {
      calls++
      return Promise.reject(
        new TypeError(
          'request to https://fake.test/v1/responses?key=secret-old failed',
          {
            cause: Object.assign(new Error('connection closed for acct-1'), {
              code: 'ECONNRESET',
            }),
          },
        ),
      )
    },
  })
  let error = await assertRejects(
    () => client.run({ model: 'm', input: [] }),
  ) as ResponseFault
  assertEquals(calls, 2)
  assertEquals(
    error.message,
    'responses: transport failed — TypeError: request to [endpoint] failed' +
      ' <- ECONNRESET: connection closed for [redacted]',
  )
  assertEquals(JSON.stringify(error).includes('secret-old'), false)
  assertEquals(JSON.stringify(error).includes('acct-1'), false)
})

test('responses aborts an active stream without retrying', async () => {
  let controller = new AbortController()
  let calls = 0
  let client = responses({
    credentials: auth(),
    fetch: (_input, init) => {
      calls++
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new TextEncoder().encode(
                'data: {"type":"response.created"}\n\n',
              ))
              init?.signal?.addEventListener('abort', () => {
                stream.error(new DOMException('cancelled', 'AbortError'))
              })
            },
          }),
        ),
      )
    },
  })
  let run = client.run(
    { model: 'm', input: [] },
    {
      signal: controller.signal,
      event: (_event: ResponseEvent) => controller.abort(),
    },
  )
  let error = await assertRejects(() => run, DOMException)
  assertEquals(error, controller.signal.reason)
  assertEquals(calls, 1)
})

let hang = (init?: RequestInit) =>
  new ReadableStream({
    start(stream) {
      stream.enqueue(
        new TextEncoder().encode('data: {"type":"response.created"}\n\n'),
      )
      init?.signal?.addEventListener('abort', () =>
        stream.error(new DOMException('aborted', 'AbortError')))
      // and then never another frame — a bus that connected and went silent
    },
  })

test('responses fails a connect that never returns a response', async () => {
  let time = clock()
  let client = responses({
    credentials: auth(),
    // A stall is transient now (retry_test), so these measure the fault.
    retries: 0,
    stallMs: 20,
    clock: time,
    fetch: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')))
      }),
  })
  let error = assertRejects(() => client.run({ model: 'm', input: [] }))
  await time.advance(20)
  assertEquals(
    (await error as ResponseFault).message,
    'responses: transport stalled',
  )
})

test('responses fails a stream that stalls after connecting', async () => {
  let time = clock()
  let client = responses({
    credentials: auth(),
    // A stall is transient now (retry_test), so these measure the fault.
    retries: 0,
    stallMs: 20,
    clock: time,
    fetch: (_input, init) => Promise.resolve(new Response(hang(init))),
  })
  let error = assertRejects(() => client.run({ model: 'm', input: [] }))
  await time.advance(20)
  assertEquals(
    (await error as ResponseFault).message,
    'responses: stream stalled',
  )
})

test('reach counts any HTTP answer as connected and names the endpoint', async () => {
  let seen: { url: string; init?: RequestInit } | undefined
  let client = responses({
    credentials: auth(),
    base: 'https://bus.example/v1',
    // Even an unauthorized answer proves the bus is up; only a network throw is
    // unreachable. A wedged bus that never answers is the timeout case below.
    fetch: (input, init) => {
      seen = { url: String(input), init }
      return Promise.resolve(new Response('', { status: 401 }))
    },
  })
  assertEquals(await client.reach(), true)
  assertEquals(seen?.url, 'https://bus.example/v1/models')
  assertEquals(seen?.init?.method, 'GET')
  assertEquals(
    new Headers(seen?.init?.headers).get('authorization'),
    'Bearer secret-old',
  )
})

test('reach reads a network failure as unreachable', async () => {
  let client = responses({
    credentials: auth(),
    fetch: () => Promise.reject(new Error('secret-old getaddrinfo ENOTFOUND')),
  })
  assertEquals(await client.reach(), false)
})

test('reach is unreachable without a credential', async () => {
  let calls = 0
  let client = responses({
    credentials: { get: () => Promise.reject(new Error('signed out')) },
    fetch: () => {
      calls++
      return Promise.resolve(new Response(''))
    },
  })
  assertEquals(await client.reach(), false)
  assertEquals(calls, 0)
})

test('responses keeps a caller stop distinct from a stall', async () => {
  let controller = new AbortController()
  let client = responses({
    credentials: auth(),
    // A deadline far longer than the run so only the caller's stop fires; the
    // relay aborts the transport but leaves the verdict a stop, not a stall.
    stallMs: 60_000,
    fetch: (_input, init) => Promise.resolve(new Response(hang(init))),
  })
  let run = client.run(
    { model: 'm', input: [] },
    {
      signal: controller.signal,
      event: (_event: ResponseEvent) => controller.abort(),
    },
  )
  await assertRejects(() => run, DOMException, 'aborted')
})

test('redaction is opt-in and remembers credentials across runs', async () => {
  for (let redact of [false, true]) {
    let turn = 0
    let observed: ResponseEvent[] = []
    let client = transport({
      redact,
      credentials: {
        get: () => ({ token: ++turn == 1 ? 'old-key' : 'new-key' }),
      },
      fetch: () =>
        Promise.resolve(sse(
          { type: 'response.output_text.delta', delta: 'old-key new-key' },
          {
            type: 'response.completed',
            response: { status: 'completed', model: 'm' },
          },
        )),
    })
    await client.run({ model: 'm', input: [] })
    await client.run({ model: 'm', input: [] }, {
      event: (e) => observed.push(e),
    })
    assertEquals(
      observed[0].delta,
      redact ? '[redacted] [redacted]' : 'old-key new-key',
    )
  }
})

test('a second 401 fails without refreshing again and keeps the request id', async () => {
  let refreshed = 0
  let ids: (string | null)[] = []
  let client = transport({
    credentials: {
      get: () => ({ token: 'old-key' }),
      refresh: () => {
        refreshed++
        return { token: 'new-key' }
      },
    },
    id: () => 'stable-id',
    fetch: (_url, init) => {
      ids.push(new Headers(init?.headers).get('x-client-request-id'))
      return Promise.resolve(new Response('', { status: 401 }))
    },
  })
  let error = await assertRejects(() =>
    client.run({ model: 'm', input: [] })
  ) as ResponseFault
  assertEquals(error.status, 401)
  assertEquals(refreshed, 1)
  assertEquals(ids, ['stable-id', 'stable-id'])
})

test('watchdog bounds both a missing first frame and a stalled HTTP error body', async () => {
  let time = clock()
  for (let status of [200, 400]) {
    let client = transport({
      credentials: auth(),
      retries: 0,
      stallMs: 20,
      clock: time,
      fetch: (_url, init) =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(stream) {
                init?.signal?.addEventListener('abort', () =>
                  stream.error(new DOMException('aborted', 'AbortError')))
              },
            }),
            { status },
          ),
        ),
    })
    let stalled = assertRejects(
      () => client.run({ model: 'm', input: [] }),
      Error,
      'stream stalled',
    )
    await time.advance(20)
    await stalled
  }
})

test('count asks the input token count with only the fields that make the input', async () => {
  let asked: [string, Record<string, unknown>][] = []
  let client = responses({
    credentials: auth(),
    fetch: (input, init) => {
      asked.push([String(input), JSON.parse(String(init?.body))])
      return Promise.resolve(Response.json({ input_tokens: 86 }))
    },
  })
  let n = await client.count({
    model: 'gpt-6.2-sol',
    instructions: 'Be brief.',
    input: 'And three in Asia.',
    tools: [{ type: 'function', name: 'lookup' }],
    previous_response_id: 'resp_1',
    reasoning: { effort: 'high' },
    max_output_tokens: 400,
    prompt_cache_key: 'stable',
    prompt_cache_options: { mode: 'implicit', ttl: '30m' },
  })
  assertEquals(n, 86)
  assertEquals(asked, [['https://api.openai.com/v1/responses/input_tokens', {
    model: 'gpt-6.2-sol',
    instructions: 'Be brief.',
    input: 'And three in Asia.',
    tools: [{ type: 'function', name: 'lookup' }],
    previous_response_id: 'resp_1',
    reasoning: { effort: 'high' },
  }]])
})
