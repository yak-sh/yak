import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { managePath } from '@yaks/platform/routes'
import { operatorSettings, settingsOf } from '@yaks/operator/operator-settings'
import { REACH } from '@yaks/dashboard/page-graph'
import { fresh, seed, unique } from './probe.ts'

test('Operator preferences open while the persona settings read waits', async () => {
  let waiting = Promise.withResolvers<'builder'>()
  let release = Promise.withResolvers<void>()
  let k = await fresh({}, (env) => {
    let builders = env.BUILDER
    env.BUILDER = {
      idFromName: (name) => builders.idFromName(name),
      get: (id) => ({
        fetch: async (request) => {
          if (new URL(request.url).pathname != '/operator/settings') {
            return builders.get(id).fetch(request)
          }
          waiting.resolve('builder')
          await release.promise
          return Response.json({ name: 'Aster' })
        },
      }),
    }
  })
  let slug = unique('operator')
  let { cookie, eids } = await seed(k, [{ slug, apps: [] }])
  let path = managePath('operator', slug)
  let page = k.at('yaks.app', path, { headers: { cookie } })
  try {
    assertEquals(
      await Promise.race([page.then(() => 'page'), waiting.promise]),
      'page',
    )
    let response = await page
    assertEquals(response.status, 200)
    let html = await response.text()
    for (let id of ['name', 'voice', 'alerts', 'texts']) {
      assertStringIncludes(html, `id="${id}"`)
    }
    assertStringIncludes(html, '?settings=full')
  } finally {
    release.resolve()
  }
  let query = await k.at('yaks.app', path + '?name=1&unrelated=value', {
    headers: { cookie },
  })
  assertEquals(query.status, 200)
  assertStringIncludes(await query.text(), 'id="alerts"')
  let q = encodeURIComponent(operatorSettings(eids[slug]))
  let changed = await k.at('yaks.app', `${REACH}/query?q=${q}`, {
    headers: { cookie },
  })
  assertEquals(changed.status, 200)
  assertEquals(settingsOf(await changed.json())?.name, 'Aster')
  let full = await k.at('yaks.app', path + '?settings=full', {
    headers: { cookie },
  })
  assertStringIncludes(await full.text(), 'value="Aster"')
})
