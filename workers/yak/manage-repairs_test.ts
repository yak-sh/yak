import { repairingAsked, repairingRow } from '@yaks/operator/operator-repairs'
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { managePath } from '@yaks/platform/routes'
import { REACH } from '@yaks/dashboard/page-graph'
import { mint } from '@yaks/graph'
import { appRepairs } from '@yaks/dashboard/space-apps'
import { FIXING } from '@yaks/tracker/app-recovery'
import { fresh, seed, unique } from './probe.ts'

test('the Apps list opens while the Builder owes a repair status', async () => {
  let app: string | undefined
  let waiting = Promise.withResolvers<'repair'>()
  let release = Promise.withResolvers<void>()
  let k = await fresh({}, (env) => {
    env.TRACKER_SECRET = 'repair-test'
    env.TRACKER = {
      fetch: (request) => {
        let query = new URL(request.url).searchParams.get('q')
        return Promise.resolve(
          Response.json(
            app && query?.includes('.reached.person=')
              ? [{
                entity: { eid: mint() },
                during: { app },
                error: {
                  at: new Date().toISOString(),
                  message: 'A test failure',
                },
              }]
              : [],
          ),
        )
      },
    }
    let builders = env.BUILDER
    env.BUILDER = {
      idFromName: (name) => builders.idFromName(name),
      get: (id) => ({
        fetch: async (request) => {
          let asked = new URL(request.url).pathname == '/api/query'
            ? repairingAsked((await request.clone().json()).q)
            : undefined
          if (!asked) return builders.get(id).fetch(request)
          waiting.resolve('repair')
          await release.promise
          return Response.json([repairingRow(asked, asked.ids)])
        },
      }),
    }
  })
  let slug = unique('repairs')
  let { cookie, eids } = await seed(k, [{ slug, apps: ['recipes'] }])
  app = eids[`${slug}/recipes`]
  let page = k.at('yaks.app', managePath('apps', slug), { headers: { cookie } })
  try {
    assertEquals(
      await Promise.race([page.then(() => 'page'), waiting.promise]),
      'page',
    )
  } finally {
    release.resolve()
  }
  let response = await page
  assertEquals(response.status, 200)
  assertStringIncludes(await response.text(), '>recipes</a>')

  let space = eids[slug]
  let q = encodeURIComponent(appRepairs(space))
  let repairs = await k.at('yaks.app', `${REACH}/query?q=${q}`, {
    headers: { cookie },
  })
  assertEquals(repairs.status, 200)
  let [row] = await repairs.json() as { appRepair: unknown }[]
  assertEquals(row.appRepair, { space, app, says: FIXING })
})
