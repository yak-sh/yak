// The door takes a chat request in the dialect OpenAI-compatible servers
// share, asks OpenAI for it as Chat Completions takes it, answers in both
// shapes, and pays for nothing OpenAI refused.

import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { system } from '@yaks/fp'
import { type Lent, ModelError, type Spending } from '@yaks/model'
import { answer, native, request } from './native.ts'

test('a dialect request is asked of OpenAI as Chat Completions takes it', () => {
  let schema = { type: 'object' }
  let weather = { name: 'weather', parameters: schema }
  let cases: [Record<string, unknown>, Record<string, unknown>][] = [
    [{ prompt: 'hi', max_tokens: 9, temperature: 0, top_p: 1 }, {
      messages: [{ role: 'user', content: 'hi' }],
    }],
    [{
      messages: [],
      tools: [weather],
      response_format: { type: 'json_schema', json_schema: schema },
      chat_template_kwargs: { enable_thinking: true },
    }, {
      messages: [],
      tools: [{ type: 'function', function: weather }],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'answer', schema },
      },
      reasoning_effort: 'low',
    }],
    [{ messages: [], reasoning_effort: 'high', stream: true }, {
      messages: [],
      reasoning_effort: 'high',
    }],
  ]
  for (let [sent, asked] of cases) {
    assertEquals(request(sent, 'gpt-6-luna', 9), {
      model: 'gpt-6-luna',
      reasoning_effort: 'none',
      ...asked,
      max_completion_tokens: 9,
    })
  }
  assertEquals(
    request({ messages: [] }, 'm', 1, 'conv').prompt_cache_key,
    'conv',
  )
})

test('an answer carries the text and calls as the dialect reads them', () => {
  let call = {
    id: 'c',
    function: { name: 'weather', arguments: '{"city":"Paris"}' },
  }
  let out = { choices: [{ message: { content: null, tool_calls: [call] } }] }
  assertEquals(answer(out), {
    ...out,
    response: '',
    tool_calls: [{ name: 'weather', arguments: { city: 'Paris' } }],
  })
})

// The door over a fake OpenAI answering each request with the next of
// `answers`, the last one again once they run out, and what the spending it is
// held to settled at. An answer that is an error is a dropped connection.
let door = (...answers: ([status: number, body: unknown] | Error)[]) => {
  let settled: number[] = [], waits: number[] = [], sent = 0
  let next = () => {
    let answer = answers[Math.min(sent++, answers.length - 1)]
    if (answer instanceof Error) return Promise.reject(answer)
    let [status, body] = answer
    return Promise.resolve(Response.json(body, { status }))
  }
  let lent = {
    fetch: (input: RequestInfo | URL) =>
      String(input).endsWith('.md')
        ? Promise.resolve(new Response('- 1,050,000 context window'))
        : next(),
    env: () => undefined,
    clock: {
      ...system,
      pause: (ms: number) => (waits.push(ms), Promise.resolve()),
    },
  } as unknown as Lent
  let spending: Spending = {
    hold: (quote) =>
      Promise.resolve({
        value: quote(1)!,
        settle: (dollars) => Promise.resolve(settled.push(dollars)),
      }),
  }
  let it = native(lent, { aliases: { asked: 'gpt-6-luna' } }, spending)
  return {
    settled,
    waits,
    sent: () => sent,
    serves: it.serves!,
    run: (model: string) =>
      it.run(model, {
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 10,
      }),
  }
}

test('the door answers only its aliases and pays for what was used', async () => {
  let d = door([200, {
    choices: [{ message: { content: 'Hi.' } }],
    usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
  }])
  assertEquals([d.serves('asked'), d.serves('@cf/other')], [true, false])
  assertEquals((await d.run('asked') as { response: string }).response, 'Hi.')
  // Past 272,000 tokens the whole request is billed at the long rate.
  assertEquals(d.settled, [0.25])
})

test('what OpenAI refuses is heard as whose it is, and costs nothing', async () => {
  for (
    let [status, code, heard, sent] of [
      [400, 'invalid_value', 'bad_request', 1],
      [404, 'model_not_found', 'model', 1],
      [403, 'model_not_found', 'model', 1],
      [429, 'insufficient_quota', 'limit', 1],
      [429, 'project_spend_limit_exceeded', 'limit', 1],
      [429, 'rate_limit_exceeded', 'busy', 3],
      [403, 'unsupported_country_region_territory', 'busy', 3],
    ] as const
  ) {
    let d = door([status, { error: { code, message: 'no' } }])
    let e = await assertRejects(() => d.run('asked'), ModelError)
    assertEquals([e.code, d.settled, d.sent()], [heard, [0], sent])
  }
})

test('a refusal that may pass is asked again, a dropped connection is not', async () => {
  let country = {
    error: {
      code: 'unsupported_country_region_territory',
      message: 'Country, region, or territory not supported',
    },
  }
  let d = door([403, country], [200, {
    choices: [{ message: { content: 'Hi.' } }],
    usage: { prompt_tokens: 0, completion_tokens: 0 },
  }])
  assertEquals((await d.run('asked') as { response: string }).response, 'Hi.')
  assertEquals([d.sent(), d.waits, d.settled], [2, [1000], [0]])

  // A wait too long for a caller to sit through ends the call.
  let long = door([429, {
    error: { code: 'rate_limit_exceeded', message: 'Please try again in 30s.' },
  }])
  let late = await assertRejects(() => long.run('asked'), ModelError)
  assertEquals([late.retry, long.sent()], [{ after: 30_000 }, 1])

  let dropped = door(new Error('reset'))
  let e = await assertRejects(() => dropped.run('asked'), ModelError)
  assertEquals([e.code, dropped.sent(), dropped.settled], ['busy', 1, [0]])
})
