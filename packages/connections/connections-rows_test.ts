// What the Connections page is drawn from: a key being saved or failed, a
// person's own icon, and what is unavailable while the rest stands.
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { integrationEid } from '@yaks/connections'
import { type Bundle, mint } from '@yaks/graph'
import { integrationLogo } from '@yaks/platform/routes'
import { within } from '@yaks/workerd/defects'
import type { Said } from './connection-acts.ts'
import { logoDoor } from './connection-catalog.ts'
import { connectionsOf, setup } from './desk_fixture_test.ts'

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
