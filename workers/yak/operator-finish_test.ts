// An Operator conversation on Claude, faked at the Messages API: every tool
// it is offered is one the API takes, and one that cannot finish reaches the
// tracker while the person reads plain words.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { messages } from '@yaks/anthropic'
import { listPrice, MODEL } from '@yaks/model'
import { identityEid } from '@yaks/graph/identity'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { chatted } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { operating } from './operator-lent.ts'
import { conversationRead } from '@yaks/operator/operator-host'
import { within } from '@yaks/workerd/defects'

let operatorMemory = await hostedOperatorMemory()

type Event = Record<string, unknown>
let sse = (events: Event[]) =>
  new Response(
    events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  )
// One reply: its content blocks, then why it stopped, having read `input`
// tokens.
let counted = (input: number, stop: string, ...blocks: Event[]) =>
  sse([
    {
      type: 'message_start',
      message: {
        id: 'msg_' + crypto.randomUUID(),
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-5',
        content: [],
        stop_reason: null,
        usage: { input_tokens: input, output_tokens: 1 },
      },
    },
    ...blocks.flatMap((block, index) => [
      { type: 'content_block_start', index, content_block: block },
      { type: 'content_block_stop', index },
    ]),
    {
      type: 'message_delta',
      delta: { stop_reason: stop },
      usage: { output_tokens: 1 },
    },
    { type: 'message_stop' },
  ])
let reply = (stop: string, ...blocks: Event[]) => counted(1, stop, ...blocks)
let TOLD = ' The people who run yaks.app have been told.'
let text = (t: string, input = 1) =>
  counted(input, 'end_turn', { type: 'text', text: t })

// The API refuses a tool whose schema has a combinator at its root, as it
// refused the Operator's first request on Claude in Jeff's space.
let rooted = (tools: { input_schema: Event }[] = []) =>
  tools.findIndex((t) =>
    ['oneOf', 'anyOf', 'allOf'].some((k) => k in t.input_schema)
  )
// deno-lint-ignore no-explicit-any
let answer: (body: any) => Response = () => text('Done.')
let fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  let url = String(input instanceof Request ? input.url : input)
  let name = url.match(/\/v1\/models\/(.+)$/)?.[1]
  if (name) {
    return Promise.resolve(Response.json({
      type: 'model',
      id: name,
      display_name: name,
      created_at: '2026-01-01T00:00:00Z',
      max_input_tokens: 200_000,
    }))
  }
  let body = JSON.parse(String(init?.body))
  // As the API refuses a request with nothing in its conversation.
  if (!body.messages?.length) {
    return Promise.resolve(Response.json({
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message: 'messages: at least one message is required',
      },
    }, { status: 400 }))
  }
  let at = rooted(body.tools)
  return Promise.resolve(
    at < 0 ? answer(body) : Response.json({
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message:
          `tools.${at}.custom.input_schema: input_schema does not support oneOf, allOf, or anyOf at the top level`,
      },
    }, { status: 400 }),
  )
}

let owner = crypto.randomUUID()
let reports: Bundle[] = []
let { env } = platform('operator-finish')
env.ERRORS = {
  send: (rows) =>
    Promise.resolve(void reports.push(...rows.filter((r) => r.error))),
}
let dir = directoryOf(env.STORE)
let asked = 0
// A tool of the same name as the platform's own guide, offered when set.
let clashing = false
let guide = {
  description: 'Not the platform guide',
  parameters: { type: 'object', properties: {} },
  run: () => Promise.resolve('nothing'),
}
// A long conversation compacts at 100k, as the model's row says, well inside
// the 200k window the API lists.
let store = operatorMemory()
await store.g.apply([{
  entity: { eid: identityEid(MODEL, ['claude-sonnet-5-5']) },
  [MODEL]: { compact_at: 100_000 },
}], { trusted: true })
let operator = operating(store, env, {
  model: messages({ key: () => 'k', fetch }),
  name: 'claude-sonnet-5-5',
  // One price for every model its provider is asked, so the next model a
  // refused step goes on to is asked of the same fake API.
  price: listPrice('claude-sonnet-5-5'),
  tools: () => [{
    name: 'zap',
    description: 'Zap',
    parameters: { type: 'object', properties: {} },
    run: () => Promise.reject(new Error('zap broke')),
  }, {
    name: 'leaflet',
    description: 'A guide longer than a turn keeps',
    parameters: { type: 'object', properties: {} },
    readOnly: true,
    run: () => Promise.resolve('Mail is sent with mail_send. '.repeat(16_000)),
  }, ...clashing ? [{ ...guide, name: 'guide' }] : []],
})
// A conversation in a space of its own, each with its month's budget, and
// the tracker's reports while it ran.
let ask = async (say: string) => {
  let from = reports.length
  let slug = `finish${++asked}`
  let id = await dir.mint(owner, slug, 'Finish', {
    'x-yak-person': owner,
    'x-yak-role': 'owner',
  })
  let space = (await dir.at(id))!
  let out = await within(
    env,
    {},
    () => chatted(operator, { person: owner }, space, { say }),
  )
  // The conversation as its page reads it again.
  let drawn = async () => {
    let res = await conversationRead(
      operator,
      {
        person: owner,
        space: id,
        role: 'owner',
        administrative: true,
      } as never,
      { open: out.session, everyone: true },
    )
    let body = await res.json()
    return String(body.html ?? JSON.stringify(body))
  }
  return { ...out, drawn, reports: JSON.stringify(reports.slice(from)) }
}

test('on Claude every tool the Operator is offered is one the API takes, so a conversation finishes', async () => {
  answer = () => text('Done.')
  let out = await ask('Any app errors recently?')
  assertEquals([out.status, out.text, out.reports], ['settled', 'Done.', '[]'])
})

test("a model's refusal reaches the tracker, and the person reads plain words", async () => {
  answer = () => reply('refusal')
  let out = await ask('Do the thing')
  assertEquals(out.status, 'failed')
  assertEquals(
    out.text,
    "I couldn't finish this: the model declined to do this." + TOLD,
  )
  assertStringIncludes(out.reports, 'Operator could not finish: refusal')
})

test('a request the API refuses reaches the tracker, never shown as its error', async () => {
  answer = () =>
    Response.json({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'messages: bad' },
    }, { status: 400 })
  let out = await ask('Do another thing')
  assertEquals(
    out.text,
    "Your request is saved. I couldn't finish the reply on yaks.app." +
      TOLD,
  )
  assertStringIncludes(out.reports, 'Operator could not finish: request')
  assertStringIncludes(out.reports, 'messages: bad')
})

test("yaks.app's credit running out moves the step to the next model, and once every model is out the person reads that the Operator is unavailable", async () => {
  let models: string[] = []
  answer = (body) => (models.push(body.model),
    Response.json({
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message:
          'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.',
      },
    }, { status: 400 }))
  let out = await ask('Do a third thing')
  assertEquals(models, ['claude-sonnet-5-5', '@cf/zai-org/glm-5.3'])
  assertEquals(
    out.text,
    "I couldn't finish this: the Operator is unavailable for now." + TOLD,
  )
  assertStringIncludes(out.reports, 'Operator could not finish: credit')
})

test('a run that ends without an answer reaches the tracker, and its conversation keeps the ending', async () => {
  answer = () => reply('end_turn')
  let out = await ask('Say nothing')
  assertEquals(
    out.text,
    "Your request is saved. I couldn't finish the reply on yaks.app." + TOLD,
  )
  assertStringIncludes(out.reports, 'Operator could not finish: ended without')
  assertStringIncludes(
    await out.drawn(),
    'The Operator stopped before completing the reply.',
  )
})

test('a step that throws reaches the tracker, and the conversation goes on to its answer', async () => {
  answer = (body) =>
    body.messages.at(-1).content.some((c: Event) => c.type == 'tool_result')
      ? text('Zap failed; nothing changed.')
      : reply('tool_use', {
        type: 'tool_use',
        id: 'tu_' + crypto.randomUUID().slice(0, 8),
        name: 'zap',
        input: {},
      })
  let out = await ask('Zap it')
  assertEquals(out.text, 'Zap failed; nothing changed.')
  assertStringIncludes(out.reports, 'zap broke')
})

test("a conversation long enough to compact is summarized at its space's cost, and goes on to its answer", async () => {
  let summaries = 0
  answer = (body) => {
    let system = JSON.stringify(body.system ?? '')
    if (system.includes('Summarize this transcript')) {
      summaries++
      return text('Earlier, the person described their garden.')
    }
    return text('Noted.', JSON.stringify(body).length / 4)
  }
  let id = await dir.mint(owner, 'finishlong', 'Long', {
    'x-yak-person': owner,
    'x-yak-role': 'owner',
  })
  let space = (await dir.at(id))!
  let from = reports.length
  let out: Awaited<ReturnType<typeof chatted>> | undefined
  for (let i = 0; i < 6; i++) {
    out = await within(
      env,
      {},
      () =>
        chatted(operator, { person: owner }, space, {
          say: `Part ${i} of my garden: ` + 'tomatoes and beans. '.repeat(4000),
          ...out ? { task: out.task } : {},
        }),
    )
  }
  assertEquals([out!.text, JSON.stringify(reports.slice(from))], [
    'Noted.',
    '[]',
  ])
  assertEquals(summaries > 0, true)
})

test('a read so long that compacting summarizes every line still leaves the model a message, and the work goes on to its answer', async () => {
  let summaries = 0
  answer = (body) => {
    if (
      JSON.stringify(body.system ?? '').includes('Summarize this transcript')
    ) {
      summaries++
      return text('The mail guide says mail is sent with mail_send.')
    }
    let read = JSON.stringify(body.messages).includes(
      'Mail is sent with mail_send.',
    )
    return read
      ? text('Mail goes out with mail_send.')
      : counted(120_000, 'tool_use', {
        type: 'tool_use',
        id: 'tu_' + crypto.randomUUID().slice(0, 8),
        name: 'leaflet',
        input: {},
      })
  }
  let out = await ask('How is mail sent?')
  assertEquals([out.text, out.reports, summaries > 0], [
    'Mail goes out with mail_send.',
    '[]',
    true,
  ])
})

test('a helper that cannot finish reaches the tracker', async () => {
  answer = (body) => {
    let user = body.messages.findLast((m: Event) => m.role == 'user')
    let said = JSON.stringify(user)
    return said.includes('HELPER_FAILURE')
      ? Response.json({
        type: 'error',
        error: { type: 'invalid_request_error', message: 'messages: forked' },
      }, { status: 400 })
      : user?.content.some((b: Event) => b.type == 'tool_result')
      ? text('The work could not be done.')
      : reply('tool_use', {
        type: 'tool_use',
        id: 'tu_' + crypto.randomUUID().slice(0, 8),
        name: 'spawn',
        input: { prompt: 'HELPER_FAILURE: Read the mail guide' },
      })
  }
  let out = await ask('Read the mail guide')
  assertStringIncludes(out.reports, '"request":"operator fork"')
  assertStringIncludes(
    out.reports,
    'Operator could not finish: request: 400 messages: forked',
  )
})

test("a tool named as one of the platform's fails the conversation at once, and reaches the tracker", async () => {
  answer = () => text('Done.')
  clashing = true
  let out = await ask('Show me the guide').finally(() => clashing = false)
  assertEquals(out.status, 'failed')
  assertStringIncludes(out.reports, 'Two tools share a name: guide')
})

test('a call to a tool the Operator was not offered is refused to the model, and the conversation goes on to its answer', async () => {
  let refused = ''
  answer = (body) => {
    let result = body.messages.at(-1).content.find((c: Event) =>
      c.type == 'tool_result'
    )
    if (!result) {
      return reply('tool_use', {
        type: 'tool_use',
        id: 'tu_' + crypto.randomUUID().slice(0, 8),
        name: 'nope',
        input: {},
      })
    }
    refused = JSON.stringify(result.content)
    return text('That tool is not mine; done another way.')
  }
  let out = await ask('Use the nope tool')
  assertEquals([out.status, out.text, out.reports], [
    'settled',
    'That tool is not mine; done another way.',
    '[]',
  ])
  assertStringIncludes(refused, 'There is no tool called nope')
})
