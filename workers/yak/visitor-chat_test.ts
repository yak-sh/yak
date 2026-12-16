// A page uses the app door. Only the provider is substituted. The model
// requests a save and the store runs the command with the visitor's standing.
import { mint } from '@yaks/graph'
import { jsonFrames } from '@yaks/model/sse'
import { choosing } from '@yaks/platform/operator-model'
import { COOKIE, seal } from '@yaks/platform/token'
import { equal, ok, test } from '@yaks/testing'
import type { Chat } from '@yaks/ux/conversation'
import * as apps from './apps.ts'
import { vale } from './models-probe.ts'
import { as as signedIn, visit } from './serving-probe.ts'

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
  equal(tools(0), ['add_program'])
  ok((await v.spent()).meter!.visitors! > 0)
  await set('signed-in')
  equal((await chat(guest)).status, 401)
  command = 'add_notebook'
  let second = await send(signed)
  equal(second.lines.map((l) => l.text), [ask.say, 'Open result', 'Saved.'])
  equal(tools(2), ['add_notebook', 'add_program'])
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
