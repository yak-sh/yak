import { clock, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { ModelError } from '@yaks/model'
import { ResponseError, responses, transport } from './mod.ts'

let sse = (...events: unknown[]) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''))
let item = (text: string) => ({
  type: 'response.output_item.done',
  item: { type: 'message', content: [{ type: 'output_text', text }] },
})
let complete = () =>
  sse(item('done'), {
    type: 'response.completed',
    response: { id: 'r', model: 'm', status: 'completed' },
  })
let broken = () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.error(new TypeError('error reading a body from connection'))
      },
    }),
  )
// The shape a busy backend actually sends: a 200 stream ending in
// response.failed, the capacity code inside the response's error object.
let overloaded = () =>
  sse({
    type: 'response.failed',
    response: {
      error: { code: 'server_is_overloaded', message: 'the server is busy' },
    },
  })
let credentials = {
  get: () => ({ token: 'fake', base: 'https://fake.test/v1' }),
}
let req = { model: 'm', input: [] }

test('transient failures replay the same request and keep only successful items', async () => {
  for (
    let [index, failure] of [
      () => {
        throw Object.assign(new Error('reset'), { code: 'ECONNRESET' })
      },
      broken,
      () => sse(item('discard this attempt')),
      () => new Response(null, { status: 200 }),
      () => new Response('', { status: 503 }),
      () => new Response('', { status: 429, headers: { 'retry-after': '2' } }),
    ].entries()
  ) {
    let calls: RequestInit[] = []
    let pauses: number[] = []
    let shapes = 0
    let client = transport({
      credentials,
      shape: (r) => {
        shapes++
        return r
      },
      pause: (ms) => {
        pauses.push(ms)
        return Promise.resolve()
      },
      fetch: (_url, init) => {
        calls.push(init!)
        return Promise.resolve(calls.length == 1 ? failure() : complete())
      },
    })
    let out = await client.run(req)
    assertEquals(calls.length, 2)
    assertEquals(shapes, 1)
    assertEquals(calls[0].body, calls[1].body)
    assertEquals(new Headers(calls[0].headers), new Headers(calls[1].headers))
    assertEquals(out.items, [item('done').item])
    assertEquals(pauses.length, 1)
    assertEquals(pauses[0], index == 5 ? 2000 : 1000)
  }
})

test('three body-read failures become one ModelError, or a retry succeeds quietly', async () => {
  for (let failures of [1, 3]) {
    let calls = 0
    let pauses: number[] = []
    let model = responses({
      credential: credentials.get,
      pause: (ms) => {
        pauses.push(ms)
        return Promise.resolve()
      },
      fetch: () => Promise.resolve(++calls <= failures ? broken() : complete()),
    })
    let ask = () => model({ model: 'm', items: [], tools: [] })
    if (failures == 1) {
      assertEquals((await ask()).items, [{ kind: 'assistant', text: 'done' }])
    } else {
      let error = await assertRejects(ask, ModelError, 'error reading a body')
      assertEquals(error.code, 'transport')
      assertEquals(error.retry, { after: 0 })
    }
    assertEquals(calls, failures == 1 ? 2 : 3)
    assertEquals(pauses, failures == 1 ? [1000] : [1000, 4000])
  }
})

let capacityCases = [
  [overloaded, 1000],
  [
    () => sse({ type: 'error', code: 'overloaded_error', message: 'busy' }),
    1000,
  ],
  // A body naming its class in `type` with a null `code`, over a 4xx.
  [() =>
    new Response(JSON.stringify({ error: { type: 'server_error' } }), {
      status: 400,
    }), 1000],
  [
    () =>
      new Response(
        JSON.stringify({ error: { code: 'rate_limit_exceeded' } }),
        {
          status: 400,
          headers: { 'retry-after': '3' },
        },
      ),
    3000,
  ],
] as const
let capacity = capacityCases.map(([make, wait]) => {
  let failure = make(), success = complete()
  let calls = 0
  let pauses: number[] = []
  let client = transport({
    credentials,
    pause: (ms) => {
      pauses.push(ms)
      return Promise.resolve()
    },
    fetch: () => Promise.resolve(++calls == 1 ? failure : success),
  })
  return { client, wait, pauses, calls: () => calls }
})

test('a capacity code is transient however it arrives, whatever the status', async () => {
  for (let { client, wait, pauses, calls } of capacity) {
    assertEquals((await client.run(req)).items, [item('done').item])
    assertEquals(calls(), 2)
    assertEquals(pauses, [wait])
  }
})

test('a stream the provider failed is asked again, after the wait a rate limit names', async () => {
  for (
    let [error, wait] of [
      // What the Codex backend sent on 2026-10-01: a code of `unknown`.
      [{ code: 'unknown', message: 'An error occurred' }, 1000],
      [{
        code: 'rate_limit_exceeded',
        message: 'Rate limit reached. Please try again in 1.898s.',
      }, 1898],
    ] as const
  ) {
    let calls = 0
    let pauses: number[] = []
    let client = transport({
      credentials,
      pause: (ms) => {
        pauses.push(ms)
        return Promise.resolve()
      },
      fetch: () =>
        Promise.resolve(
          ++calls == 1
            ? sse({ type: 'response.failed', response: { error } })
            : complete(),
        ),
    })
    assertEquals((await client.run(req)).items, [item('done').item])
    assertEquals([calls, pauses], [2, [wait]])
  }
})

test('a blocked request may pass when asked again; an invalid one may not', async () => {
  let failed = (message: string) => ({
    type: 'response.failed',
    response: { error: { type: 'invalid_request_error', code: null, message } },
  })
  let asking = (message: string, onSubmit?: () => Promise<void>) => {
    let calls = 0
    let model = responses({
      credential: credentials.get,
      pause: () => Promise.resolve(),
      fetch: () =>
        Promise.resolve(++calls == 1 ? sse(failed(message)) : complete()),
    })
    return model({ model: 'm', items: [], tools: [], onSubmit }).then(
      () => ['answered', calls],
      (e) => [e.name, e.code, e.retry, e.response?.body, calls],
    )
  }
  assertEquals(await asking('Request blocked.'), ['answered', 2])
  // A caller that records its submission asks again itself, told that it may.
  assertEquals(await asking('Request blocked.', () => Promise.resolve()), [
    'ModelError',
    'request_blocked',
    { after: 0 },
    JSON.stringify(failed('Request blocked.')),
    1,
  ])
  let invalid = await asking('No tool output found for function call call_9.')
  assertEquals([invalid[0], invalid[1], invalid.at(-1)], [
    'ResponseError',
    'invalid_request_error',
    1,
  ])
})

test('a refusal of the country a request left from may pass when asked again; another 403 may not', async () => {
  let asking = (code: string, onSubmit?: () => Promise<void>) => {
    let calls = 0
    let model = responses({
      credential: credentials.get,
      pause: () => Promise.resolve(),
      fetch: () =>
        Promise.resolve(
          ++calls == 1
            ? Response.json({ error: { code, message: 'refused' } }, {
              status: 403,
            })
            : complete(),
        ),
    })
    return model({ model: 'm', items: [], tools: [], onSubmit }).then(
      () => ['answered', calls],
      (e) => [e.code, e.retry, calls],
    )
  }
  let country = 'unsupported_country_region_territory'
  assertEquals(await asking(country), ['answered', 2])
  // A caller that records its submission asks again itself, told that it may.
  assertEquals(await asking(country, () => Promise.resolve()), [
    country,
    { after: 0 },
    1,
  ])
  assertEquals(await asking('model_not_found'), [
    'model_not_found',
    undefined,
    1,
  ])
})

test('a failure says what the provider said, and keeps what it sent', async () => {
  let failed = {
    type: 'response.failed',
    response: {
      id: 'resp_1',
      status: 'failed',
      error: {
        code: 'rate_limit_exceeded',
        message: 'Rate limit reached. Please try again in 2s.',
      },
    },
  }
  let model = responses({
    credential: credentials.get,
    retries: 0,
    fetch: () =>
      Promise.resolve(
        new Response(`data: ${JSON.stringify(failed)}\n\n`, {
          headers: {
            'x-codex-primary-used-percent': '21',
            'x-codex-turn-state': 'opaque',
          },
        }),
      ),
  })
  let e = await assertRejects(
    () => model({ model: 'm', items: [], tools: [] }),
    ModelError,
  )
  assertEquals(
    [e.code, e.message, e.retry],
    [
      'rate_limit_exceeded',
      'responses: failed — rate_limit_exceeded: Rate limit reached. Please ' +
      'try again in 2s. (rate limited; asked to wait 2s)',
      { after: 2000 },
    ],
  )
  assertEquals(e.response, {
    body: JSON.stringify(failed),
    headers: { 'x-codex-primary-used-percent': '21' },
  })
})

test('an overloaded backend recovers with no error, or exhausts into exactly one', async () => {
  for (let mode of ['recover', 'exhaust', 'unauthorized'] as const) {
    let calls = 0
    let pauses: number[] = []
    let model = responses({
      credential: credentials.get,
      pause: (ms) => {
        pauses.push(ms)
        return Promise.resolve()
      },
      fetch: () => {
        calls++
        if (mode == 'unauthorized') {
          return Promise.resolve(new Response('', { status: 401 }))
        }
        return Promise.resolve(
          mode == 'exhaust' || calls == 1 ? overloaded() : complete(),
        )
      },
    })
    let ask = () => model({ model: 'm', items: [], tools: [] })
    if (mode == 'recover') {
      assertEquals((await ask()).items, [{ kind: 'assistant', text: 'done' }])
    } else await assertRejects(ask, ModelError)
    assertEquals(calls, mode == 'recover' ? 2 : mode == 'exhaust' ? 3 : 1)
    assertEquals(
      pauses,
      mode == 'recover' ? [1000] : mode == 'exhaust' ? [1000, 4000] : [],
    )
  }
})

test('a spent usage allowance is the provider’s no: one ask, its own code', async () => {
  for (
    let error of [
      {
        type: 'usage_limit_reached',
        message: 'The usage limit has been reached',
      },
      {
        code: 'insufficient_quota',
        message: 'You exceeded your current quota',
      },
    ]
  ) {
    let calls = 0
    let model = responses({
      credential: credentials.get,
      pause: () => Promise.reject(new Error('must not retry')),
      fetch: () => {
        calls++
        return Promise.resolve(
          new Response(JSON.stringify({ error }), { status: 429 }),
        )
      },
    })
    let refused = await assertRejects(
      () => model({ model: 'm', items: [], tools: [] }),
      ModelError,
    )
    assertEquals(
      [calls, refused.code, refused.retry],
      [1, error.type ?? error.code, undefined],
    )
  }
})

// An answer that fails the ask at once: the provider is never asked again.
let once = async (response: () => Response) => {
  let calls = 0
  let client = transport({
    credentials,
    pause: () => {
      throw new Error('must not retry')
    },
    fetch: () => {
      calls++
      return Promise.resolve(response())
    },
  })
  await assertRejects(() => client.run(req), ResponseError)
  assertEquals(calls, 1)
}

test('HTTP auth and validation fail fast', async () => {
  await once(() => new Response('', { status: 401 }))
  await once(() => new Response(broken().body, { status: 401 }))
  await once(() => new Response('', { status: 400 }))
})

test('malformed SSE fails fast', () =>
  once(() => new Response('data: {bad}\n\n')))

test('provider failures fail fast', async () => {
  await once(() =>
    sse({
      type: 'response.failed',
      response: { error: { code: 'context_length_exceeded' } },
    })
  )
  await once(() =>
    sse({
      type: 'response.failed',
      response: { error: { code: 'project_spend_limit_exceeded' } },
    })
  )
  await once(() => sse({ type: 'response.incomplete' }))
})

test('hook defects fail fast', async () => {
  let client = transport({
    credentials,
    fetch: () => Promise.resolve(complete()),
  })
  await assertRejects(
    () =>
      client.run(req, {
        event: () => {
          throw new Error('hook defect')
        },
      }),
    Error,
    'hook defect',
  )
})

test('Retry-After accepts seconds and HTTP dates and caps large waits', async () => {
  for (
    let [header, expected] of [['2', 2000], ['999999', 60_000], [
      'invalid',
      1000,
    ], ['0', 1000]] as const
  ) {
    let waits: number[] = []
    let client = transport({
      credentials,
      pause: (ms) => {
        waits.push(ms)
        return Promise.resolve()
      },
      fetch: () =>
        Promise.resolve(
          new Response('', { status: 429, headers: { 'retry-after': header } }),
        ),
    })
    await assertRejects(() => client.run(req))
    assertEquals(waits, [expected, Math.max(expected, 4000)])
  }
  let waits: number[] = []
  let time = clock(Date.parse('Wed, 28 Oct 2026 12:00:00 GMT'))
  let client = transport({
    credentials,
    retries: 1,
    clock: time,
    pause: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
    fetch: () =>
      Promise.resolve(
        new Response('', {
          status: 429,
          headers: {
            'retry-after': new Date(time.now() + 30_000).toUTCString(),
          },
        }),
      ),
  })
  await assertRejects(() => client.run(req))
  assertEquals(waits, [30_000])
})

test('stop during backoff cancels the wait and prevents another attempt', async () => {
  let stop = new AbortController()
  let calls = 0
  let client = transport({
    credentials,
    pause: () => {
      stop.abort()
      return new Promise(() => {})
    },
    fetch: () => {
      calls++
      return Promise.resolve(broken())
    },
  })
  await assertRejects(
    () => client.run(req, { signal: stop.signal }),
    DOMException,
  )
  assertEquals(calls, 1)
})

// A bus that connects and goes silent, or never answers at all: the watchdog
// aborts the attempt, and the next one is as clean as a dropped connection.
let silent = (init?: RequestInit) =>
  new Promise<Response>((_ok, no) =>
    init?.signal?.addEventListener(
      'abort',
      () => no(new DOMException('aborted', 'AbortError')),
    )
  )

test('a stall is transient: the attempt after it completes the turn', async () => {
  let time = clock()
  let calls = 0
  let pauses: number[] = []
  let client = transport({
    credentials,
    stallMs: 20,
    clock: time,
    pause: (ms) => {
      pauses.push(ms)
      return Promise.resolve()
    },
    fetch: (_url, init) =>
      ++calls == 1 ? silent(init) : Promise.resolve(complete()),
  })
  let ran = client.run(req)
  await time.advance(20)
  assertEquals((await ran).items, [item('done').item])
  assertEquals(calls, 2)
  assertEquals(pauses, [1000])
})

// The incident of 2026-09-10 (T-37332): every attempt answered 503 inside five
// seconds, and the Session settled `failed` over a blip.
test('an outage is waited out while patience remains, then gives up', async () => {
  for (let outage of [8, Infinity]) {
    let calls = 0
    let pauses: number[] = []
    let client = transport({
      credentials,
      patienceMs: 600_000,
      pause: (ms) => {
        pauses.push(ms)
        return Promise.resolve()
      },
      fetch: () =>
        Promise.resolve(
          ++calls <= outage ? new Response('', { status: 503 }) : complete(),
        ),
    })
    if (outage == 8) {
      assertEquals((await client.run(req)).items, [item('done').item])
      assertEquals(calls, 9)
      assertEquals(pauses, [
        1000,
        4000,
        16_000,
        60_000,
        60_000,
        60_000,
        60_000,
        60_000,
      ])
    } else {
      await assertRejects(() => client.run(req), ResponseError, 'HTTP 503')
      // Backoff is capped at a minute, and the waiting stops at the patience.
      assertEquals(pauses.at(-1), 60_000)
      assert(pauses.reduce((a, b) => a + b, 0) >= 600_000)
    }
  }
})

test('a reply through the Codex backend carries the plan readings its headers gave, a refusal too', async () => {
  let headers = {
    'x-codex-primary-window-minutes': '10080',
    'x-codex-primary-used-percent': '21',
    'x-codex-primary-reset-at': '1792967691',
    'x-codex-credits-has-credits': '0',
    'x-codex-credits-unlimited': 'false',
  }
  let week = {
    provider: 'codex',
    account: 'acct',
    window: 10080,
    used: 21,
    overage: false,
    resets: '2026-10-25T22:34:51.000Z',
  }
  let answering = (body: string, status = 200) =>
    responses({
      credential: credentials.get,
      retries: 0,
      account: 'acct',
      fetch: () => Promise.resolve(new Response(body, { status, headers })),
    })({ model: 'm', items: [], tools: [] })
  let completed = {
    type: 'response.completed',
    response: { id: 'r1', model: 'm', status: 'completed' },
  }
  let reply = await answering(`data: ${JSON.stringify(completed)}\n\n`)
  assertEquals(reply.limits, [week])
  let e = await assertRejects(
    () => answering('{"error":{"code":"usage_limit_reached"}}', 429),
    ModelError,
  )
  assertEquals(e.limits, [week])
})
