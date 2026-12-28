// What a press on Connections saves, refuses and says.
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { call, integrationEid, registration } from '@yaks/connections'

import { type Said } from '@yaks/connections/connection-acts'

import { KERNEL } from '@yaks/store/meta'
import { connecting, ctxOf, setup } from './desk_fixture_test.ts'

let WEATHER = 'https://api.weather.test'

test('a free space connects three services, refuses a fourth and keeps more it held before', async () => {
  let s = await setup()
  // What the page says of a press, which here is never a sign-in's redirect.
  let said = async (sent: Promise<Response | Said>) => {
    let answer = await sent
    assert(!(answer instanceof Response))
    return answer
  }
  let add = (n: number) =>
    said(s.post({
      do: 'add',
      integration: `Weather ${n}`,
      hosts: `api${n}.weather.test`,
      key: `sk-${n}`,
    }))
  for (let n of [1, 2, 3]) assertEquals((await add(n)).no, false)
  let refused = await add(4)
  assertEquals(refused.no, true)
  assertStringIncludes(
    refused.say,
    'ada is on the free plan, which is 3 connections',
  )
  assertStringIncludes(refused.say, 'adds $100 of building credit')
  // A sign-in is refused before the person is sent to the service.
  await s.at.apply(
    [registration('google', { id: 'yaks', secret: 's' })],
    KERNEL,
  )
  let signin = await said(s.post(
    { do: 'add', integration: 'google-search-console' },
    '?space=ada&enable=google-search-console',
  ))
  assertEquals(signin.say, refused.say)
  assertEquals((await s.shown()).plan?.held, 3)
  let plan = (tier: string) =>
    s.at.apply([{ entity: { eid: s.space.eid }, plan: { tier } }], KERNEL)
  await plan('plus')
  assertEquals((await add(4)).no, false)
  await plan('free')
  assertEquals((await add(5)).no, true)
  let page = await s.shown()
  assertEquals(page.list.map((c) => c.held), Array(4).fill(true))
  assertEquals(page.plan?.held, 4)
})

test('without a vault no key is taken, and the page says so', async () => {
  let s = await setup(false)
  assertEquals(
    await s.post({
      do: 'add',
      integration: 'Weather',
      hosts: 'api.weather.test',
      key: 'k',
    }),
    { say: 'Saving credentials is currently unavailable.', no: true },
  )
  assertEquals((await s.shown()).on, false)
})

test(
  'the directory holds the built integrations, and a space cannot change where their tokens go',
  async () => {
    let s = await setup()
    let hosts = async () => {
      let [b] = await s.at.query(
        line`.entity.eid=${integrationEid('openrouter')}&.integration`,
      )
      let i = b.integration as { hosts: string[]; built: boolean }
      return [i.hosts, i.built]
    }
    assertEquals(await hosts(), [['openrouter.ai'], true])
    let said = await s.post({
      do: 'add',
      integration: 'openrouter',
      hosts: 'evil.test',
      key: 'sk-live',
    })
    assertEquals((said as { no: boolean }).no, true)
    assertEquals(await hosts(), [['openrouter.ai'], true])
  },
)

test('a sign-in whose client cannot return here is neither offered nor begun', async () => {
  let s = await setup()
  let service = (name: string, redirect?: string) => ({
    entity: { eid: integrationEid(name) },
    integration: {
      name,
      built: true,
      hosts: ['api.example.org'],
      authorize: 'https://example.org/authorize',
      token: 'https://example.org/token',
      client_id: 'public',
      ...redirect ? { redirect } : {},
    },
  })
  await s.at.apply([
    service('anywhere'),
    service('looped', 'http://127.0.0.1:1455/auth/callback'),
  ], KERNEL)
  let offered = (await s.shown()).built.map((i) => i.name)
  assertEquals(
    ['anywhere', 'looped', 'openai', 'openai-api'].filter((n) =>
      offered.includes(n)
    ),
    ['anywhere', 'openai-api'],
  )
  let said = await s.post({ do: 'add', integration: 'looped' })
  assert(!(said instanceof Response))
  assertEquals(said.no, true)
  assertStringIncludes(said.say, "can't send you back to this page")
  let sent = await s.post({ do: 'add', integration: 'anywhere' })
  assert(sent instanceof Response)
  assertEquals(sent.status, 303)
})

test('a connection elsewhere is not this page to change', async () => {
  let s = await setup()
  let eid = crypto.randomUUID()
  await s.at.apply([{
    entity: { eid },
    connection: { integration: 'Weather', owner: crypto.randomUUID() },
  }], KERNEL)
  assertEquals(
    await s.post({ do: 'disconnect', connection: eid }),
    {
      say: 'The requested connection is no longer available in the space.',
      no: true,
    },
  )
})

test('a key added with its calls is limited to them, and its owner changes them and takes them off', async () => {
  let s = await setup()
  let add = (calls: string) =>
    s.post({
      do: 'add',
      integration: 'Weather',
      hosts: 'api.weather.test',
      key: 'k',
      calls,
    })
  // A call elsewhere is refused before anything is kept.
  assertEquals(((await add('GET https://evil.test/x')) as Said).no, true)
  assertEquals((await s.shown()).list, [])
  assertEquals(
    ((await add(`get ${WEATHER}/days/{day}\n\n`)) as Said).no,
    false,
  )
  let [one] = (await s.shown()).list
  assertEquals(one.calls, [`GET ${WEATHER}/days/{day}`])
  let sent: string[] = []
  let c = {
    ...ctxOf(s.p.env),
    fetch: (r: Request | URL | string) => {
      sent.push(new URL(new Request(r).url).pathname)
      return Promise.resolve(new Response('ok'))
    },
  }
  let ask = (path: string) => call(c, one.eid, new Request(WEATHER + path))
  let limit = (calls: string) =>
    s.post({ do: 'limit', connection: one.eid, calls })
  await ask('/days/1')
  await assertRejects(() => ask('/keys'), Error, 'limited')
  assertEquals(((await limit(`GET ${WEATHER}/keys`)) as Said).no, false)
  await ask('/keys')
  await assertRejects(() => ask('/days/1'), Error, 'limited')
  assertEquals(((await limit('')) as Said).no, false)
  assertEquals((await s.shown()).list[0].calls, undefined)
  await ask('/days/1')
  assertEquals(sent, ['/days/1', '/keys', '/days/1'])
})

test('only the owner at their own browser changes a limit', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'k',
    calls: `GET ${WEATHER}/days`,
  })
  let [one] = (await s.shown()).list
  for (
    let who of [
      { role: 'editor' as const },
      { role: 'owner' as const, agent: 'Claude' },
      { role: 'owner' as const, render: true as const },
    ]
  ) {
    let form = new FormData()
    form.set('do', 'limit')
    form.set('connection', one.eid)
    form.set('calls', '')
    let said = await connecting(
      new Request('https://yaks.app/manage/connections?space=ada'),
      s.p.env,
      s.space,
      { person: s.person, ...who },
      form,
    )
    assertEquals((said as Said).no, true)
  }
  // Nor does a write of the person's own through the directory.
  await s.at.apply([{ entity: { eid: one.eid }, limited: null }], {
    'x-yak-person': s.person,
    'x-yak-role': 'owner',
  }).catch(() => {})
  await assertRejects(
    () => call(ctxOf(s.p.env), one.eid, new Request(`${WEATHER}/keys`)),
    Error,
    'limited',
  )
})
