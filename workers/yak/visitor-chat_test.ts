// A page uses the app door. Only the provider is substituted. The model
// requests a save and the store runs the command with the visitor's standing.
import { connect, need } from '@yaks/connections'
import { mint } from '@yaks/graph'
import { jsonFrames } from '@yaks/model/sse'
import type { D1Like } from '@yaks/d1'
import { choosing } from '@yaks/operator/operator-model'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { COOKIE } from '@yaks/platform/cookie'
import { seal } from '@yaks/platform/seal'
import { line } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import type { Chat } from '@yaks/ux/conversation'
import { d1 } from '../../packages/d1/testing.ts'
import * as apps from './apps.ts'
import { ctxOf } from './connections.ts'
import { seeding } from './directory.ts'
import { vale } from './testing.ts'
import { ADA } from '../../packages/serving/model_testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { as as signedIn } from '../../packages/identity/testing.ts'
import { meta } from './speaks.ts'

let component = (floor?: string) => ({
  component: true,
  type: 'object',
  floor,
  properties: { source: { type: 'string' } },
})

test('embedded Operator chat saves and shares only as the visitor and charges their allowance', async () => {
  let command = 'add_program'
  let v = await vale((_, n) =>
    n % 2
      ? {
        response: '',
        tool_calls: [{
          name: command,
          arguments: { title: 'Pulse', source: '1011' },
        }],
        usage: { prompt_tokens: 100, completion_tokens: 10 },
      }
      : {
        response: 'Saved.',
        usage: { prompt_tokens: 100, completion_tokens: 10 },
      }, {
    access: 'open',
    manifest: {
      $defs: {
        program: component(),
        notebook: component('person'),
        review: component('editor'),
      },
    },
  })
  let { env, dir } = v
  let via = mint(), person = mint()
  let cookie = async (via: string) =>
    `${COOKIE}=${await seal('browser', {
      via,
      exp: Math.floor(Date.now() / 1000) + 60,
    }, env.SESSION_SECRET!)}`
  let guest = await cookie(via)
  let signed = await signedIn(person)
  let chat = (
    cookie: string,
    input?: object,
    query = '',
    accept = 'application/json',
  ) =>
    apps.fetch(
      visit('/vale/api/operator/chat' + query, {
        headers: { cookie, 'content-type': 'application/json', accept },
        ...input ? { method: 'POST', body: JSON.stringify(input) } : {},
      }),
      env,
    )
  let set = (chat: string) =>
    dir.stamp({ entities: [{ entity: { eid: v.app.eid }, app: { chat } }] })
  let ask = { say: 'Save a pulse program.', share: '#s={eid}' }
  let send = async (who: string, input: object = ask) => {
    let r = await chat(who, input)
    let data = await r.json()
    equal(r.status, 202, JSON.stringify(data))
    await v.settled()
    return await (await chat(who)).json() as Chat
  }
  await dir.stamp({
    entities: [
      { entity: { eid: person }, person: {} },
      ...choosing({
        entity: { eid: mint() },
        model: { name: '@cf/deepseek-ai/deepseek-v4.1-flash-1017' },
      }, 'workers-ai'),
    ],
  })
  equal((await chat(guest, ask)).status, 403)
  await set('signed-in')
  equal((await chat(guest, ask)).status, 401)
  equal(
    (await chat(signed, { say: 'test', share: 'https://other.example/{eid}' }))
      .status,
    400,
  )
  await set('anyone')
  let result = await send(guest)
  equal(
    result.lines.map((l) => l.text),
    [ask.say, 'Open result', 'Saved.'],
    JSON.stringify(result),
  )
  let [saved] = await v.read('.program&*', null)
  equal(saved.program, { source: '1011' })
  equal((saved.created as { via: string }).via, via)
  equal(
    result.lines[1].link,
    'https://ada.yaks.app/vale/#s=' + saved.entity.eid,
  )
  let first = await chat('')
  equal(first.status, 200)
  let other = first.headers.get('set-cookie')!.split(';')[0]
  equal((await (await chat(other)).json()).lines, [])
  equal((await chat(other, { ...ask, thread: result.thread })).status, 409)
  equal((await (await chat(guest, undefined, '?agent=Tutor')).json()).lines, [])
  equal(await v.read('.entry&*', null, via), [])
  let stream = await chat(guest, undefined, '', 'text/event-stream')
  equal(stream.status, 200)
  let events = await Array.fromAsync(
    jsonFrames(stream.body!, (_, why) => Error(why)),
  )
  equal(events, [result])
  let tools = (n: number) =>
    (v.asked[n].input.tools as { function: { name: string } }[]).map((t) =>
      t.function.name
    ).sort()
  equal(tools(0), ['add_program', 'tool_call'])
  ok((await v.spent()).meter!.visitors! > 0)
  await set('signed-in')
  equal((await chat(guest)).status, 401)
  command = 'add_notebook'
  let second = await send(signed)
  equal(second.lines.map((l) => l.text), [ask.say, 'Open result', 'Saved.'])
  equal(tools(2), ['add_notebook', 'add_program', 'tool_call'])
  let [note] = await v.read('.notebook&*', person)
  equal((note.created as { by: string }).by, person)
  await dir.stamp({
    entities: [{
      entity: { eid: (await v.spent()).eid },
      visitor_share: { percent: 0 },
    }],
  })
  ok((await send(signed)).error?.includes('visitors'))
  equal(v.asked.length, 4)
  await set('off')
  equal((await chat(signed, ask)).status, 403)
})

test('a free space’s app chat asks a model its plan pays for, on keys only connections hold', async () => {
  let asked: string[] = []
  let v = await vale(() => ({}), {
    access: 'open',
    env: {
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(9))),
      MODEL_FETCH: async (input, init) => {
        let req = new Request(input, init)
        if (req.method == 'GET') {
          return req.url.endsWith('/v1/models')
            ? Response.json({ data: [{ id: 'gpt-6-luna' }] })
            : new Response('1,050,000 context window')
        }
        let { model } = await req.json()
        // A token count goes out before the reply it sizes.
        if (req.url.endsWith('/v1/responses')) asked.push(model)
        return new Response(
          [{
            type: 'response.output_item.done',
            item: {
              type: 'message',
              content: [{ type: 'output_text', text: 'aye' }],
            },
          }, {
            type: 'response.completed',
            response: {
              id: 'r-1',
              model,
              status: 'completed',
              usage: {
                input_tokens: 100,
                output_tokens: 10,
                input_tokens_details: { cache_write_tokens: 0 },
              },
            },
          }].map((event) => 'data: ' + JSON.stringify(event) + '\n\n')
            .join(''),
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    },
  })
  await seeding(meta(v.env))
  let c = ctxOf(v.env)
  let [platform] = await c.graph.read(line`.app.store=${PLATFORM_STORE}&*`)
  for (
    let [binding, key] of [
      ['OPENAI_API_KEY', 'images-key'],
      ['OPENAI_MODELS_KEY', 'models-key'],
    ]
  ) {
    let made = await c.graph.apply(
      await need(c.graph.read, {
        owner: String((platform.app as { space: string }).space),
        app: platform.entity.eid,
        integration: 'openai-api',
        binding,
        separate: true,
      }),
    )
    await connect(c, made.find((b) => b.connection)!.entity.eid, { key })
  }
  await v.dir.stamp({
    entities: [{ entity: { eid: v.app.eid }, app: { chat: 'signed-in' } }],
  })
  let cookie = await signedIn(ADA)
  let chat = (input?: object) =>
    apps.fetch(
      visit('/vale/api/operator/chat', {
        headers: { cookie, 'content-type': 'application/json' },
        ...input ? { method: 'POST', body: JSON.stringify(input) } : {},
      }),
      v.env,
    )
  equal((await chat({ say: 'Hello' })).status, 202)
  await v.settled()
  let said = await (await chat()).json() as Chat
  equal(said.error, undefined)
  equal(said.lines.map((l) => l.text), ['Hello', 'aye'])
  equal(asked, ['gpt-6-luna'])
})
