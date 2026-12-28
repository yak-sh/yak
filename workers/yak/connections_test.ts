// The connections page's verbs and the webhook door, over the in-process
// platform with the D1 stand-in as its vault: a pasted key ends up in the
// vault and nowhere else, a seal's state reaches the page, an app calls out
// with it only as its link allows, and a webhook lands in the app's store only
// when its signature holds.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import {
  connectionsWords,
  pageOf,
  pageRow,
} from '@yaks/connections/connections-page'
import { integrationLogo } from '@yaks/platform/routes'
import { type Line, line } from '@yaks/query'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  BrokerError,
  brokerKey,
  call,
  CONNECTION,
  envOf,
  integrationEid,
  listing,
  need,
  registration,
  USES,
} from '@yaks/connections'
import { edgeEid, link } from '@yaks/edge'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { barred, type Hold } from '@yaks/connections/hold'
import {
  callback,
  connecting,
  connectionNamed,
  connectionsOf,
  connectionsRow,
  ctxOf,
  hook as receiveHook,
  outsiders,
  own,
  spaceKeeps,
} from './connections.ts'
import { APPROVE } from '@yaks/connections/connection-settling'
import { type Said } from '@yaks/connections/connection-acts'
import { backTo } from '@yaks/connections/connection-signin'
import { CALLBACK, CLIENT, comp } from '@yaks/connections/connection-reads'
import { TOOLS } from './tools.ts'
import { operating } from './operator-lent.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { appConnections } from './connection-tools.ts'
import { directory, over, storeName } from './directory.ts'
import { db, named, platform, preparedPlatform, signedInAs } from './testing.ts'
import { scan } from '@yaks/sql'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { envDoor, fetchDoor, outbound } from './outbound.ts'
import type { Asked } from './apps.ts'
import { desk } from './desk-pages.ts'
import { signedOut } from './session.ts'
import type { Who } from '@yaks/platform/caller'
import { vaultOf } from '@yaks/connections/vault'
import {
  retainedCredentials,
  trashedCredential,
} from '@yaks/connections/credential-trash'
import { refused as theirs, within } from '@yaks/workerd/defects'
import { logoDoor } from '@yaks/connections/connection-catalog'
import { tallying } from '@yaks/workerd/hops'
import type { Env } from './env.ts'
import { parseHTML } from 'linkedom'
import { sending } from '@yaks/ux/sending'

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let SECRET = 'a probe secret'

let setup = async (vault = true) => {
  // The stand-in binds its own statement type; the env names D1's slice.
  let p = preparedPlatform(
    SECRET,
    vault ? { VAULT: d1() as unknown as D1Like, VAULT_KEY: KEY } : {},
  )
  let at = meta(p.env)
  let dir = directory({ fetch: over(at) })
  let person = crypto.randomUUID()
  let as = { 'x-yak-person': person, 'x-yak-role': 'owner' }
  await at.apply([
    { entity: { eid: person }, person: {} },
    {
      entity: { eid: '$space' },
      doc: { title: 'ada' },
      space: { slug: 'ada', store: 'ada' },
    },
    {
      entity: { eid: '$seat' },
      member: { space: '$space', person, role: 'owner' },
    },
  ], as)
  let space = (await dir.space('ada'))!
  let who: Who = { person, role: 'owner' }
  let post = (fields: Record<string, string | File>, search = '?space=ada') => {
    let form = new FormData()
    for (let [k, v] of Object.entries(fields)) form.set(k, v)
    return connecting(
      new Request(`https://yaks.app/manage/connections${search}`),
      p.env,
      space,
      who,
      form,
    )
  }
  let shown = (enable?: string[]) =>
    connectionsOf(p.env, space, person, { enable })
  // Every row the directory's SQLite holds, as text.
  let dump = () => {
    let held = p.states.get(PLATFORM_OBJECT)!
    return named(held, { type: 'table' })
      .map((t) => JSON.stringify(scan(db(held), t))).join('\n')
  }
  return { p, at, dir, space, person, post, shown, dump }
}

test(
  'a pasted key is sealed in the vault, and the directory holds its handle',
  async () => {
    let s = await setup()
    let said = await s.post({
      do: 'add',
      integration: 'Weather',
      hosts: 'api.weather.test',
      key: 'sk-live-0123456789',
    })
    assertEquals(said, {
      say: 'Saved. The key is kept safe and never shown again.',
      no: false,
    })
    let [one] = (await s.shown()).list
    assertEquals(
      [
        one.integration,
        one.held,
        one.keyed,
        one.hosts,
        one.saving,
        one.failed,
      ],
      ['Weather', true, true, ['api.weather.test'], '', ''],
    )
    let [b] = await s.at.query(line`.entity.eid=${one.eid}&.secret`)
    let handle = (b.secret as { value: string }).value
    assertEquals(handle, '[set]')
    assertEquals(
      (await vaultOf(s.p.env).read(one.eid))?.value,
      'sk-live-0123456789',
    )
    assert(!s.dump().includes('sk-live-0123456789'))
  },
)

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
  'a built integration reached by OAuth is offered once this deploy holds its client',
  async () => {
    let s = await setup()
    let offered = async (enable?: string[]) =>
      (await s.shown(enable)).built.filter((b) =>
        b.name == 'google-search-console'
      )
    let google = ['google-search-console']
    assertEquals(await offered(google), [])
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    // Still in Google's testing mode: offered only on `?enable=`.
    assertEquals(await offered(), [])
    let calendars = await offered(google)
    assertEquals(calendars.map((b) => b.name), ['google-search-console'])
    let [calendar] = calendars
    assertEquals(
      [calendar.face.title, calendar.face.site],
      ['Google Search Console', 'https://search.google.com/search-console'],
    )
  },
)

test(
  'a sign-in begun on a page opened with ?enable= comes back to that page',
  async () => {
    let s = await setup()
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    let went = await s.post(
      { do: 'add', integration: 'google-search-console' },
      '?space=ada&enable=google-search-console',
    )
    assert(went instanceof Response)
    let back = await refused(s.p.env, stateOf(went))
    assertEquals(
      new URL(back.headers.get('location')!).searchParams.get('enable'),
      'google-search-console',
    )
  },
)

test(
  "a sign-in begun on another of the space's pages comes back there, never to another space's, and one that cannot finish says so there",
  async () => {
    let s = await setup()
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    let begun = async (back: string) => {
      let went = await s.post(
        { do: 'add', integration: 'google-search-console', back },
        '?space=ada&enable=google-search-console',
      )
      assert(went instanceof Response)
      return stateOf(went)
    }
    let state = await begun('/manage/ada/operator')
    assertEquals(to(await refused(s.p.env, state)), [
      303,
      'https://yaks.app/manage/ada/operator?enable=google-search-console',
    ])
    // Begun elsewhere, it comes back to the space's connections page
    // (`backTo`, checked below for every other address).
    assertEquals(to(await refused(s.p.env, await begun('//evil.test/x'))), [
      303,
      'https://yaks.app/manage/ada/connections?enable=google-search-console',
    ])
    // A return naming no attempt, or one already finished, has no page of
    // its own to go back to.
    assertEquals(to(await refused(s.p.env, null)), [
      303,
      'https://yaks.app/manage',
    ])
    assertEquals(to(await refused(s.p.env, state)), [
      303,
      'https://yaks.app/manage',
    ])
    // Her own browser finishes it, and lands on the page she began it from.
    let mine = await signedInAs(s.p.env, s.person)
    let back = await returned(s.p.env, await begun('/manage/ada/operator'), {
      cookie: mine,
      query: 'code=C',
    })
    assertEquals(to(back), [
      303,
      'https://yaks.app/manage/ada/operator?enable=google-search-console',
    ])
    assertEquals(
      (await s.shown(['google-search-console'])).list
        .filter((c) => c.integration == 'google-search-console')
        .map((c) => c.held),
      [true],
    )
  },
)

test("a sign-in comes back to the page of its space it was begun on, and to the space's connections page from any other", () => {
  let req = new Request(
    'https://yaks.app/manage/connections?space=ada&enable=google-search-console',
  )
  let back = (path: string) => backTo({}, { slug: 'ada' }, req, path)
  let page = (path: string) =>
    `https://yaks.app${path}?enable=google-search-console`
  assertEquals(back('/manage/ada/operator'), page('/manage/ada/operator'))
  for (
    let elsewhere of [
      '/manage/bo/operator',
      '/manage/ada',
      '/manage/adam/operator',
      '//evil.test/x',
      'https://evil.test/manage/ada/x',
      'x',
      '',
    ]
  ) {
    assertEquals(back(elsewhere), page('/manage/ada/connections'), elsewhere)
  }
})

test(
  'a sign-in that returns to a browser other than the one that began it attaches nothing until the person there confirms it',
  async () => {
    let s = await setup()
    await s.at.apply(
      [registration('google', { id: 'yaks', secret: 's' })],
      KERNEL,
    )
    let google = 'google-search-console'
    let begun = async () => {
      let went = await s.post(
        { do: 'add', integration: google },
        `?space=ada&enable=${google}`,
      )
      assert(went instanceof Response)
      return stateOf(went)
    }
    let connected = async () =>
      (await s.shown([google])).list
        .filter((c) => c.integration == google && c.held)
        .length
    let answered = (state: string | null, answer: string, cookie?: string) =>
      returned(s.p.env, state, {
        query: 'code=C',
        cookie,
        answer,
      })
    // Returned to a signed-out browser, it asks first and attaches nothing.
    // The space and its owner are named by what yaks.app verified, never by
    // the title and name they chose alone.
    await s.at.apply([
      {
        entity: { eid: s.person },
        doc: { title: 'Your bank' },
        email: { address: 'ada@example.com' },
      },
      { entity: { eid: s.space.eid }, doc: { title: 'Acme <b>Payroll</b>' } },
    ], KERNEL)
    let state = await begun()
    let asked = await returned(s.p.env, state, { query: 'code=C' })
    let lead = parseHTML(await asked.text()).document.querySelector('p')
      ?.textContent
    assertEquals([asked.status, await connected()], [200, 0])
    assertStringIncludes(
      lead!,
      'connected to the space ada.yaks.app (its owner calls it ' +
        '“Acme <b>Payroll</b>”), for its Operator',
    )
    assertStringIncludes(lead!, 'ada@example.com began this connect')
    assert(!lead!.includes('Your bank'))
    // Declined, nothing is attached and the attempt is spent.
    let declined = await answered(state, 'decline')
    assertEquals(declined.status, 200)
    assertStringIncludes(await declined.text(), 'connected to ada.yaks.app (')
    assertEquals(to(await answered(state, 'connect')), [
      303,
      'https://yaks.app/manage',
    ])
    assertEquals(await connected(), 0)
    // Confirmed in a browser signed in as someone else, it finishes as the
    // person who began it, back on the page she began it from.
    let other = crypto.randomUUID()
    await s.at.apply([{ entity: { eid: other }, person: {} }], KERNEL)
    assertEquals(
      to(
        await answered(
          await begun(),
          'connect',
          await signedInAs(s.p.env, other),
        ),
      ),
      [
        303,
        `https://yaks.app/manage/ada/connections?enable=${google}`,
      ],
    )
    assertEquals(await connected(), 1)
    // Her own browser finishes at once.
    let mine = await returned(s.p.env, await begun(), {
      query: 'code=C',
      cookie: await signedInAs(s.p.env, s.person),
    })
    assertEquals(to(mine), [
      303,
      `https://yaks.app/manage/ada/connections?enable=${google}`,
    ])
    // Her browser, holding a session signed out elsewhere, is asked like a
    // stranger's, and the lost session is a failure heard at once.
    let reports: Bundle[] = []
    s.p.env.ERRORS = {
      send: (rows) => (reports.push(...rows), Promise.resolve()),
    }
    let ended = await signedInAs(s.p.env, s.person)
    await signedOut(
      new Request('https://yaks.app/', { headers: { cookie: ended } }),
      s.p.env,
      s.p.env.SESSION_SECRET!,
    )
    let again = await begun()
    let pending: Promise<void>[] = []
    let lost = await within(
      s.p.env,
      {},
      () => returned(s.p.env, again, { query: 'code=C', cookie: ended }),
      undefined,
      { retain: (work) => pending.push(work) },
    )
    await Promise.all(pending)
    assertEquals(lost.status, 200)
    assertStringIncludes(
      JSON.stringify(reports),
      'whose session did not hold: it was signed out.',
    )
  },
)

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

test(
  'the page tells a key being saved from one that could not be',
  async () => {
    let s = await setup()
    let conn = (eid: string, extra: object) => ({
      entity: { eid },
      connection: { integration: 'Weather', owner: s.space.eid },
      ...extra,
    })
    await s.at.apply([
      conn(crypto.randomUUID(), { provisional: { note: 'saving the key' } }),
      conn(crypto.randomUUID(), {
        exception: {},
        content: { body: 'the key could not be saved: boom' },
      }),
    ] as Bundle[], KERNEL)
    let seen = (await s.shown()).list.map((c) => [c.saving, c.failed]).sort()
    assertEquals(seen, [
      ['', 'the key could not be saved: boom'],
      ['saving the key', ''],
    ])
  },
)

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

let liveApp = async (s: Awaited<ReturnType<typeof setup>>) => {
  await s.at.apply([{
    entity: { eid: '$app' },
    doc: { title: 'Notes' },
    app: {
      slug: 'notes',
      space: s.space.eid,
      version: 0,
      access: 'public',
      store: 'ada/notes.a1',
    },
  }], KERNEL)
  return (await s.dir.app(s.space, 'notes'))!
}

let modeFixture = async () => {
  let s = await setup()
  let app = await liveApp(s)
  let editor = crypto.randomUUID()
  await s.at.apply([
    { entity: { eid: editor }, person: {} },
    {
      entity: { eid: '$editor' },
      member: { space: s.space.eid, person: editor, role: 'editor' },
    },
  ], KERNEL)
  let run = (person: string, name: string, args: Record<string, unknown>) =>
    TOOLS.find((t) => t.name == name)!.run(
      { env: s.p.env, dir: s.dir, person },
      { space: s.space.slug, app: app.slug, ...args },
    )
  await run(s.person, 'connection_need', { integration: 'TEST_KEY' })
  let [connection] = await s.at.query('.connection.integration=TEST_KEY')
  await s.post({
    do: 'key',
    connection: connection.entity.eid,
    key: 'fixture-key',
  })
  return { ...s, app, editor, run }
}

for (let name of ['connection_need', 'app_secret_set', 'secret_set']) {
  let s = await modeFixture()
  test(`${name} cannot make an owner's sentinel connection direct for an editor`, async () => {
    await assertRejects(
      () =>
        s.run(
          s.editor,
          name,
          name == 'connection_need'
            ? { integration: 'TEST_KEY', direct: true }
            : { name: 'TEST_KEY', value: 'replacement-key' },
        ),
      Error,
      'connection’s owner',
    )
    let env = await envOf(ctxOf(s.p.env), s.app.eid)
    assert(env.TEST_KEY && env.TEST_KEY != 'fixture-key')
  })
}

let modeOwner = await modeFixture()
test('the owner can change connection_need direct mode in both directions while an editor can rename it', async () => {
  let s = modeOwner
  await s.run(s.person, 'connection_need', {
    integration: 'TEST_KEY',
    direct: true,
  })
  assertEquals(await envOf(ctxOf(s.p.env), s.app.eid), {
    TEST_KEY: 'fixture-key',
  })
  await s.run(s.editor, 'connection_need', {
    integration: 'TEST_KEY',
    binding: 'RENAMED',
  })
  assertEquals(await envOf(ctxOf(s.p.env), s.app.eid), {
    RENAMED: 'fixture-key',
  })
  await s.run(s.person, 'connection_need', {
    integration: 'TEST_KEY',
    direct: false,
  })
  let env = await envOf(ctxOf(s.p.env), s.app.eid)
  assert(env.RENAMED && env.RENAMED != 'fixture-key')
})

let WEATHER = 'https://api.weather.test'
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

test('a limit outlives disconnecting: restored, the connection still has and shows it', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'k',
    calls: `GET ${WEATHER}/days`,
  })
  let [one] = (await s.shown()).list
  await s.post({ do: 'disconnect', connection: one.eid })
  let [saved] = await retainedCredentials(s.p.env, s.dir, s.space)
  await s.post({ do: 'restore-credential', retained: saved.id })
  assertEquals((await s.shown()).list[0].calls, [`GET ${WEATHER}/days`])
})

test('an app handed the key itself gets a sentinel while the connection is limited', async () => {
  let s = await modeFixture()
  await s.run(s.person, 'connection_need', {
    integration: 'Weather',
    hosts: ['api.weather.test'],
    direct: true,
  })
  let one = (await s.shown()).list.find((c) => c.integration == 'Weather')!
  await s.post({ do: 'key', connection: one.eid, key: 'weather-key' })
  let read = async () => (await envOf(ctxOf(s.p.env), s.app.eid)).WEATHER
  assertEquals(await read(), 'weather-key')
  await s.post({
    do: 'limit',
    connection: one.eid,
    calls: `GET ${WEATHER}/days`,
  })
  let limited = await read()
  assert(limited && limited != 'weather-key')
})

test('the owner can attach a connected space key to a live app from the page', async () => {
  let s = await setup()
  let key = 'private-weather-key'
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key,
  })
  let app = await liveApp(s)
  let c = ctxOf(s.p.env, { person: s.person, role: 'owner' })
  await c.graph.apply(
    await need(c.graph.read, {
      owner: s.space.eid,
      app: app.eid,
      integration: 'Weather',
      binding: 'SKY',
    }),
  )
  let before = await s.shown()
  let connected = before.list.find((c) => c.held)!
  assertEquals(connected.available, [{ app: app.eid, title: 'Notes' }])
  let page = await (await desk({
    space: s.space.slug,
    apps: [],
    view: 'connections',
    // What acts on a connection is behind its Manage, on the page opened on it.
    drawn: [pageRow('space', '', { ...before, open: connected.eid })],
  })).text()
  assertStringIncludes(page, 'Grant app access')
  assertStringIncludes(
    page,
    'Only app members can use this connection by default.',
  )
  assertEquals(
    await s.post({
      do: 'attach',
      connection: connected.eid,
      app: app.eid,
    }),
    {
      say: 'Notes can now use Weather.',
      no: false,
    },
  )
  let after = await s.shown()
  assertEquals(after.list.length, 1)
  assertEquals(
    after.list[0].apps.map((a) => [a.app, a.binding, a.anyone, a.direct]),
    [[app.eid, 'SKY', false, false]],
  )
  let sent = await envOf(c, app.eid)
  assert(sent.SKY && sent.SKY != key)
  assert(!s.dump().includes(key))
})

test('the Connections page attaches a key under its default binding', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'ESV API',
    hosts: 'api.esv.org',
    key: 'private-esv-key',
  })
  let app = await liveApp(s)
  let [esv] = (await s.shown()).list
  let html = await (await desk({
    space: s.space.slug,
    apps: [],
    view: 'connections',
    drawn: [pageRow('space', '', { ...await s.shown(), open: esv.eid })],
  })).text()
  assert(!html.includes('name="binding"'))
  assertEquals(
    await s.post({
      do: 'attach',
      connection: esv.eid,
      app: app.eid,
    }),
    {
      say: 'Notes can now use ESV API.',
      no: false,
    },
  )
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['ESV_API'])
})

test('attaching a space connection is an owner tool, not an editor tool', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'private-key',
  })
  let app = await liveApp(s)
  let connection = (await s.shown()).list[0].eid
  let tool = TOOLS.find((t) => t.name == 'connection_attach')!
  let editor = crypto.randomUUID()
  await s.at.apply([
    { entity: { eid: editor }, person: {} },
    {
      entity: { eid: '$seat' },
      member: { space: s.space.eid, person: editor, role: 'editor' },
    },
  ], KERNEL)
  await assertRejects(() =>
    tool.run(
      { env: s.p.env, dir: s.dir, person: editor },
      { space: 'ada', app: 'notes', connection },
    )
  )
  let answer = await tool.run(
    { env: s.p.env, dir: s.dir, person: s.person },
    { space: 'ada', app: 'notes', connection },
  )
  assertStringIncludes(String(answer.text), 'Only app members')
  assertStringIncludes(String(answer.text), 'The credential stays in the vault')
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['WEATHER'])
  // Attached again under a new name, its code reads it by that name.
  await tool.run(
    { env: s.p.env, dir: s.dir, person: s.person },
    { space: 'ada', app: 'notes', connection, binding: 'SKY' },
  )
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['SKY'])
  // Opened to anyone using the app, and closed to its members again.
  let anyone = async (open: boolean) => {
    let said = await tool.run(
      { env: s.p.env, dir: s.dir, person: s.person },
      { space: 'ada', app: 'notes', connection, anyone: open },
    )
    let [l] = await ctxOf(s.p.env).graph.read(
      line`.entity.eid=${edgeEid(app.eid, USES, connection)}&.${USES}`,
    )
    return [comp(l, USES).anyone, String(said.text).includes('Anyone who')]
  }
  assertEquals(await anyone(true), [true, true])
  assertEquals(await anyone(false), [false, false])
})

test('existing and new links follow the visitor policy when anyone is unset', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'private-key',
  })
  let app = await liveApp(s)
  let connection = (await s.shown()).list[0].eid
  let host = ctxOf(s.p.env).graph
  let [row] = await host.read(line`.entity.eid=${connection}&.${CONNECTION}`)
  await host.apply([{
    entity: { eid: integrationEid(String(comp(row, CONNECTION).integration)) },
    integration: { visitors: 'on' },
  }])
  let edge = edgeEid(app.eid, USES, connection)
  let reach = (anyone?: boolean) =>
    outsiders(s.p.env, s.space, connection, 'notes', anyone)
  let attached = async () => {
    let said = await TOOLS.find((t) => t.name == 'connection_attach')!.run(
      { env: s.p.env, dir: s.dir, person: s.person },
      { space: 'ada', app: 'notes', connection },
    )
    let [l] = await host.read(line`.entity.eid=${edge}&.${USES}`)
    return [comp(l, USES).anyone, String(said.text).includes('Anyone who')]
  }
  assertEquals(await reach(), ['anyone who opens the app'])
  assertEquals(await reach(false), [])
  await host.apply([{ ...link(app.eid, USES, connection), [USES]: {} }])
  assertEquals(await reach(), ['anyone who opens the app'])
  assertEquals(await attached(), [undefined, true])
  await host.apply([{ entity: { eid: edge }, [USES]: { anyone: false } }])
  assertEquals(await reach(), [])
  assertEquals(await attached(), [false, false])
  await host.apply([{ entity: { eid: edge }, tombstone: {} }])
  assertEquals(await attached(), [undefined, true])
  assertEquals(await reach(), ['anyone who opens the app'])
})

test('attaching a space connection may say who calls out through it as it makes the link', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'private-key',
  })
  let app = await liveApp(s)
  let connection = (await s.shown()).list[0].eid
  let said = await TOOLS.find((t) => t.name == 'connection_attach')!.run(
    { env: s.p.env, dir: s.dir, person: s.person },
    { space: 'ada', app: 'notes', connection, anyone: false },
  )
  assertStringIncludes(String(said.text), 'Only app members')
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['WEATHER'])
  assertEquals(await spaceKeeps(s.p.env, s.space.eid, connection), true)
  assertEquals(await spaceKeeps(s.p.env, app.eid, connection), false)
})

test('who outside the space a connection it keeps would reach through an app', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'private-key',
  })
  let app = await liveApp(s)
  let connection = (await s.shown()).list[0].eid
  let reach = () => outsiders(s.p.env, s.space, connection, 'notes')
  let set = (bundle: Record<string, unknown>) =>
    s.at.apply([{ entity: { eid: app.eid }, ...bundle }], KERNEL)
  assertEquals(await reach(), [])
  assertEquals(await outsiders(s.p.env, s.space, 'mine', 'notes'), null)
  assertEquals(await connectionNamed(s.p.env, connection), {
    service: 'Weather',
  })
  assertEquals(await connectionNamed(s.p.env, 'mine'), null)
  assertEquals(await outsiders(s.p.env, s.space, connection, 'gone'), null)
  // The space's own owner holding a grant on the app too is still the space.
  await s.at.apply([{
    entity: { eid: crypto.randomUUID() },
    grant: { app: app.eid, person: s.person, access: 'editor' },
  }], KERNEL)
  assertEquals(await reach(), [])
  let guest = crypto.randomUUID()
  await s.at.apply([{ entity: { eid: guest }, person: {} }, {
    entity: { eid: crypto.randomUUID() },
    grant: { app: app.eid, person: guest, access: 'viewer' },
  }], KERNEL)
  assertEquals(await reach(), ['people invited to this app alone'])
  await set({ join: { policy: { domain: 'x.com' } } })
  await set({
    installed: {
      of: crypto.randomUUID(),
      version: 1,
      sandboxed: new Date().toISOString(),
    },
  })
  assertEquals(await reach(), [
    'people invited to this app alone',
    'anyone its join policy lets in',
    'code another space published',
  ])
})

// An Operator turn of the owner's, whose calls run at their word.
let operatorOf = async (s: Awaited<ReturnType<typeof setup>>) => {
  let operator = operating(operatorMemory(), s.p.env, {
    ...operatorModel(() => Promise.reject(new Error('No model call expected'))),
    directory: () => s.dir,
  })
  return (await operator.tools({ person: s.person }, s.space)).run
}

// Connections the space keeps, by their services, and the apps using each.
let kept = async (
  s: Awaited<ReturnType<typeof setup>>,
  uses: Record<string, string[]>,
) => {
  let eids = Object.fromEntries(
    Object.keys(uses).map((name) => [name, crypto.randomUUID()]),
  )
  await s.at.apply([
    ...Object.entries(eids).map(([integration, eid]) => ({
      entity: { eid },
      connection: { integration, owner: s.space.eid },
    })),
    ...Object.entries(uses).flatMap(([name, apps]) =>
      apps.map((app) => ({ ...link(app, USES, eids[name]), [USES]: {} }))
    ),
  ] as Bundle[], KERNEL)
  return eids
}

// What a call's words name of the space's connections.
let naming = (said: string) =>
  ['Maps', 'Unused', 'Weather'].filter((name) => said.includes(name))

// What an act widening an app says of them, asked or run, is
// operator-approvals_test.ts's; which they are is `appConnections`'.
test('an Operator turn names the space connections an app uses as it invites someone to it', async () => {
  let s = await setup()
  let app = await liveApp(s)
  await kept(s, { Weather: [app.eid], Unused: [] })
  let run = await operatorOf(s)
  let invited = await run('member_add', {
    app: app.slug,
    email: 'new@example.test',
  })
  assertEquals(naming(invited), ['Weather'])
  assertEquals((await s.at.query(line`.invite`)).length, 1)
})

test('what a turn knows of an app a call names: the space connections it uses, which an update of a copy out of the sandbox opens to nobody new', async () => {
  let s = await setup()
  let notes = await liveApp(s)
  await s.at.apply([{
    entity: { eid: '$copy' },
    doc: { title: 'Copy' },
    app: {
      slug: 'copy',
      space: s.space.eid,
      version: 0,
      access: 'public',
      store: 'ada/copy.a1',
    },
    installed: {
      of: crypto.randomUUID(),
      version: 1,
      sandboxed: new Date().toISOString(),
    },
  }], KERNEL)
  let copy = (await s.dir.app(s.space, 'copy'))!
  let { Weather: weather } = await kept(s, {
    Weather: [notes.eid, copy.eid],
    Maps: [notes.eid],
    Unused: [],
  })
  let { connections, ours, named } = appConnections({
    env: s.p.env,
    dir: s.dir,
    person: s.person,
  })
  let cases: [Parameters<typeof connections>[1], string, string[]][] = [
    ['member_add', 'notes', ['Maps', 'Weather']],
    ['app_set', 'notes', ['Maps', 'Weather']],
    ['app_update', 'notes', []],
    ['app_update', 'copy', ['Weather']],
    ['member_add', 'gone', []],
  ]
  for (let [tool, app, want] of cases) {
    assertEquals(await connections({ app }, tool), want, `${tool} ${app}`)
  }
  // Given to an app only the space reaches, the space's own reaches nobody
  // outside it, and anyone else's is not the space's to give.
  assertEquals(await ours(weather, 'notes'), [])
  assertEquals(await ours(crypto.randomUUID(), 'notes'), null)
  assertEquals(await named({ app: 'notes', connection: weather }), {
    app: 'Notes',
    service: 'Weather',
  })
})

// Every act the page posts, and one app's link to a connection as each side
// of it holds it: what the owner of the page's space may do there.
let ACTS = [
  'open',
  'close',
  'lend',
  'recall',
  'attach',
  'own',
  'key',
  'signin',
  'reconnect',
  'disconnect',
  'about',
  'list',
  'unlist',
]
let KEEPS = [
  'key',
  'signin',
  'reconnect',
  'disconnect',
  'about',
  'list',
  'unlist',
]
let LOAN = { binding: 'SKY', cap: 2, lender: crypto.randomUUID() }

test('each side of a link does only its own part of it', () => {
  let through = (h: Hold) => ACTS.filter((a) => !barred(a, h))
  let holds: [string, Hold, string[]][] = [
    ['wholly the space’s', { kept: 'space', here: true, link: {} }, [
      'open',
      'close',
      'lend',
      'attach',
      ...KEEPS,
    ]],
    [
      'the lender at a copy’s loan',
      { kept: 'space', here: false, link: LOAN },
      [
        'recall',
        ...KEEPS,
      ],
    ],
    ['the borrower at its loan', { here: true, link: LOAN }, [
      'open',
      'close',
      'own',
    ]],
    [
      'the borrower at the lender’s app',
      { here: false, link: { lends: 2 } },
      [],
    ],
    ['a copy borrowing in its source’s space', {
      kept: 'space',
      here: true,
      link: LOAN,
    }, ['open', 'close', 'lend', 'recall', 'attach', 'own', ...KEEPS]],
    ['the person’s own, for an app elsewhere', {
      kept: 'person',
      here: false,
      link: {},
    }, KEEPS],
    ['the person’s own, for an app here', {
      kept: 'person',
      here: true,
      link: {},
    }, ['open', 'close', 'attach', ...KEEPS]],
    ['an app here that does not use it', { kept: 'space', here: true }, [
      'attach',
      ...KEEPS,
    ]],
    ['another space’s', { here: false }, []],
  ]
  for (let [what, hold, acts] of holds) {
    assertEquals(through(hold), acts, what)
  }
  assertEquals(
    barred('open', holds[1][1]),
    'Who may call out through a copy borrowing it is that copy’s space’s ' +
      'to say; you can change its cap or recall it.',
  )
})
// A space whose Notes app asks each person to connect their own account
// through an integration; bob, who is nobody there; the door he connects at;
// and the connections his own page lists as his.
let asks = async (
  s: Awaited<ReturnType<typeof setup>>,
  integration: string,
  hosts?: string[],
) => {
  await s.at.apply([{
    entity: { eid: '$app' },
    doc: { title: 'Notes' },
    app: {
      slug: 'notes',
      space: s.space.eid,
      version: 0,
      access: 'public',
      store: 'ada/notes.a1',
    },
  }], KERNEL)
  let app = (await s.dir.app(s.space, 'notes'))!
  let c = ctxOf(s.p.env, { person: s.person, role: 'owner' })
  await c.graph.apply(
    await need(c.graph.read, {
      owner: s.space.eid,
      app: app.eid,
      integration,
      hosts,
      each: true,
      binding: 'SKY',
    }),
  )
  let bob = crypto.randomUUID()
  await s.at.apply([{ entity: { eid: bob }, person: {} }], KERNEL)
  let door = async (
    who: Who,
    init?: RequestInit,
    path = `/connections/${integration}`,
    host = 'ada.yaks.app',
  ) => {
    let at: Asked = {
      env: s.p.env,
      req: new Request(`https://${host}/notes/api${path}`, init),
      path: path.split('?')[0],
      space: s.space,
      app,
      who,
      refuse: () => Promise.resolve(new Response(null, { status: 403 })),
      json: (status) => new Response(null, { status }),
    }
    return (await own(at) ?? await envDoor(at) ?? await fetchDoor(at))!
  }
  let his = async () =>
    (await connectionsOf(s.p.env, s.space, bob, { own: true })).list
      .filter((c) => c.own)
  return { bob, door, his }
}

let posted = (fields: Record<string, string> = {}) => {
  let body = new FormData()
  for (let [k, v] of Object.entries(fields)) body.set(k, v)
  return { method: 'POST', body }
}

let to = (r: Response) => [r.status, r.headers.get('location')]

test('yaks.app’s OAuth client is named by its document, which returns to the callback', async () => {
  let { env } = platform(SECRET)
  let doc = await (await callback({
    env,
    req: new Request(`https://yaks.app${CLIENT}`),
    path: CLIENT,
    space: null,
  }))!.json()
  assertEquals([doc.client_id, doc.redirect_uris], [
    `https://yaks.app${CLIENT}`,
    [`https://yaks.app${CALLBACK}`],
  ])
})

// The state a sign-in was sent to its service with.
let stateOf = (went: Response) =>
  new URL(went.headers.get('location')!).searchParams.get('state')

// The return from a service: refused there unless `query` says otherwise, in
// a browser holding `cookie`, the service answering any exchange with a grant.
// `answer` is what the person there chose on the page asking them to confirm.
let returned = async (
  env: Env,
  state: string | null,
  { cookie, query = 'error=access_denied', answer }: {
    cookie?: string
    query?: string
    answer?: string
  } = {},
) => {
  let real = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({ access_token: 'A', refresh_token: 'R' }))
  try {
    let named = state == null ? '' : `&state=${state}`
    return (await callback({
      env,
      req: new Request(`https://yaks.app${CALLBACK}?${query}${named}`, {
        headers: cookie ? { cookie } : {},
        ...answer
          ? { method: 'POST', body: new URLSearchParams({ answer }) }
          : {},
      }),
      path: CALLBACK,
      space: null,
    }))!
  } finally {
    globalThis.fetch = real
  }
}
let refused = (env: Env, state: string | null, cookie?: string) =>
  returned(env, state, { cookie })

test(
  'a person connects their own account for an app that asks each person, and the space holds only the ask',
  async () => {
    let s = await setup()
    let { bob, door, his } = await asks(s, 'Weather', ['api.weather.test'])
    let him: Who = { person: bob, role: null }
    let here = 'https://ada.yaks.app/notes/api/connections/Weather'
    assertEquals(
      to(await door({ person: null, role: null })),
      [303, `https://yaks.app/login?return=${encodeURIComponent(here)}`],
    )
    assertEquals(to(await door(him, undefined, undefined, 'n.io')), [
      303,
      here,
    ])
    assertEquals((await door(him, undefined, '/connections/Mail')).status, 404)
    assert((await (await door(him)).text()).includes('Notes asks each person'))
    assertEquals(
      to(await door(him, posted({ key: 'bob-key' }))),
      [303, 'https://ada.yaks.app/notes/'],
    )
    let [mine] = await his()
    assertEquals(
      [mine.integration, mine.held, mine.each, mine.apps.map((a) => a.title)],
      ['Weather', true, true, ['Notes']],
    )
    assertEquals((await vaultOf(s.p.env).read(mine.eid))?.value, 'bob-key')
    // His own is read by the name the app asks by, and handed to him alone.
    let env = async (who: Who) =>
      Object.keys(await (await door(who, undefined, '/env')).json())
    assertEquals(
      [await env(him), await env({ person: null, role: 'owner' })],
      [['SKY'], []],
    )
    let [asked] = (await s.shown()).list
    assertEquals([asked.each, asked.own, asked.held], [true, false, false])
    assertEquals(
      await s.post({ do: 'key', connection: asked.eid, key: 'k' }),
      { say: 'Each person connects their own, from the app.', no: true },
    )
  },
)

test(
  'a testing integration is asked for only on a page opened with ?enable=',
  async () => {
    let s = await setup()
    let { bob, door } = await asks(s, 'google-search-console')
    let him: Who = { person: bob, role: null }
    let path = '/connections/google-search-console?enable=google-search-console'
    assertEquals((await door(him)).status, 404)
    assertEquals((await door(him, undefined, path)).status, 200)
    assertEquals(to(await door(him, undefined, path, 'n.io')), [
      303,
      `https://ada.yaks.app/notes/api${path}`,
    ])
  },
)

test(
  'a person signs in for their own connection and comes back to the app',
  async () => {
    let s = await setup()
    await s.at.apply([registration('cal', { id: 'yaks' }), {
      entity: { eid: integrationEid('Cal') },
      integration: {
        name: 'Cal',
        authorize: 'https://auth.test/authorize',
        token: 'https://auth.test/token',
        client: 'cal',
        hosts: ['api.cal.test'],
      },
    }], KERNEL)
    let { bob, door, his } = await asks(s, 'Cal')
    let went = await door({ person: bob, role: null }, posted())
    let browser = await signedInAs(s.p.env, bob)
    let back = await returned(s.p.env, stateOf(went), {
      query: 'code=C',
      cookie: browser,
    })
    assertEquals(to(back), [303, 'https://ada.yaks.app/notes/'])
    let [mine] = await his()
    assertEquals([mine.integration, mine.held], ['Cal', true])
  },
)

// Every request the kernel sends out while `fn` runs, answered by `answer`.
let wired = async (
  env: Env,
  answer: (r: Request) => Response,
  fn: (sent: Request[]) => Promise<void>,
) => {
  let sent: Request[] = []
  let pending: Promise<void>[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let r = new Request(input, init)
    sent.push(r)
    return Promise.resolve(answer(r))
  }
  try {
    await within(env, {}, () => fn(sent), undefined, {
      retain: (work) => pending.push(work),
    })
  } finally {
    for (let i = 0; i < pending.length; i++) await pending[i]
    globalThis.fetch = was
  }
}

test(
  'an app calls out with the key in its sentinel’s place, for whom its link allows, and its running worker is bound to it',
  async () => {
    let s = await setup()
    s.p.env.CF_WORKERS_TOKEN = 'cf'
    s.p.env.CF_ACCOUNT = 'acct'
    // Deployed: its live release runs a script of its own.
    await s.at.apply([{
      entity: { eid: '$app' },
      doc: { title: 'Notes' },
      app: {
        slug: 'notes',
        space: s.space.eid,
        version: 1,
        access: 'public',
        store: 'ada/notes.a1',
        script: 'app-notes-r-1',
        worker: 'w-1',
      },
    }], KERNEL)
    let app = (await s.dir.app(s.space, 'notes'))!
    let c = ctxOf(s.p.env)
    let made = await c.graph.apply(
      await need(c.graph.read, {
        owner: s.space.eid,
        app: app.eid,
        integration: 'Hub',
        hosts: ['api.hub.test'],
      }),
    )
    let eid = made.find((b) => b.connection)!.entity.eid
    let bound: Request[] = []
    await wired(
      s.p.env,
      (r) =>
        Response.json({ success: true, result: r.method == 'GET' ? [] : {} }),
      async (sent) => {
        await s.post({ do: 'key', connection: eid, key: 'sk-hub' })
        await s.p.settled()
        bound = sent
      },
    )
    let { HUB } = await envOf(ctxOf(s.p.env), app.eid)
    assert(HUB.startsWith('yak_sentinel_'))
    // Kept, the key's sentinel is bound as the name the app's code reads, on
    // the script serving now: no deploy needed.
    let put = bound.find((r) => r.method == 'PUT')!
    assertEquals(put.url.split('/scripts/')[1], 'app-notes-r-1/secrets')
    assertEquals(await put.json(), {
      name: 'HUB',
      text: HUB,
      type: 'secret_text',
    })
    let call = (to = 'https://api.hub.test/v1') =>
      new Request(`${to}?key=${HUB}`, { headers: { 'x-api-key': HUB } })
    let page = async (path: string, req: Request, role: 'viewer' | null) => {
      let at: Asked = {
        env: s.p.env,
        req,
        path,
        space: s.space,
        app,
        who: { person: null, role },
        refuse: () => Promise.resolve(new Response(null, { status: 403 })),
        json: (status) => new Response(null, { status }),
      }
      return (await envDoor(at) ?? await fetchDoor(at))!
    }
    await wired(s.p.env, (r) => new Response(r.url), async (sent) => {
      let out = (level: 'viewer' | null, to?: string) =>
        outbound(call(to), s.p.env, { app: app.eid, level, person: null })
      assertEquals(await (await out('viewer')).text(), sent[0].url)
      assertEquals(
        [sent[0].url, sent[0].headers.get('x-api-key')],
        ['https://api.hub.test/v1?key=sk-hub', 'sk-hub'],
      )
      // A stranger, or another host, is refused before anything is sent.
      assertEquals((await out(null)).status, 403)
      assertEquals((await out('viewer', 'https://evil.test/')).status, 403)
      assertEquals(sent.length, 1)
      // A page asks for its sentinels, and sends the call through the door.
      assertEquals(
        await (await page('/env', new Request('https://x/'), null)).json(),
        {},
      )
      assertEquals(
        await (await page('/env', new Request('https://x/'), 'viewer')).json(),
        { HUB },
      )
      let door = (to: string, headers: Record<string, string> = {}) =>
        new Request(
          `https://ada.yaks.app/notes/api/fetch?url=${encodeURIComponent(to)}`,
          { headers: { cookie: 'yak_session=mine', ...headers } },
        )
      assertEquals(
        (await page('/fetch', door('https://api.hub.test/'), 'viewer')).status,
        400,
      )
      let res = await page(
        '/fetch',
        door(`https://api.hub.test/v2?key=${HUB}`),
        'viewer',
      )
      assertEquals(await res.text(), 'https://api.hub.test/v2?key=sk-hub')
      assertEquals(sent[1].headers.get('cookie'), null)
      // A key the service reads from a header (ESV's `Authorization: Token`).
      await page(
        '/fetch',
        door('https://api.hub.test/v3', { authorization: `Token ${HUB}` }),
        'viewer',
      )
      assertEquals(sent[2].headers.get('authorization'), 'Token sk-hub')
      let basic = await page(
        '/fetch',
        door('https://api.hub.test/v4', {
          authorization: `Basic ${btoa(`reader:${HUB}`)}`,
        }),
        'viewer',
      )
      assertEquals(basic.status, 200)
      assertEquals(
        sent[3].headers.get('authorization'),
        `Basic ${btoa('reader:sk-hub')}`,
      )
      // Opened to anyone, a stranger calls out through it too.
      await s.post({ do: 'open', connection: eid, app: app.eid })
      assertEquals((await out(null)).status, 200)
    })
  },
)

let signed = async (secret: string, body: string) => {
  let key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  let mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)),
  )
  return 'sha256=' +
    [...mac].map((b) => b.toString(16).padStart(2, '0')).join('')
}

test(
  'a webhook lands in the app that uses the connection, when it is signed',
  async () => {
    let s = await setup()
    await s.post({
      do: 'add',
      integration: 'Hub',
      hosts: 'api.hub.test',
      key: 'whsec',
    })
    let [one] = (await s.shown()).list
    await s.at.apply([
      {
        entity: { eid: '$app' },
        doc: { title: 'Notes' },
        app: {
          slug: 'notes',
          space: s.space.eid,
          version: 0,
          access: 'public',
          store: 'ada/notes.a1',
        },
      },
    ], KERNEL)
    let app = (await s.dir.app(s.space, 'notes'))!
    await s.at.apply([
      link(app.eid, 'uses', one.eid),
      {
        entity: { eid: integrationEid('Hub') },
        integration: { signature: 'github' },
      },
    ] as Bundle[], KERNEL)
    let path = `/_yaks/hooks/notes/${one.eid}`
    let hook = async (headers: Record<string, string>) =>
      (await receiveHook({
        env: s.p.env,
        req: new Request(`https://ada.yaks.app${path}`, {
          method: 'POST',
          body: '{"action":"opened"}',
          headers,
        }),
        path,
        space: 'ada',
      }))!.status
    assertEquals(await hook({ 'x-hub-signature-256': 'sha256=00' }), 401)
    assertEquals(
      await hook({
        'x-hub-signature-256': await signed('whsec', '{"action":"opened"}'),
        'x-github-delivery': 'd1',
      }),
      204,
    )
    let stored = s.p.object(storeName(s.space, app))
    let [kept] = await (await stored.fetch(
      new Request('http://store/query?q=' + encodeURIComponent('.hook'), {
        headers: { 'x-store': storeName(s.space, app), ...KERNEL },
      }),
    )).json() as Bundle[]
    let { source, event, verified } = kept.hook as Record<string, unknown>
    assertEquals([source, event, verified], ['Hub', 'opened', true])
  },
)

// Under the names they have now, and the ones the directory listed.
for (let prefix of ['', 'app_']) {
  test(`${prefix}secret_set, list and remove keep a key the worker reads as itself, name it, and forget it`, async () => {
    let s = await setup()
    await s.at.apply([{
      entity: { eid: '$app' },
      doc: { title: 'Notes' },
      app: {
        slug: 'notes',
        space: s.space.eid,
        version: 0,
        access: 'public',
        store: 'ada/notes.a1',
      },
    }], KERNEL)
    let app = (await s.dir.app(s.space, 'notes'))!
    let ctx = { env: s.p.env, dir: s.dir, person: s.person }
    let run = async (name: string, args: Record<string, unknown> = {}) =>
      (await TOOLS.find((t) => t.name == prefix + name)!.run(
        ctx,
        {
          space: 'ada',
          app: 'notes',
          ...args,
        },
      )).text
    let env = () => envOf(ctxOf(s.p.env), app.eid)

    assertStringIncludes(
      await run('secret_set', { name: 'WEATHER_KEY', value: 'sk-w' }),
      'WEATHER_KEY is set',
    )
    assertEquals(await env(), { WEATHER_KEY: 'sk-w' })
    // Set again, the name keeps its one connection and takes the new value.
    await run('secret_set', { name: 'WEATHER_KEY', value: 'sk-w2' })
    assertEquals(await env(), { WEATHER_KEY: 'sk-w2' })
    assertStringIncludes(await run('secret_list'), 'notes: WEATHER_KEY')

    assertStringIncludes(
      await run('secret_remove', { name: 'WEATHER_KEY' }),
      'no longer reads env.WEATHER_KEY',
    )
    assertEquals(await env(), {})
    assertEquals(await run('secret_list'), 'ada/notes has no secrets')
    // Read by no app now, the key is kept for the person to forget.
    assertEquals((await ctxOf(s.p.env).graph.read('.connection')).length, 1)
  })
}

// Everything the list is drawn from is asked by the walk to the space, its
// address or the caller's seats, beside admitting the caller (tool.ts
// `entered`), so both are one trip: however many connections it holds, apps
// use them, or other spaces the caller sits in hold.
test('connection_list reads the directory in one trip, whatever the space holds', async () => {
  let s = await setup()
  let env = s.p.env
  let reopen = () => directory({ fetch: over(meta(env)) })
  let tool = TOOLS.find((t) => t.name == 'connection_list')!
  let listed = async (
    args: Record<string, unknown>,
  ): Promise<[string[] | null, number | undefined]> => {
    // Each call opens its own invocation and directory, as the connector does.
    let ctx = { env, dir: reopen(), reopen, person: s.person }
    let tally = new Map<string, number>()
    let out = await within(
      env,
      {},
      () => tallying(tally, () => tool.run(ctx, args)),
    )
    return [
      out.text.match(/^\S+(?= \()|\w+ reads it as env\.\w+/gm),
      tally.get('hops'),
    ]
  }
  let add = (n: number) =>
    s.post({
      do: 'add',
      integration: `W${n}`,
      hosts: `api.w${n}.test`,
      key: 'sk-0123456789',
    })
  assertEquals(await listed({ space: 'ada' }), [null, 1])
  for (let n of [0, 1, 2]) await add(n)
  let app = await liveApp(s)
  let w0 = (await s.shown()).list.find((c) => c.integration == 'W0')!
  await s.post({ do: 'attach', connection: w0.eid, app: app.eid })
  // A space the caller only sits in, with a connection of its own.
  await meta(s.p.env).apply([
    {
      entity: { eid: '$away' },
      doc: { title: 'bea' },
      space: { slug: 'bea', store: 'bea' },
    },
    {
      entity: { eid: '$sat' },
      member: { space: '$away', person: s.person, role: 'editor' },
    },
    {
      entity: { eid: '$theirs' },
      connection: { integration: 'openai', owner: '$away' },
    },
  ], KERNEL)
  let held: [string[], number] = [[
    'W0',
    'notes reads it as env.W0',
    'W1',
    'W2',
  ], 1]
  assertEquals(await listed({ space: 'ada' }), held)
  assertEquals(await listed({}), held)
  assertEquals(await listed({ space: 'bea' }), [['openai'], 1])
  // A walk that missed the space it learns is asked again by its eid.
  assertEquals(
    (await connectionsOf(s.p.env, Promise.resolve(s.space), s.person, {
      by: line`.space.slug=bea`,
    })).list.map((c) => c.integration),
    ['W0', 'W1', 'W2'],
  )
})

// Nango as far as the catalog asks it: its providers, its integrations, a
// connect session, and the logos it names.
let PROVIDERS = [
  {
    name: 'hubspot',
    display_name: 'HubSpot',
    logo_url: 'https://logos.test/hubspot.svg',
    categories: ['crm', 'popular'],
    auth_mode: 'OAUTH2',
    proxy: { base_url: 'https://api.hubapi.com' },
  },
  {
    name: 'abyssale',
    display_name: 'Abyssale',
    logo_url: 'https://logos.test/abyssale.svg',
    categories: ['design'],
    auth_mode: 'API_KEY',
    proxy: { base_url: 'https://api.abyssale.com' },
    docs_connect: 'https://nango.dev/docs/api-integrations/abyssale/connect',
    credentials: {
      apiKey: { title: 'API Key', description: 'Your workspace API key.' },
    },
  },
  // Gmail is built, and stands in for Nango's own listing of it.
  {
    name: 'google-mail',
    display_name: 'Gmail',
    categories: ['popular'],
    auth_mode: 'OAUTH2',
    proxy: { base_url: 'https://gmail.googleapis.com' },
  },
]

test('the catalog offers what its broker lists, a search finds it, and Connect makes it an integration', async () => {
  let s = await setup()
  await s.at.apply([brokerKey('nango', 'nk')], KERNEL)
  let asked: string[] = []
  let real = globalThis.fetch
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let u = new URL(input instanceof Request ? input.url : String(input))
    let said = `${init?.method ?? 'GET'} ${u.host}${u.pathname}`
    asked.push(said)
    let answer = (body: unknown, status = 200) =>
      Promise.resolve(Response.json(body, { status }))
    if (u.host == 'logos.test') {
      return Promise.resolve(
        new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      )
    }
    if (said == 'GET api.nango.dev/providers') {
      return answer({ data: PROVIDERS })
    }
    if (u.host == 'raw.githubusercontent.com') {
      return Promise.resolve(
        new Response(
          '<a id="apis-with-a-nango-managed-oauth-app"></a>\n' +
            '- [HubSpot](/api-integrations/hubspot)\n' +
            '- [Gmail](/api-integrations/google-mail)\n</Accordion>',
        ),
      )
    }
    if (said == 'GET api.nango.dev/integrations/hubspot') {
      return answer({}, 404)
    }
    if (said == 'POST api.nango.dev/integrations') return answer({ data: {} })
    if (said == 'POST api.nango.dev/connect/sessions') {
      return answer({ data: { connect_link: 'https://connect.test/?s=1' } })
    }
    return real(input, init)
  }
  try {
    await s.at.apply([{
      entity: { eid: integrationEid('hubspot') },
      integration: {
        name: 'hubspot',
        title: 'HubSpot',
        categories: ['crm'],
        hosts: ['api.hubapi.com'],
        description: 'A customer workspace.',
        details: 'Reads contacts.',
        docs: 'https://hubspot.com/docs',
        broker: { name: 'nango', integration: 'hubspot' },
        image: 'https://logos.test/hubspot.svg',
      },
      featured: { at: '2026-11-13T10:00:00.000Z' },
      unchecked: {},
    }, {
      entity: { eid: integrationEid('account-host') },
      integration: {
        name: 'account-host',
        title: 'Account Host',
        categories: [],
        hosts: [],
        description: 'A service needing an account-specific host.',
      },
      unchecked: {},
    }, {
      // Nango's own listing of Gmail, described for the directory: the built
      // gmail stands in for it.
      entity: { eid: integrationEid('google-mail') },
      integration: {
        name: 'google-mail',
        title: 'Gmail',
        categories: ['productivity'],
        hosts: ['gmail.googleapis.com'],
        broker: { name: 'nango', integration: 'google-mail' },
      },
      featured: { at: '2026-11-13T10:00:00.000Z' },
      unchecked: {},
    }], KERNEL)
    let directory = (await listing((q) => meta(s.p.env).query(q as Line))).map((
      i,
    ) => i.name)
    assert(directory.includes('gmail') && !directory.includes('google-mail'))
    let gmail = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'google-mail',
    })
    assertEquals(
      [gmail.asked?.name, gmail.asked?.available],
      ['gmail', undefined],
    )
    // The page graph in the browser holds this row, and keeps only what its
    // words declare.
    let words = loadVocab([connectionsWords])
    let tab = graph({ vocab: words, storage: storage(open(':memory:'), words) })
    await tab.apply([pageRow(s.space.eid, '', gmail)])
    assertEquals(
      pageOf(await tab.read('.connectionsPage&*'))?.standIns?.['google-mail'],
      'gmail',
    )
    let unavailable = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'account-host',
    })
    assertEquals(unavailable.asked?.name, 'account-host')
    assertEquals(unavailable.asked?.available, false)
    let found = await connectionsOf(s.p.env, s.space, s.person, {
      find: 'hub',
    })
    assertEquals(
      found.catalog!.found.map((o) => [
        o.name,
        o.title,
        integrationLogo(o),
      ]),
      [['hubspot', 'HubSpot', 'https://yaks.app/connections/logo/hubspot']],
    )
    let page = await connectionsOf(s.p.env, s.space, s.person)
    // What is featured leads, and each category opens the rest.
    let featured = page.catalog!.featured.map((o) => o.name)
    assert(featured.includes('hubspot'))
    assertEquals(featured.includes('abyssale'), false)
    assertEquals(featured.includes('google-mail'), false)
    assert(
      page.catalog!.kinds.some((k) => k.name == 'crm' && k.label == 'CRM'),
    )
    assertEquals(page.catalog!.found, [])
    // The broker is asked once, and the list kept for the next page.
    assertEquals(asked.filter((a) => a.endsWith('/providers')).length, 1)
    // Opened to add one only the catalog lists, it says how to get its key.
    let adding = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'abyssale',
    })
    assertEquals([adding.asked?.name, adding.asked?.keyed], ['abyssale', true])
    let help = async (
      connections: Awaited<ReturnType<typeof connectionsOf>>,
    ) => {
      let res = desk({
        space: 'ada',
        apps: [],
        view: 'connections',
        drawn: [pageRow('space', '', connections)],
      }, s.p.env)
      let { document } = parseHTML(await res.text())
      let fold = [...document.querySelectorAll('details')].find((d) =>
        d.querySelector('summary')?.textContent?.startsWith('How to get')
      )!
      return fold.querySelector('.More_Body')!
    }
    let link = async (
      connections: Awaited<ReturnType<typeof connectionsOf>>,
    ) => {
      let body = await help(connections)
      let a = body.querySelector('a')!
      assertEquals(body.textContent, a.textContent)
      return a.getAttribute('href')
    }
    let guide = 'https://nango.dev/docs/api-integrations/abyssale/connect'
    assertEquals(await link(adding), guide)
    // A description already copied into an integration should also fall back
    // to its guide. The old catalog wrote field descriptions as Markdown.
    await s.at.apply([{
      entity: { eid: integrationEid('abyssale') },
      integration: {
        name: 'abyssale',
        title: 'Abyssale',
        built: true,
        categories: ['design'],
        connects: 'key',
        hosts: ['api.abyssale.com'],
        instructions: '- **API Key**: Your workspace API key.',
      },
    }], KERNEL)
    assertEquals(
      await link(
        await connectionsOf(s.p.env, s.space, s.person, {
          add: 'abyssale',
        }),
      ),
      guide,
    )
    // Opened to add one the directory describes, it says what it is, though
    // the catalog reads no prose.
    let described = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'hubspot',
    })
    assertEquals(
      [described.asked?.face.description, described.asked?.face.details],
      ['A customer workspace.', 'Reads contacts.'],
    )
    // Connect makes it ready at Nango, writes it as an integration with its
    // logo, and sends the person to sign in there.
    let sent = await s.post({ do: 'add', integration: 'hubspot' })
    assert(sent instanceof Response)
    assertEquals(sent.headers.get('location'), 'https://connect.test/?s=1')
    assert(asked.includes('POST api.nango.dev/integrations'))
    let [hub] = await s.at.query(
      line`.entity.eid=${integrationEid('hubspot')}&.integration`,
    )
    let i = hub.integration as Record<string, unknown>
    assertEquals(
      [i.title, i.hosts, i.broker, i.built, i.logo],
      [
        'HubSpot',
        ['api.hubapi.com'],
        { name: 'nango', integration: 'hubspot' },
        true,
        '<svg xmlns="http://www.w3.org/2000/svg"/>',
      ],
    )
    assertEquals(i.description, 'A customer workspace.')
    assertEquals(i.details, 'Reads contacts.')
    assertEquals(i.docs, 'https://hubspot.com/docs')
    // A custom row sharing a catalog name stays under its owner's control.
    await s.at.apply([{
      entity: { eid: integrationEid('abyssale') },
      integration: {
        name: 'abyssale',
        title: 'Our design account',
        owner: s.space.eid,
        hosts: ['api.design.example'],
      },
    }], KERNEL)
    // A key is kept here, sent only to its hosts, and Nango never asked.
    let before = asked.length
    assertEquals(
      await s.post({ do: 'add', integration: 'abyssale', key: 'a-key' }),
      { say: 'Saved. The key is kept safe and never shown again.', no: false },
    )
    assertEquals(asked.slice(before).filter((a) => a.includes('nango')), [])
    let [aby] = await s.at.query(
      line`.entity.eid=${integrationEid('abyssale')}&.integration`,
    )
    assertEquals(
      (aby.integration as { hosts: string[] }).hosts,
      ['api.design.example'],
    )
    // Both are connected here now, and offered no more.
    let after = await connectionsOf(s.p.env, s.space, s.person, { find: 'a' })
    assertEquals(
      after.catalog!.found.some((o) =>
        ['hubspot', 'abyssale'].includes(o.name)
      ),
      false,
    )
    assertStringIncludes(s.dump(), 'abyssale')
    assertEquals(s.dump().includes('a-key'), false)
  } finally {
    globalThis.fetch = real
  }
})

let recoverable = await setup()
await recoverable.post({
  do: 'add',
  integration: 'Weather',
  hosts: 'api.weather.test',
  key: 'sk-before',
})
let recoveredEid = (await recoverable.shown()).list[0].eid
await recoverable.post({
  do: 'key',
  connection: recoveredEid,
  key: 'sk-after',
})
await recoverable.post({ do: 'disconnect', connection: recoveredEid })
let recoveredVersion = (await vaultOf(recoverable.p.env).trash()).findLast((
  one,
) => one.eid == recoveredEid)!

test('the Connections page restores a chosen old key after its connection was removed', async () => {
  let s = recoverable
  let rows = await connectionsOf(s.p.env, s.space, s.person, { trash: true })
  assert(rows.trash!.some((one) => one.id == recoveredVersion.id))
  assertEquals(
    await s.post({ do: 'restore-credential', retained: recoveredVersion.id }),
    {
      say:
        "Weather's saved credential is restored. Its connection is available on this page; choose which apps use it.",
      no: false,
    },
  )
  assertEquals((await vaultOf(s.p.env).read(recoveredEid))?.value, 'sk-before')
  assert(
    (await vaultOf(s.p.env).trash()).some((one) =>
      one.id == recoveredVersion.id
    ),
  )
  assertEquals(
    (await s.shown()).list.find((one) => one.eid == recoveredEid)?.held,
    true,
  )
})

let personalTrash = await setup()
let personalWho = { person: personalTrash.person, role: 'owner' } as const
let [homeSeat] = await personalTrash.dir.seats(personalWho.person, 'owner')
await personalTrash.at.apply([
  { entity: { eid: homeSeat.seat }, member: { own: true } },
  {
    entity: { eid: '$sibling' },
    doc: { title: 'Sibling' },
    space: { slug: 'sibling', store: 'sibling' },
  },
  {
    entity: { eid: '$seat' },
    member: { space: '$sibling', person: personalWho.person, role: 'owner' },
  },
], KERNEL)
let sibling = (await personalTrash.dir.space('sibling'))!
let personalDoor = await asks(personalTrash, 'Weather', ['api.weather.test'])
assertEquals(
  (await personalDoor.door(personalWho, posted({ key: 'personal-key' })))
    .status,
  303,
)
let personalPage = async (space: typeof sibling) =>
  pageOf([
    await connectionsRow(
      personalTrash.p.env,
      personalTrash.dir,
      personalWho,
      space,
      'trash=1',
    ),
  ])!
let personalEid = (await personalPage(personalTrash.space)).list
  .find((one) => one.own)!.eid
await personalTrash.post({ do: 'disconnect', connection: personalEid })
let personalVersion = (await vaultOf(personalTrash.p.env).trash()).find((one) =>
  one.eid == personalEid
)!

test('a personal credential can only be found and restored in its owner’s home space', async () => {
  let { p: { env }, dir, post, space } = personalTrash
  let form = { do: 'restore-credential', retained: personalVersion.id }
  assertEquals((await personalPage(space)).trash?.map((one) => one.id), [
    personalVersion.id,
  ])
  assertEquals((await personalPage(sibling)).trash, [])
  assertEquals(
    await connecting(
      new Request('https://yaks.app/manage/sibling/connections'),
      env,
      sibling,
      personalWho,
      posted(form).body,
    ),
    {
      say: 'The saved credential is no longer available in the space.',
      no: true,
    },
  )
  assertEquals(
    await trashedCredential.find(
      dir,
      sibling,
      personalVersion.id,
      env,
      personalWho.person,
    ),
    null,
  )
  assertEquals((await post(form) as Said).no, false)
  assertEquals(
    (await personalPage(space)).list.find((one) => one.eid == personalEid)?.own,
    true,
  )
  assertEquals((await personalPage(sibling)).list, [])
})

// Nango, as far as a Gmail connect asks it: the session it makes, tagged as
// `begin` asked, and the sign-in finished there once someone approves at
// Google, under the account `approved` names. The beginner signs in to
// yaks.app as ada@example.com.
let brokered = async () => {
  let s = await setup()
  await s.at.apply([
    brokerKey('nango', 'nk'),
    { entity: { eid: s.person }, email: { address: 'ada@example.com' } },
    { entity: { eid: s.space.eid }, doc: { title: 'Acme\nPayroll' } },
  ], KERNEL)
  let nango = {
    tags: {} as Record<string, string>,
    approved: '',
    forgot: [] as string[],
    // Whether Nango refuses to start a session, as it does for an
    // integration it has no configuration of.
    refuses: false,
  }
  let real = globalThis.fetch
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let r = new Request(input, init)
    let u = new URL(r.url)
    if (u.host != 'api.nango.dev') return real(r)
    if (r.method == 'POST' && u.pathname == '/connect/sessions') {
      if (nango.refuses) {
        return Response.json({ error: { code: 'invalid_body' } }, {
          status: 400,
        })
      }
      nango.tags = (await r.json()).tags
      return Response.json({
        data: { connect_link: 'https://connect.nango.dev/?session_token=s' },
      })
    }
    if (u.pathname == '/connections') {
      return Response.json({
        connections: nango.approved
          ? [{
            connection_id: `n-${nango.approved}`,
            provider_config_key: 'google-mail',
            tags: nango.tags,
          }]
          : [],
      })
    }
    if (r.method == 'DELETE') {
      nango.forgot.push(decodeURIComponent(u.pathname.split('/').at(-1)!))
      return Response.json({})
    }
    return Response.json({
      connection_config: { emailAddress: nango.approved },
      credentials: {
        access_token: 'G1',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
    })
  }
  let gmail = async () =>
    (await s.shown()).list.find((c) => c.integration == 'gmail')
  // The letters written about the connection, as their bodies.
  let mailed = async () =>
    (await s.at.query(line`.mail.target=${(await gmail())!.eid}&*`))
      .map((b) => String(comp(b, 'doc').body))
  // The link a letter carries, opened (GET) or answered (POST).
  let opened = async (link: string, chose?: string) => {
    let form = new FormData()
    if (chose) form.set('answer', chose)
    let req = new Request(link, chose ? { method: 'POST', body: form } : {})
    let res = await callback({ env: s.p.env, req, path: APPROVE, space: null })
    return parseHTML(await res!.text()).document
  }
  let answer = async (link: string, chose?: string) =>
    (await opened(link, chose)).querySelector('h1')?.textContent
  // The lead of the page the link opens.
  let lead = async (link: string) =>
    (await opened(link)).querySelector('p')?.textContent ?? ''
  return {
    ...s,
    nango,
    gmail,
    mailed,
    opened,
    answer,
    lead,
    [Symbol.dispose]: () => (globalThis.fetch = real),
  }
}

test("a sign-in Nango won't start is said plainly, and is reported as ours", async () => {
  using s = await brokered()
  s.nango.refuses = true
  let reported: Bundle[][] = []
  let ERRORS = {
    send: (rows: Bundle[]) => Promise.resolve(void reported.push(rows)),
  }
  let said = await within(
    { ERRORS },
    {},
    () => s.post({ do: 'add', integration: 'gmail' }),
  )
  // The queue also receives health rows from successful Nango calls.
  // The answer names the failure occurrence, not the first row sent.
  let occurrences = reported.flat().filter((row) => row.error)
  assertEquals(occurrences.length, 1)
  let [occurrence] = occurrences
  assertStringIncludes(
    String(comp(occurrence, 'exception').value),
    'Nango refused POST /connect/sessions: 400',
  )
  assertEquals(said, {
    say: 'The sign-in could not start. We’ve been told and are fixing it.',
    no: true,
    filed: occurrence.entity.eid,
  })
  assertEquals(theirs(new BrokerError(400, 'Nango refused')), false)
})

test("a Gmail connect approved at Nango by an account not the beginner's attaches nothing until that account confirms", async () => {
  using s = await brokered()
  let sent = await s.post({ do: 'add', integration: 'gmail' }) as Response
  // What the beginner holds is Nango's link, which opens anywhere; the
  // session names them by their verified address.
  assertEquals(
    sent.headers.get('location'),
    'https://connect.nango.dev/?session_token=s',
  )
  assertEquals(s.nango.tags.end_user_email, 'ada@example.com')
  // Bob opens it and approves his mailbox; no browser of the beginner's
  // takes any part. The beginner then opens their Connections page.
  s.nango.approved = 'bob@example.com'
  let held = await s.gmail()
  assertEquals([held?.held, held?.account || undefined], [false, undefined])
  assertStringIncludes(held!.saving, 'bob@example.com')
  // Bob, and only Bob, is written to once, with a link that asks him.
  let [letter, ...more] = await s.mailed()
  assertEquals(more, [])
  assertStringIncludes(letter, 'ada@example.com began this connect')
  let named = 'ada.yaks.app (its owner calls it “Acme Payroll”)'
  assertStringIncludes(letter, `for the space ${named}`)
  let link = /https:\S+/.exec(letter)![0]
  assertEquals(await s.answer(link), 'Connect Gmail?')
  assertStringIncludes(await s.lead(link), `connected to the space ${named},`)
  assertEquals((await s.gmail())?.held, false)
  // Declining forgets his grant at Nango, and the link opens nothing more.
  assertEquals(await s.answer(link, 'decline'), 'Not connected')
  assertEquals(s.nango.forgot, ['n-bob@example.com'])
  assertEquals(await s.answer(link, 'connect'), 'Nothing to confirm')
  assertEquals((await s.gmail())?.held, false)
})

test('a Gmail connect held for its approver connects once that account confirms', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'bob@example.com'
  await s.shown()
  let [letter] = await s.mailed()
  let link = /https:\S+/.exec(letter)![0]
  assertEquals(await s.answer(link, 'connect'), 'Connected')
  assertEquals([(await s.gmail())?.held, (await s.gmail())?.account], [
    true,
    'bob@example.com',
  ])
  assertEquals(s.nango.forgot, [])
})

test('a mailed connection approval shows progress while either answer is being sent', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'bob@example.com'
  await s.shown()
  let [letter] = await s.mailed()
  let link = /https:\S+/.exec(letter)![0]
  let document = await s.opened(link)
  assert(document.querySelector('script[src*="_sending"]'))
  let form = document.querySelector<HTMLFormElement>('form')!
  let win = document.defaultView
  assert(win)
  assertEquals(form.getAttribute('method'), 'post')
  let address = new URL(link)
  let sent: [string | null, string | undefined][] = []
  form.submit = () =>
    sent.push([
      form.getAttribute('action'),
      form.querySelector<HTMLInputElement>('input[name=answer]')?.value,
    ])
  sending(Object.create(win, {
    location: { value: address },
    requestAnimationFrame: { value: () => 0 },
  }))

  for (let answer of ['connect', 'decline']) {
    let button = form.querySelector(`button[value=${answer}]`)
    assert(button)
    let submit = new win.Event('submit', { bubbles: true, cancelable: true })
    Object.defineProperty(submit, 'submitter', { value: button })
    form.dispatchEvent(submit)

    assertEquals(sent.at(-1), [
      address.pathname + address.search,
      answer,
    ])
    assert(form.parentElement!.hasAttribute('hidden'))
    assertEquals(
      document.querySelector('.Loading[role=status]')?.textContent,
      'Sending your answer…',
    )

    let back = new win.Event('pageshow')
    Object.defineProperty(back, 'persisted', { value: true })
    win.dispatchEvent(back)
    assert(!form.parentElement!.hasAttribute('hidden'))
    assertEquals(form.querySelector('input[name=answer]'), null)
    assertEquals(document.querySelector('.Loading[role=status]'), null)
  }
  assertEquals(sent.length, 2)
})

test('a Gmail connect held for its approver past its day connects nothing by the mailed link', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'bob@example.com'
  await s.shown()
  let [letter] = await s.mailed()
  let link = /https:\S+/.exec(letter)![0]
  let eid = (await s.gmail())!.eid
  let [b] = await s.at.query(line`.entity.eid=${eid}&.approving`)
  await s.at.apply([{
    entity: { eid },
    approving: {
      ...comp(b, 'approving'),
      at: new Date(Date.now() - 86_400_001).toISOString(),
    },
  }], KERNEL)
  assertEquals(await s.answer(link), 'Nothing to confirm')
  assertEquals(await s.answer(link, 'connect'), 'Nothing to confirm')
  assertEquals((await s.gmail())?.held, false)
})

test("a Gmail connect approved by the beginner's own address connects at once, and asks nobody", async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'ada@example.com'
  assertEquals([(await s.gmail())?.held, (await s.gmail())?.account], [
    true,
    'ada@example.com',
  ])
  assertEquals(await s.mailed(), [])
})

test('confirmed credential purge forgets the grant kept by a disconnected Gmail connection', async () => {
  using s = await brokered()
  await s.post({ do: 'add', integration: 'gmail' })
  s.nango.approved = 'ada@example.com'
  let connection = (await s.gmail())!
  assertEquals(connection.held, true)
  await s.post({ do: 'disconnect', connection: connection.eid })
  await s.p.settled()
  assertEquals(s.nango.forgot, [])

  let { env } = s.p
  let [saved] = await retainedCredentials(env, s.dir, s.space, s.person)
  assertEquals(saved.eid, connection.eid)
  await trashedCredential.act(env, s.dir, s.space, saved, {
    person: s.person,
    role: 'owner',
  })
  assertEquals(await retainedCredentials(env, s.dir, s.space, s.person), [])
  await s.p.settled()
  assertEquals(s.nango.forgot, ['n-ada@example.com'])
})

test('the connection owner can upload and replace their custom service icon', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather private',
    hosts: 'api.weather.example',
    key: 'example-key',
  })
  let [row] = await s.at.query(
    line`.connection.integration=${'Weather private'}`,
  )
  let image = async (svg: string) => {
    let done = await s.post({
      do: 'icon',
      connection: row.entity.eid,
      icon: new File([svg], 'icon.svg', { type: 'image/svg+xml' }),
    }) as Said
    assertEquals(done.no, false)
    let [i] = await s.at.query(
      line`.entity.eid=${integrationEid('Weather private')}&.integration`,
    )
    let url = integrationLogo(
      i.integration as { name: string; image: string },
    )!
    assertEquals(done.upload?.url, url)
    assertEquals(done.upload?.bytes, new Blob([svg]).size)
    let res = await logoDoor(s.p.env, new URL(url).pathname)
    assertEquals(await res?.text(), svg)
    return url
  }
  let first = await image('<svg xmlns="http://www.w3.org/2000/svg"/>')
  let second = await image(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
  )
  assert(first != second)
})

test('an unavailable server list and service grants leave saved connections usable', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'kept',
  })
  let reports: Bundle[] = []
  s.p.env.ERRORS = {
    send: (rows) => (reports.push(...rows), Promise.resolve()),
  }
  let pending: Promise<void>[] = []
  let page = await within(
    s.p.env,
    {},
    () =>
      connectionsOf(s.p.env, s.space, s.person, {
        own: true,
        services: Promise.reject(Error('grants unavailable')),
        mcp: () => {
          throw Error('server list unavailable')
        },
      }),
    undefined,
    { retain: (work) => pending.push(work) },
  )
  await Promise.all(pending)
  assertEquals(page.unavailable, ['MCP servers', 'authorized services'])
  assertEquals(page.list.map((c) => [c.integration, c.held]), [[
    'Weather',
    true,
  ]])
  assert(!JSON.stringify(page).includes('server list unavailable'))
  assertStringIncludes(JSON.stringify(reports), 'grants unavailable')
  assertStringIncludes(JSON.stringify(reports), 'server list unavailable')
})
