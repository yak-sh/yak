import { mint } from '@yaks/graph'
import { test } from '@yaks/testing'
import { assertEquals, assertMatch, assertStringIncludes } from '@std/assert'
import { preparedPlatform } from './testing.ts'
import { endpoints } from './endpoints.ts'
import type { Env } from './env.ts'
import { connectorTools } from './connector-tools.ts'

let stats = connectorTools.find(({ name }) => name == 'app_stats')!.run
let person = mint(), space = mint(), quiet = mint(), busy = mint()
let { dir } = preparedPlatform('views-tools')
await dir.stamp({
  entities: [
    { entity: { eid: person }, person: {} },
    { entity: { eid: space }, space: { slug: 'visits', store: 'visits' } },
    { entity: { eid: mint() }, member: { person, space, role: 'owner' } },
    ...[quiet, busy].map((eid, i) => ({
      entity: { eid },
      app: { space, slug: i ? 'busy' : 'quiet', access: 'public', version: 1 },
    })),
  ],
})

test('app_stats with no analytics token says so, once', async () => {
  let answer = await stats(
    { dir, person, env: {} as Env },
    { space: 'visits', app: 'quiet' },
  )
  assertStringIncludes(answer.text, 'not switched on')
})

test('app_stats with no app counts every app of the space', async () => {
  let day = new Date().toISOString().slice(0, 10)
  let api = endpoints(globalThis).open(async (request) => {
    assertEquals(request.method, 'POST')
    assertEquals(
      new URL(request.url).pathname,
      '/accounts/account/analytics_engine/sql',
    )
    let sql = await request.text()
    assertStringIncludes(sql, quiet)
    assertStringIncludes(sql, busy)
    return Response.json({
      data: / AS day,/.test(sql)
        ? [
          { app: quiet, day, kind: 'person', views: 2 },
          { app: busy, day, kind: 'person', views: 9 },
        ]
        : [],
    })
  })
  try {
    let env = {
      CF_ACCOUNT: 'account',
      CF_ANALYTICS_TOKEN: 'token',
      ANALYTICS_API: api.url,
    } as Env
    let answer = await stats({ dir, person, env }, { space: 'visits' })
    assertMatch(answer.text, /- busy — 9 \(.*\)\n- quiet — 2 \(/)
  } finally {
    await api.stop()
  }
})
