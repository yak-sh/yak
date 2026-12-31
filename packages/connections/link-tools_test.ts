// The tools and page acts that link a space's connections to an app: who may
// attach, what a worker is handed, and who outside the space it reaches.
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  call,
  CONNECTION,
  envOf,
  integrationEid,
  need,
  USES,
} from '@yaks/connections'
import { edgeEid, link } from '@yaks/edge'
import { type Comp, mint } from '@yaks/graph'
import { comp } from './connection-reads.ts'
import {
  connectionNamed,
  ctxOf,
  liveApp,
  outsiders,
  run,
  setup,
  spaceKeeps,
} from './desk_fixture_test.ts'

let WEATHER = 'https://api.weather.test'

let modeFixture = async () => {
  let s = await setup()
  let app = await liveApp(s)
  let editor = mint()
  await s.at.apply([
    { entity: { eid: editor }, person: {} },
    {
      entity: { eid: '$editor' },
      member: { space: s.space.eid, person: editor, role: 'editor' },
    },
  ])
  let as = (person: string, name: string, args: Record<string, unknown>) =>
    run(s, person, name, { app: app.slug, ...args })
  await as(s.person, 'connection_need', {
    integration: 'TEST_KEY',
    why: { does: 'Shows the forecast.' },
  })
  let [connection] = await s.at.query('.connection.integration=TEST_KEY')
  await s.post({
    do: 'key',
    connection: connection.entity.eid,
    key: 'fixture-key',
  })
  return { ...s, app, editor, run: as }
}

// The tools write as their caller, so the graph's rule
// (@yaks/connections/access) refuses them. A refused write leaves the one
// fixture as it was.
let mode = await modeFixture()
for (let name of ['connection_need', 'secret_set']) {
  test(`${name} cannot make an owner's sentinel connection direct for an editor`, async () => {
    await assertRejects(
      () =>
        mode.run(
          mode.editor,
          name,
          name == 'connection_need'
            ? { integration: 'TEST_KEY', direct: true }
            : { name: 'TEST_KEY', value: 'replacement-key' },
        ),
      Error,
      'connection’s owner',
    )
    let env = await envOf(ctxOf(mode.p.env), mode.app.eid)
    assert(env.TEST_KEY && env.TEST_KEY != 'fixture-key')
  })
}

test('an app handed the key itself gets a sentinel while the connection is limited', async () => {
  let s = await modeFixture()
  await s.run(s.person, 'connection_need', {
    integration: 'Weather',
    hosts: ['api.weather.test'],
    direct: true,
    why: { does: 'Shows the forecast.' },
  })
  let one = (await s.shown()).list.find((c) => c.integration == 'Weather')!
  await s.post({ do: 'key', connection: one.eid, key: 'weather-key' })
  let read = async () => (await envOf(ctxOf(s.p.env), s.app.eid)).WEATHER
  assertEquals(await read(), 'weather-key')
  await s.run(s.person, 'connection_limit', {
    connection: one.eid,
    calls: [`GET ${WEATHER}/days`],
  })
  let limited = await read()
  assert(limited && limited != 'weather-key')
})

test('an app given a connected space key reads it by the name it asked for', async () => {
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
  await run(s, s.person, 'connection_attach', {
    app: 'notes',
    connection: connected.eid,
  })
  let after = await s.shown()
  assertEquals(after.list.length, 1)
  assertEquals(
    after.list[0].apps.map((a) => [a.app, a.binding, a.anyone, a.direct]),
    [[app.eid, 'SKY', false, false]],
  )
  let sent = await envOf(c, app.eid)
  assert(sent.SKY && sent.SKY != key)
  assert(!(await s.dump()).includes(key))
})

test('an app given a key it never asked for reads it by its default binding', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'ESV API',
    hosts: 'api.esv.org',
    key: 'private-esv-key',
  })
  let app = await liveApp(s)
  let [esv] = (await s.shown()).list
  await run(s, s.person, 'connection_attach', {
    app: 'notes',
    connection: esv.eid,
  })
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['ESV_API'])
})

test('attaching a space connection links the app under its binding, open to whom the owner says', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'private-key',
  })
  let app = await liveApp(s)
  let connection = (await s.shown()).list[0].eid
  let attach = (person: string, more: Comp = {}) =>
    run(s, person, 'connection_attach', { app: 'notes', connection, ...more })
  let answer = await attach(s.person)
  assertStringIncludes(answer, 'Only app members')
  assertStringIncludes(answer, 'The credential stays in the vault')
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['WEATHER'])
  // Attached again under a new name, its code reads it by that name.
  await attach(s.person, { binding: 'SKY' })
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['SKY'])
  // Opened to anyone using the app, and closed to its members again.
  let anyone = async (open: boolean) => {
    let said = await attach(s.person, { anyone: open })
    let [l] = await ctxOf(s.p.env).graph.read(
      line`.entity.eid=${edgeEid(app.eid, USES, connection)}&.${USES}`,
    )
    return [comp(l, USES).anyone, said.includes('Anyone who')]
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
    let said = await run(s, s.person, 'connection_attach', {
      app: 'notes',
      connection,
    })
    let [l] = await host.read(line`.entity.eid=${edge}&.${USES}`)
    return [comp(l, USES).anyone, said.includes('Anyone who')]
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
  let said = await run(s, s.person, 'connection_attach', {
    app: 'notes',
    connection,
    anyone: false,
  })
  assertStringIncludes(said, 'Only app members')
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
    s.at.apply([{ entity: { eid: app.eid }, ...bundle }])
  assertEquals(await reach(), [])
  assertEquals(await outsiders(s.p.env, s.space, 'mine', 'notes'), null)
  assertEquals(await connectionNamed(s.p.env, connection), {
    service: 'Weather',
  })
  assertEquals(await connectionNamed(s.p.env, 'mine'), null)
  assertEquals(await outsiders(s.p.env, s.space, connection, 'gone'), null)
  // The space's own owner holding a grant on the app too is still the space.
  await s.at.apply([{
    entity: { eid: mint() },
    grant: { app: app.eid, person: s.person, access: 'editor' },
  }])
  assertEquals(await reach(), [])
  let guest = mint()
  await s.at.apply([{ entity: { eid: guest }, person: {} }, {
    entity: { eid: mint() },
    grant: { app: app.eid, person: guest, access: 'viewer' },
  }])
  assertEquals(await reach(), ['people invited to this app alone'])
  await set({ join: { policy: { domain: 'x.com' } } })
  await set({
    installed: {
      of: mint(),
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

// Under the names they have now, and the ones the directory listed.
for (let prefix of ['', 'app_']) {
  test(`${prefix}secret_set, list and remove keep a key the worker reads as itself, name it, and forget it`, async () => {
    let s = await setup()
    let app = await liveApp(s)
    let as = (name: string, args: Record<string, unknown> = {}) =>
      run(s, s.person, prefix + name, { app: 'notes', ...args })
    let env = () => envOf(ctxOf(s.p.env), app.eid)

    assertStringIncludes(
      await as('secret_set', { name: 'WEATHER_KEY', value: 'sk-w' }),
      'WEATHER_KEY is set',
    )
    assertEquals(await env(), { WEATHER_KEY: 'sk-w' })
    // Set again, the name keeps its one connection and takes the new value.
    await as('secret_set', { name: 'WEATHER_KEY', value: 'sk-w2' })
    assertEquals(await env(), { WEATHER_KEY: 'sk-w2' })
    assertStringIncludes(await as('secret_list'), 'notes: WEATHER_KEY')

    assertStringIncludes(
      await as('secret_remove', { name: 'WEATHER_KEY' }),
      'no longer reads env.WEATHER_KEY',
    )
    assertEquals(await env(), {})
    assertEquals(await as('secret_list'), 'ada/notes has no secrets')
    // Read by no app now, the key is kept for the person to forget.
    assertEquals((await ctxOf(s.p.env).graph.read('.connection')).length, 1)
  })
}

test('a call no person approved gives an app no connection, and may still close or rename its link', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'private-key',
  })
  let app = await liveApp(s)
  let connection = (await s.shown()).list[0].eid
  let attach = (more: Comp, approved = false) =>
    run(
      s,
      s.person,
      'connection_attach',
      { app: 'notes', connection, ...more },
      approved,
    )
  let waits = (more: Comp) => assertRejects(() => attach(more), Error, 'yes')
  await waits({})
  assertEquals(await envOf(ctxOf(s.p.env), app.eid), {})
  await attach({}, true)
  await waits({ anyone: true })
  await attach({ binding: 'SKY' })
  await attach({ anyone: false })
  assertEquals(Object.keys(await envOf(ctxOf(s.p.env), app.eid)), ['SKY'])
})

test('a limit is narrowed at once, and widened only once its owner approved', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'private-key',
  })
  let connection = (await s.shown()).list[0].eid
  let limit = (calls: string[] | null, approved = false, person = s.person) =>
    run(s, person, 'connection_limit', { connection, calls }, approved)
  let ask = (path: string) =>
    call(
      { ...ctxOf(s.p.env), fetch: () => Promise.resolve(new Response('ok')) },
      connection,
      new Request(WEATHER + path),
    )
  let [days, keys] = [`GET ${WEATHER}/days/{day}`, `GET ${WEATHER}/keys`]
  await assertRejects(() => limit(['GET https://evil.test/x']), Error, 'host')
  await limit([days, keys])
  await limit([days])
  assertEquals((await s.shown()).list[0].calls, [days])
  await ask('/days/1')
  await assertRejects(() => ask('/keys'), Error, 'limited')
  await assertRejects(() => limit([keys]), Error, 'yes')
  await assertRejects(() => limit(null), Error, 'yes')
  await assertRejects(() => limit([days], true, mint()), Error, 'owner')
  // Nor does a write of the person's own through the directory.
  await s.at.apply([{ entity: { eid: connection }, limited: null }], {
    'x-yak-person': s.person,
    'x-yak-role': 'owner',
  }).catch(() => {})
  await assertRejects(() => ask('/keys'), Error, 'limited')
  await limit(null, true)
  assertEquals((await s.shown()).list[0].calls, undefined)
  await ask('/keys')
})

test('an app joining a request already made says why it needs it', async () => {
  let s = await modeFixture()
  let ask = (more: Comp) =>
    s.run(s.person, 'connection_need', {
      integration: 'Weather',
      hosts: ['api.weather.test'],
      ...more,
    })
  await ask({ why: { does: 'Shows the forecast.' } })
  let second = mint()
  await s.at.apply([{
    entity: { eid: second },
    doc: { title: 'Trips' },
    app: { slug: 'trips', space: s.space.eid, version: 0, store: 'ada/trips' },
  }])
  await assertRejects(() => ask({ app: 'trips' }), Error, 'why.does')
  await ask({ app: 'trips', why: { does: 'Picks a dry day.' } })
  // One that said why may be asked for again without it.
  await ask({ binding: 'SKY' })
})
