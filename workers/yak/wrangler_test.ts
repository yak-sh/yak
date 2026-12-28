// What yaks.app's deploy door says that no other does.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { DASHBOARD_WARM_VERSION } from '@yaks/platform/routes'
import { catalogKey, toolkits } from '@yaks/esbuild/plan'
import { digest } from '@yaks/graph/sha256'
import { postDeployProbe, stillFailing } from '@yaks/cloudflare/steps'
import { door, keptCatalog, warmDashboard } from './wrangler.ts'

test('the dashboard warm targets the promoted version without signing in', async () => {
  let version = crypto.randomUUID()
  let calls: Request[] = []
  let warm = (served: string, loaded = true) =>
    warmDashboard('production', version, (at, init) => {
      calls.push(new Request(at, init))
      return Promise.resolve(
        new Response(null, {
          status: 303,
          headers: {
            'server-timing': `dashboard_version;desc="${served}"${
              loaded ? ', page_modules;dur=0' : ''
            }`,
          },
        }),
      )
    }, () => {})
  assertEquals(await warm(version), true)
  assertEquals(calls.map((req) => [req.method, req.url, req.redirect]), [
    ['HEAD', 'https://yaks.app/checks', 'manual'],
  ])
  assertEquals(calls[0].headers.get('cookie'), null)
  assertEquals(calls[0].headers.get(DASHBOARD_WARM_VERSION), version)
  assertEquals(
    calls[0].headers.get('cloudflare-workers-version-overrides'),
    `yak="${version}"`,
  )
  assertEquals(await warm(crypto.randomUUID()), false)
  assertEquals(await warm(version, false), false)
})

test('a committed restore hold changes only the post-deploy check for its own environment', async () => {
  let stagingOnly = '[env.staging.vars]\nRESTORE = "on"'
  let productionOnly = '[vars]\nRESTORE = "on"'
  assertEquals(postDeployProbe(door, stagingOnly), door.probes.production)
  assertEquals(
    postDeployProbe(door, productionOnly, 'staging'),
    door.probes.staging,
  )
  assertEquals(
    postDeployProbe(door, '[env.staging.vars]\nRESTORE = "off"', 'staging'),
    door.probes.staging,
  )

  for (
    let { env, config, url } of [
      {
        env: 'staging',
        config: stagingOnly,
        url: 'https://yaks.fyi/_restore/directory',
      },
      {
        env: undefined,
        config: productionOnly,
        url: 'https://yaks.app/_restore/directory',
      },
    ]
  ) {
    let probe = postDeployProbe(door, config, env)!
    let check = (status: number, body: string) =>
      stillFailing(probe, {
        get: (at, init) => {
          let req = new Request(at, init)
          assertEquals([req.url, req.method, req.redirect], [
            url,
            'POST',
            'manual',
          ])
          assertEquals(req.headers.get('authorization'), null)
          return Promise.resolve(new Response(body, { status }))
        },
        tries: 1,
      })
    assertEquals(await check(403, 'the restore key is required'), null)
    assertEquals(
      await check(403, 'blocked at the edge'),
      `${url}: 403 with an unexpected response body`,
    )
    assertEquals(await check(404, 'not held'), `${url}: 404, expected 403`)
    assertEquals(await check(503, 'unavailable'), `${url}: 503, expected 403`)
  }
})

test('a deploy keeps its catalog by the digest a compile makes of its toolkit.json', async () => {
  let dir = await Deno.makeTempDir()
  try {
    let kit = toolkits({
      '@yaks/a': { files: {}, dependencies: {}, version: 'sha256:a' },
    })
    await Deno.mkdir(`${dir}/_compiler`)
    await Deno.writeTextFile(
      `${dir}/_compiler/toolkit.json`,
      JSON.stringify(kit),
    )
    // The compile digests what it parsed (@yaks/esbuild/compiler-toolkit).
    let read = await Response.json(kit).json()
    assertEquals(await keptCatalog(dir), {
      [catalogKey(await digest(JSON.stringify(read)))]:
        '_compiler/packages.json',
    })
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})
