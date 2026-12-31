// What the Connections page is drawn from: a key being saved or failed, what
// nothing asks for, and what is unavailable while the rest stands.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { type Bundle, mint } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { connectionsOf, liveApp, setup } from './desk_fixture_test.ts'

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
      conn(mint(), { provisional: { note: 'saving the key' } }),
      conn(mint(), {
        exception: {},
        content: { body: 'the key could not be saved: boom' },
      }),
    ] as Bundle[])
    let seen = (await s.shown()).list.map((c) => [c.saving, c.failed]).sort()
    assertEquals(seen, [
      ['', 'the key could not be saved: boom'],
      ['saving the key', ''],
    ])
  },
)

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
    send: (rows: Bundle[]) => (reports.push(...rows), Promise.resolve()),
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

test('an unfinished connection shows only where something says what it is for, or it is the one opened', async () => {
  let s = await setup()
  let [left, wanted] = [mint(), mint()]
  let row = (eid: string, integration: string, extra: object = {}) => ({
    entity: { eid },
    connection: { integration, owner: s.space.eid },
    ...extra,
  })
  await s.at.apply([
    row(left, 'Weather'),
    row(wanted, 'Tides', { why: { does: 'Shows when to launch.' } }),
  ] as Bundle[])
  assertEquals((await s.shown()).list.map((c) => c.eid), [wanted])
  let opened = await connectionsOf(s.p.env, s.space, s.person, { open: left })
  assertEquals(opened.list.map((c) => c.eid).sort(), [left, wanted].sort())
})

test('an app in the trash is named by the connection it still uses, and offered none', async () => {
  let s = await setup()
  await s.post({
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'kept',
  })
  let app = await liveApp(s)
  let [{ eid }] = (await s.shown()).list
  await s.at.apply([{
    entity: { eid: mint() },
    edge: { from: app.eid, to: eid },
    uses: { binding: 'WEATHER' },
  }] as Bundle[])
  let using = async () => {
    let [one] = (await s.shown()).list
    return [one.apps.map((a) => [a.title, a.slug]), one.available]
  }
  assertEquals(await using(), [[['Notes', 'notes']], []])
  await s.at.apply([{
    entity: { eid: app.eid },
    app: { slug: null },
    former: { slug: 'notes' },
    trashed: {},
  }] as Bundle[])
  assertEquals(await using(), [[['Notes', 'notes']], []])
})
