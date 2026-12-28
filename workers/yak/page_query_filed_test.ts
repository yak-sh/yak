// A Store's failure reaches the page as the one occurrence its door filed: the
// page's query door relays it with `x-yak-filed`, so neither the kernel nor the
// page's reporter (@yaks/tracker/page) files it again.
import { clock, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { FILED } from '@yaks/api/refuse'
import * as apps from './apps.ts'
import { within } from '@yaks/workerd/defects'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, as } from '../../packages/identity/testing.ts'

let timeout = (filed: boolean) =>
  Response.json({
    error: 'StoreTimeout',
    message: 'The Store is taking longer than usual. Try again shortly.',
  }, { status: 504, headers: filed ? { [FILED]: '1' } : {} })

let ask = async (filed: boolean) => {
  let time = clock()
  let reports: Bundle[] = []
  await using scenario = platform({
    ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) },
  })
  let { env } = scenario
  await seeded(env, 'private')
  let cookie = await as(ADA)
  let { get } = env.STORE
  env.STORE = {
    ...env.STORE,
    get: (id, options) => ({
      fetch: (request) =>
        new URL(request.url).pathname == '/query' &&
          new URL(request.url).searchParams.get('q')?.includes('.recipe')
          ? Promise.resolve(timeout(filed))
          : get(id, options).fetch(request),
    }),
  }
  let answer = await within(
    env,
    {},
    () =>
      apps.fetch(
        visit('/cookbook/api/query?.recipe&?doc', { headers: { cookie } }),
        env,
      ),
    time,
  )
  await time.advance(10_000)
  return {
    status: answer.status,
    filed: answer.headers.get(FILED),
    body: await answer.json(),
    reports: reports.filter((row) => row.exception).length,
  }
}

test("a Store's filed timeout reaches the page as filed, and is filed once", async () => {
  assertEquals(await ask(true), {
    status: 504,
    filed: '1',
    body: {
      error: {
        code: 'refused',
        message: 'The Store is taking longer than usual. Try again shortly.',
        name: 'StoreTimeout',
      },
    },
    reports: 0,
  })
})

test('a Store failure nobody filed is filed at the page door and says so', async () => {
  let { status, filed, reports } = await ask(false)
  assertEquals({ status, filed, reports }, {
    status: 504,
    filed: '1',
    reports: 1,
  })
})
