/// <reference lib="deno.ns" />
// App serving and the page wire: requests through the app router, with the
// directory's decisions over RAM rows. Storage's size and erasure use private
// SQLite through the same host seams as Store; the Operator is a service door.
import { type Row } from '@yaks/platform/directory-row'
import { BROWSER_UA } from './report-testing.ts'
import { sizeOf } from '@yaks/blob'
import { encode } from 'fast-png'
import { blobPrefix } from './blob-key.ts'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Frame } from '@yaks/api'
import type { Wire } from '@yaks/durable-object'
import { graph } from '@yaks/graph'
import { choices } from '@yaks/builders'
import { builderDoc, derived as builderDerived } from '@yaks/builders/vocab'
import { loadTools } from '@yaks/graph/tools'
import { runs as builderRuns } from '../../packages/builders/tools.ts'
import { workshop } from '../../packages/builders/testing.ts'
import { derived as toolDerived } from '@yaks/tools/vocab'
import { preparedStore } from '../../packages/sqlite/testing.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import { cleanup, clock, test, until } from '@yaks/testing'
import * as apps from './apps.ts'
import * as fileDoor from './files.ts'
import {
  appAbout,
  appStore,
  directory,
  spaceOf,
  stamp,
  storeName,
} from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { pageScript } from './page-script.ts'
import { badged, badgeOf } from '@yaks/platform/woven'
import { CLIENT_SCRIPT, readAsset } from './site-assets-probe.ts'
import * as dirPart from './directory.ts'
import { scriptName } from '@yaks/cloudflare/app-scripts'
import { granting } from '@yaks/platform/app-worker-grant'
import { WARMING } from '@yaks/platform/app-worker-shim'
import type { Env } from './env.ts'
import { memoryBucket } from '@yaks/blob/memory'
import { analytics, dataset } from '../../packages/cloudflare/testing.ts'
import { assets } from '../../packages/workerd/testing.ts'
import { app as appFixture, declared } from './directory-fixture.ts'
import { emptied, trash, trashSpace } from './erase.ts'
import { call, type Ctx, type Listed, wrote } from './tools.ts'
import { archive, openIn, serve } from './unseen.ts'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { sweep } from './usage.ts'
import { FREE, PLUS } from '@yaks/platform/plans'
import { monthOf } from '@yaks/platform/meter'
import { size } from '@yaks/fp'
import {
  ADA,
  ADA_OWNS,
  as,
  releaseFiles,
  SECRET,
  seeded,
  visit,
} from './serving-data-probe.ts'
import { platform as bindings } from './directory-rows-probe.ts'
import { operators } from './operator-service-probe.ts'
import { lifecycleStores } from './app-lifecycle-probe.ts'
import { stores } from './app-store-probe.ts'
import { sqliteApp } from './sqlite-app-probe.ts'
import { appDoc, appVocab } from './vocab.ts'
import { addressed } from '@yaks/platform/versions'
import { APP_WARM, appMark, iconAt } from '@yaks/platform/routes'
import { REACH, TAB_PERSON } from '@yaks/platform/page-graph'
import { generatedIconKey } from '@yaks/platform/app-icon'
import { splashPrefix, startup } from '@yaks/platform/splash'
import { digest } from '@yaks/graph/sha256'
import { r2RawObjects } from '@yaks/platform/bucket'
import { handler as gateway } from './kernel.ts'
import { WAKE } from '@yaks/platform/door'
import { SITE_CHECKED } from '@yaks/platform/kept-page'
import { pageAt, SEEN } from '@yaks/platform/kept'
import { fetch as siteFetch } from './site.ts'
import { instrumentEid } from '@yaks/platform/instrument'
import { IDEMPOTENCY } from '@yaks/api/headers'
import { within } from '@yaks/workerd/defects'

let platform = (vars: Partial<Env> = {}, physical = false) => {
  let runtime = bindings(SECRET, { BUILDER: operators, ...vars })
  let host = lifecycleStores(
    runtime.env,
    physical ? (_name, from) => durable(from) : undefined,
  )
  return {
    ...runtime,
    ...host,
    settled: async () => {
      await runtime.settled()
      await host.settled()
    },
  }
}

// The app's own graph, driven the way `@yaks/platform/client.js` drives it.
let client = (env: Env, cookie?: string) => {
  let door = async (path: string, init: RequestInit = {}) => {
    let res = await apps.fetch(
      visit(`/cookbook/api/${path}`, {
        ...init,
        headers: { ...(init.headers as object), ...(cookie ? { cookie } : {}) },
      }),
      env,
    )
    let body = await res.text()
    if (!res.ok) throw new Error(`${res.status} ${body}`)
    return body ? JSON.parse(body) : null
  }
  return {
    apply: (bundles: unknown[]) =>
      door('apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entities: bundles }),
      }) as Promise<{
        ok: boolean
        aliases: Record<string, string>
        bundles: Record<string, unknown>[]
      }>,
    query: <T = Record<string, unknown>[]>(filter = '') =>
      door(`query?${filter}`) as Promise<T>,
    search: (text: string, filter = '') =>
      door(
        `query?${encodeURIComponent(text)}${filter ? `&${filter}` : ''}`,
      ) as Promise<Record<string, unknown>[]>,
    me: () => door('who') as Promise<Record<string, unknown>>,
  }
}

let CAKE = 'c0000000-0000-4000-8000-00000000cake'.replace('cake', '0001')

// The platform's own scripts, read once.
let ASSETS = assets(readAsset)
await pageScript(ASSETS, '/', 0, { badge: 'https://yaks.app/' })

// ---- the tests -------------------------------------------------------------

// The signed-out page has the badge alone in its corner.
let visitorScripts = (html: string, mount: string) => {
  let tags = [...html.matchAll(/<script [^>]*data-yak-at="([^"]*)"[^>]*>/g)]
  assertEquals(tags.map((t) => t[1]), Array(7).fill(mount))
  assert(tags.some(([tag]) => tag.includes('data-yak-badge=')))
  assert(!tags.some(([tag]) => tag.includes('data-yak-sidecar=')))
  return tags.length
}

test('a page is served with its base and its reporter', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  await seeded(env, 'public', scenario.dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode('<!doctype html><head></head><body>hi</body>'),
  )
  let page = await apps.fetch(visit('/cookbook/'), env)
  assertEquals(page.status, 200)
  let html = await page.text()
  assert(html.includes('<base href="/cookbook/">'), html)
  assertStringIncludes(page.headers.get('vary')!, 'Accept')
  let root = 'https://ada.yaks.app/cookbook/'
  assertStringIncludes(
    html,
    `type="application/json" href="${root}llms.json?guide=1"`,
  )
  assertStringIncludes(html, `<noscript><a href="${root}llms.txt?guide=1">`)
  // The opening inline, and the platform's other scripts by address.
  assertEquals(woven(html).length, 1, html)
  visitorScripts(html, '/cookbook/')
  assertStringIncludes(html, 'data-yak-at="/cookbook/" data-yak-version="1"')
  let person = crypto.randomUUID()
  await scenario.dir.apply({
    entities: [{ entity: { eid: person }, person: {} }],
  }, ADA_OWNS)
  let reader = await apps.fetch(
    visit('/cookbook/', { headers: { cookie: await as(person) } }),
    env,
  )
  let seen = await reader.text()
  assertStringIncludes(seen, 'data-yak-sidecar="_feedback-pill.js"')
  assert(!seen.includes('data-yak-edit='))
  assert(!seen.includes('data-yak-badge='))
  // And the client an app imports is the platform's own, beside the doors it
  // wraps.
  let js = await apps.fetch(visit('/cookbook/api/client.js'), env)
  assertEquals(js.status, 200)
  assertEquals(await js.text(), CLIENT_SCRIPT)
})

test('links from a served app carry its referral to the platform', async () => {
  await using scenario = platform()
  let { env, files, dir } = scenario
  let { app } = await seeded(env, 'public', dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode([
      '<a href="https://yaks.app/docs?lang=en&amp;q=one#start">Docs</a>',
      '<a href="https://yaks.app/?ref=k7q2m">Shared by a friend</a>',
      '<a href="https://yaks.app/i/k7q2m">Invite</a>',
      '<a href="https://elsewhere.example/docs">Elsewhere</a>',
      '<a href="./contact">Contact</a>',
    ].join('')),
  )
  let page = await apps.fetch(visit('/cookbook/'), env)
  assertEquals(page.status, 200)
  let html = await page.text()
  assertStringIncludes(
    html,
    `href="https://yaks.app/docs?lang=en&amp;q=one&amp;from_app=${app.eid}#start"`,
  )
  assertStringIncludes(html, 'href="https://yaks.app/?ref=k7q2m"')
  assertStringIncludes(html, 'href="https://yaks.app/i/k7q2m"')
  assertStringIncludes(html, 'href="https://elsewhere.example/docs"')
  assertStringIncludes(html, 'href="./contact"')
})

test('the space’s address carries its referral when a visitor follows either platform link', async () => {
  await using scenario = platform()
  let { env, dir } = scenario
  let { space } = await seeded(env, 'public', dir)
  let page = await apps.fetch(visit('/'), env)
  assertEquals(page.status, 200)
  let html = await page.text()
  assertStringIncludes(html, `href="https://yaks.app/?from_space=${space.eid}"`)
  assertStringIncludes(
    html,
    `href="https://yaks.app/login?return=https%3A%2F%2Fada.yaks.app%2F&amp;from_space=${space.eid}"`,
  )
})

// The client by the name of its bytes (sheets.ts `client`) is the same
// client, which the browser keeps for good. A page held from before a deploy
// names one it no longer holds, and is sent to the client it has.
test('the client by its bytes is kept for good, and an old name finds the client', async () => {
  let name = 'client.abcdef1234.js'
  let ASSETS = assets((path) =>
    readAsset(path == `/_yak/_${name}` ? '/_client.js' : path)
  )
  await using scenario = platform({ ASSETS })
  let { env } = scenario
  await seeded(env, 'public', scenario.dir)
  let kept = await apps.fetch(visit(`/cookbook/api/${name}`), env)
  assertEquals(kept.status, 200)
  assertEquals(
    kept.headers.get('cache-control'),
    'public, max-age=31536000, immutable',
  )
  assertEquals(await kept.text(), CLIENT_SCRIPT)
  let old = await apps.fetch(visit('/cookbook/api/client.0123456789.js'), env)
  assertEquals([old.status, old.headers.get('location')], [302, 'client.js'])
})

test('the badge is on by default, and paid spaces can take it off', async () => {
  let space = (plan: object) =>
    spaceOf(
      {
        entity: { eid: 's' },
        space: { slug: 'ada', store: 'ada' },
        ...plan,
      } as Row,
    )
  let cookbook = { slug: 'cookbook', published: null } as unknown as App
  let wearsBadge = async (more: object) =>
    (await pageScript(
      ASSETS,
      '/cookbook/',
      1,
      badged(space(more), cookbook, {}),
    )).tags.includes('data-yak-badge=')
  assert(await wearsBadge({}))
  assert(await wearsBadge({ badge_hidden: {} }), 'a space that downgraded')
  for (let tier of ['plus', 'pro']) {
    assert(await wearsBadge({ plan: { tier } }))
    assert(!await wearsBadge({ plan: { tier }, badge_hidden: {} }))
  }
})

test('the hostname the browser asked determines the badge', async () => {
  await using scenario = platform()
  let { env, files, dir } = scenario
  let { app } = await seeded(env, 'public', dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode(
      '<!doctype html><head></head><body>Cookbook</body>',
    ),
  )
  await dir.stamp({
    entities: [{
      entity: { eid: crypto.randomUUID() },
      hostname: { name: 'recipes.example', serves: app.eid, stage: 'active' },
    }],
  }, ADA_OWNS)
  let wearsBadge = async (address: string) => {
    let page = await gateway.fetch(new Request(address), env)
    assertEquals(page.status, 200)
    return (await page.text()).includes('data-yak-badge=')
  }
  assert(await wearsBadge('https://ada.yaks.app/cookbook/'))
  assert(!await wearsBadge('https://recipes.example/'))
})

test('a paid space can show its optional byline alongside the badge', async () => {
  let space = (more: object) =>
    spaceOf(
      {
        entity: { eid: 's' },
        space: { slug: 'church', store: 'church' },
        plan: { tier: 'pro' },
        ...more,
      } as Row,
    )
  let app = { eid: 'a', slug: 'site', published: null } as unknown as App
  let tags = async (more: object) =>
    (await pageScript(ASSETS, '/site/', 1, badged(space(more), app, {}))).tags
  let signed = await tags({ byline: {} })
  assertStringIncludes(signed, 'data-yak-byline=')
  assertStringIncludes(signed, 'data-yak-badge="https://yaks.app/?app=a"')
  assertStringIncludes(
    signed,
    'data-yak-badge="https://yaks.app/organizations?app=a"',
  )
  assert(!(await tags({})).includes('data-yak-byline='), 'off unless chosen')
  let lineOnly = await tags({ byline: {}, badge_hidden: {} })
  assertStringIncludes(lineOnly, 'data-yak-byline=')
  assert(!lineOnly.includes('data-yak-badge="https://yaks.app/?app=a"'))
})

// A deployed page names its module under its release (@yaks/platform/asset-url), and the
// module imports the client the way the guide writes it. The browser resolves
// that import against the module's own address, so it has to arrive at the
// client, and at the client's own address, which is where the client reads its
// door from (@yaks/platform/client.js `import.meta.url`).
test("a release's module imports the client by the page's own path", async () => {
  await using scenario = platform()
  let { env } = scenario
  let { app } = await seeded(env, 'public', scenario.dir)
  let release = crypto.randomUUID()
  let source = `ada/.releases/${app.eid}/${release}`
  await releaseFiles(env, source, {
    'app.js': "import { query } from './api/client.js'",
  })
  await stamp(env, {
    entities: [{ entity: { eid: app.eid }, app: { source } }],
  })
  let module = visit(`/cookbook/api/assets/${release}/app.js`).url
  assertEquals((await apps.fetch(new Request(module), env)).status, 200)
  let url = new URL('./api/client.js', module)
  let res = await apps.fetch(new Request(url), env)
  // The hop out of the release is the browser's to keep.
  assertMatch(res.headers.get('cache-control') ?? '', /max-age=[1-9]/)
  for (let hops = 0; res.headers.has('location') && hops < 3; hops++) {
    url = new URL(res.headers.get('location')!, url)
    res = await apps.fetch(new Request(url), env)
  }
  assertEquals(res.status, 200)
  assertEquals(await res.text(), CLIENT_SCRIPT)
  assertEquals(new URL('.', url).pathname, '/cookbook/api/')
})

test('a new release serves its files beside the old cached release', async () => {
  await using scenario = platform()
  let { env } = scenario
  let { app } = await seeded(env, 'public', scenario.dir)
  let old = `ada/.releases/${app.eid}/old`
  let next = `ada/.releases/${app.eid}/next`
  await releaseFiles(env, old, {
    'app.css': 'old',
    'main.ts': 'let n: number = 1',
    'esbuild/main.ts': 'compiled old',
  })
  await releaseFiles(env, next, {
    'app.css': 'new',
    'added.css': 'added',
    'main.ts': 'let n: number = 2',
    'esbuild/main.ts': 'compiled next release',
  })
  let cache = new Map<string, Response>()
  let misses = 0
  env.FILES = {
    fetch: async (req) => {
      let hit = cache.get(req.url)
      if (hit) return hit.clone()
      let response = await fileDoor.fetch(req, env)
      cache.set(req.url, response.clone())
      misses++
      return response
    },
  }
  let serving = (source: string) =>
    stamp(env, { entities: [{ entity: { eid: app.eid }, app: { source } }] })
  let read = (path: string) => apps.fetch(visit(`/cookbook/${path}`), env)
  let script = async (body: string) => {
    let get = await read('main.ts')
    let head = await apps.fetch(
      visit('/cookbook/main.ts', { method: 'HEAD' }),
      env,
    )
    assertEquals(await get.text(), body)
    assertEquals(head.status, get.status)
    assertEquals(
      head.headers.get('content-type'),
      get.headers.get('content-type'),
    )
    assertEquals(
      head.headers.get('content-type'),
      'text/javascript; charset=utf-8',
    )
    assertEquals(
      head.headers.get('content-length'),
      get.headers.get('content-length'),
    )
    assertEquals(head.headers.get('etag'), get.headers.get('etag'))
    assertEquals(await head.text(), '')
  }

  await serving(old)
  await script('compiled old')
  assertEquals(await (await read('app.css')).text(), 'old')
  assertEquals(await (await read('app.css')).text(), 'old')
  assertEquals((await read('added.css')).status, 404)
  assertEquals((await read('added.css')).status, 404)
  await serving(next)
  await script('compiled next release')
  assertEquals(await (await read('app.css')).text(), 'new')
  assertEquals(await (await read('app.css')).text(), 'new')
  assertEquals(await (await read('added.css')).text(), 'added')
  assertEquals(await (await read('added.css')).text(), 'added')
  await serving(old)
  await script('compiled old')
  assertEquals(misses, 6)
})

let positionVocab = appVocab({
  $defs: {
    position: {
      component: true,
      sync: 'peers',
      durable: 'connection',
      properties: { x: { type: 'number' }, z: { type: 'number' } },
    },
  },
})

test('an app worker query can read a connected peer position', async () => {
  await using scenario = platform()
  let { env } = scenario
  let at = stores(env, positionVocab)
  let { space, app } = await seeded(env, 'public', scenario.dir)
  let store = at(storeName(space, app))
  let actor = await store.authenticate(
    new Request('http://store/ws', {
      headers: { 'x-yak-person': ADA, 'x-yak-role': 'owner' },
    }),
  )
  await store.subs.relay(() => {}, [
    { entity: { eid: CAKE }, position: { x: 4, z: 7 } },
  ], { actor })
  let q = encodeURIComponent(`.entity.eid=${CAKE}&.position`)
  let res = await apps.fetch(
    visit(`/cookbook/api/query?live=1&q=${q}`),
    env,
  )
  assertEquals(res.status, 200)
  assertEquals((await res.json())[0].position, { x: 4, z: 7 })
})

test('an app worker can send a stored query as one encoded filter', async () => {
  await using scenario = platform()
  let { env } = scenario
  stores(env)
  await seeded(env, 'public', scenario.dir)
  let title = 'Smith & Wren'
  await client(env, await as(ADA)).apply([{
    entity: { eid: CAKE },
    doc: { title },
  }])
  let line = `.doc.title=${JSON.stringify(title)}&.doc`
  let res = await apps.fetch(
    visit(`/cookbook/api/query?q=${encodeURIComponent(line)}`),
    env,
  )
  assertEquals(res.status, 200)
  let rows = await res.json()
  assertEquals(rows.length, 1)
  assertEquals(rows[0].doc.title, title)
  // A projection can carry only the identity: it is still a matching row.
  for (let separator of ['&', ' ']) {
    let line = `.doc.title~=Wren${separator}.fields=entity.eid`
    let res = await apps.fetch(
      visit(`/cookbook/api/query?q=${encodeURIComponent(line)}`),
      env,
    )
    assertEquals(res.status, 200)
    assertEquals(await res.json(), [{ kind: 'entity', entity: { eid: CAKE } }])
  }
})

test('an app serves audio and video with byte ranges', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  await seeded(env, 'public', scenario.dir)
  let bytes = new Uint8Array([0, 1, 2, 3, 4, 5])
  for (
    let [name, mime] of [
      ['movie.MP4', 'video/mp4'],
      ['clip.webm', 'video/webm'],
      ['song.mp3', 'audio/mpeg'],
      ['song.m4a', 'audio/mp4'],
      ['stream.m3u8', 'application/vnd.apple.mpegurl'],
    ]
  ) {
    files.held.set(`ada/cookbook/${name}`, bytes)
    let url = `/cookbook/${name}`
    let whole = await apps.fetch(visit(url), env)
    assertEquals(whole.status, 200)
    assertEquals(whole.headers.get('content-type'), mime)
    assertEquals(whole.headers.get('content-length'), '6')
    assertEquals(whole.headers.get('accept-ranges'), 'bytes')
    assertEquals(new Uint8Array(await whole.arrayBuffer()), bytes)
    let before = files.gets.length
    let part = await apps.fetch(
      visit(url, {
        headers: { range: 'bytes=2-4' },
      }),
      env,
    )
    assertEquals(part.status, 206)
    assertEquals(part.headers.get('content-range'), 'bytes 2-4/6')
    assertEquals(part.headers.get('content-length'), '3')
    assertEquals(new Uint8Array(await part.arrayBuffer()), bytes.slice(2, 5))
    assertEquals(
      files.gets.slice(before).find((get) => get.key.endsWith(name))?.range,
      { offset: 2, length: 3 },
    )
  }
  let url = '/cookbook/movie.MP4'
  let first = await apps.fetch(visit(url), env)
  let etag = first.headers.get('etag')!
  assert(!etag.startsWith('W/'))
  await first.body?.cancel()
  let seek = await apps.fetch(
    visit(url, {
      headers: { range: 'bytes=-2', 'if-range': etag },
    }),
    env,
  )
  assertEquals(seek.status, 206)
  assertEquals(new Uint8Array(await seek.arrayBuffer()), bytes.slice(-2))
  let stale = await apps.fetch(
    visit(url, {
      headers: { range: 'bytes=2-', 'if-range': '"old"' },
    }),
    env,
  )
  assertEquals(stale.status, 200)
  assertEquals(new Uint8Array(await stale.arrayBuffer()), bytes)
  let beyond = await apps.fetch(
    visit(url, {
      headers: { range: 'bytes=6-' },
    }),
    env,
  )
  assertEquals(beyond.status, 416)
  assertEquals(beyond.headers.get('content-range'), 'bytes */6')
  let head = await apps.fetch(visit(url, { method: 'HEAD' }), env)
  assertEquals(head.status, 200)
  assertEquals(head.headers.get('content-length'), '6')
  await head.body?.cancel()
})

test('app favicons resize the largest release artwork and leave the raster as truecolor', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  await seeded(env, 'public', scenario.dir)
  let png = (size: number, palette?: number[][]) =>
    new Uint8Array(encode({
      width: size,
      height: size,
      channels: palette ? 1 : 3,
      data: new Uint8Array(size ** 2 * (palette ? 1 : 3)),
      palette,
    }))
  let source = png(96)
  let indexed = png(32, [[78, 34, 120]])
  let truecolor = png(32)
  files.held.set('ada/cookbook/icon.png', png(16))
  files.held.set('ada/cookbook/art/large.png', source)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode(
      '<!doctype html><head><link rel="icon" href="art/large.png"></head>',
    ),
  )
  env.IMAGES = {
    input: (stream) => ({
      transform({ width, height }) {
        assertEquals([width, height], [32, 32])
        return this
      },
      output: async ({ quality }) => {
        assertEquals(quality, undefined)
        assertEquals(await new Response(stream).bytes(), source)
        return { response: () => new Response(indexed) }
      },
    }),
  }
  env.RASTER = {
    fetch: async (req) => {
      assertStringIncludes(await req.text(), indexed.toBase64())
      return new Response(truecolor)
    },
  }
  let page = await apps.fetch(visit('/cookbook/'), env)
  let html = await page.text()
  let favicon = /rel="icon"[^>]+href="([^"]+)"/.exec(html)![1]
  let response = await apps.fetch(visit(favicon), env)
  assertEquals(response.status, 200)
  assertEquals(await response.bytes(), truecolor)
})

test('a private app exposes every install icon without opening the page', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  await seeded(env, 'private', scenario.dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode(
      '<!doctype html><head><meta name="theme-color" content="#1b3a2f">' +
        '<link rel="apple-touch-icon-precomposed" href="missing.svg">' +
        '<link rel="manifest" href="private.webmanifest">' +
        '</head><body>hi',
    ),
  )
  let stranger = (path: string) => apps.fetch(visit(path), env)
  assertEquals((await stranger('/cookbook/')).status, 303)
  let page = await apps.fetch(
    visit('/cookbook/', { headers: { cookie: await as(ADA) } }),
    env,
  )
  let html = await page.text()
  let touch =
    /rel="apple-touch-icon" sizes="180x180" href="([^"]+)"/.exec(html)![1]
  let favicon = /rel="icon"[^>]+href="([^"]+)"/.exec(html)![1]
  let manifestAt = /rel="manifest" href="([^"]+)"/.exec(html)![1]
  assert(!html.includes('apple-touch-icon-precomposed'))
  assert(!html.includes('href="private.webmanifest"'))
  let manifest = await stranger(manifestAt)
  assertEquals(
    manifest.headers.get('content-type'),
    'application/manifest+json',
  )
  assertEquals(manifest.headers.get('set-cookie'), null)
  let { icons } = await manifest.json()
  assertEquals(
    icons.map((i: { sizes: string; purpose: string }) => [i.sizes, i.purpose]),
    [
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ],
  )
  for (
    let [path, size] of [[favicon, 32], [touch, 180], [icons[0].src, 192], [
      icons[1].src,
      512,
    ], [icons[2].src, 512]] as [string, number][]
  ) {
    let image = await stranger(path)
    assertEquals([image.status, image.headers.get('content-type')], [
      200,
      'image/png',
    ])
    assertEquals(sizeOf(await image.bytes()), { w: size, h: size })
  }
  // The page named its own theme-color, so the kernel defers rather than
  // injecting a second one — but it still gives the app the two Apple words,
  // which the page named neither of.
  assertEquals(html.match(/<meta name="theme-color"/g)?.length, 1)
  assert(
    html.includes(
      '<meta name="apple-mobile-web-app-capable" content="yes">',
    ),
    html,
  )
  assert(
    html.includes(
      '<meta name="apple-mobile-web-app-status-bar-style" content="default">',
    ),
    html,
  )
})

test('legacy app icon and manifest URLs still serve the app files', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  await seeded(env, 'public', scenario.dir)
  // The app wrote no icon, so the address the head names is the platform's
  // own tile rather than a 404 — an installed app is never blank.
  let icon = await apps.fetch(visit('/cookbook/icon.png'), env)
  assertEquals(icon.status, 200)
  assertEquals(icon.headers.get('content-type'), 'image/png')
  let tile = await Deno.readFile(
    new URL('./public/connector-512.png', import.meta.url),
  )
  assertEquals(new Uint8Array(await icon.arrayBuffer()), tile)

  // Lists can draw their app's initial while artwork is pending.
  let mark = await apps.fetch(visit('/cookbook/icon.png?display'), env)
  assertEquals(mark.headers.get('content-type'), 'image/svg+xml')
  assertStringIncludes(await mark.text(), '>C</text>')
  let installed = await apps.fetch(visit('/cookbook/icon.png'), env)
  assertEquals(new Uint8Array(await installed.arrayBuffer()), tile)

  // The browser passes the page's painted background and theme colour to
  // the generated manifest when it loads the page.
  let got = await apps.fetch(visit('/cookbook/manifest.webmanifest'), env)
  assertEquals((await got.json()).background_color, undefined)
  let painted =
    '/cookbook/manifest.webmanifest?background_color=fff8ec&theme_color=1b3a2f'
  got = await apps.fetch(visit(painted), env)
  assertEquals(got.status, 200)
  assertEquals(got.headers.get('content-type'), 'application/manifest+json')
  assertEquals(await got.json(), {
    name: 'Cookbook',
    short_name: 'Cookbook',
    start_url: '/cookbook/',
    scope: '/cookbook/',
    display: 'standalone',
    background_color: '#fff8ec',
    theme_color: '#1b3a2f',
    icons: [
      { src: '/cookbook/icon.png?v=.', type: 'image/png', sizes: '512x512' },
      { src: '/cookbook/icon.png?v=.', type: 'image/png', sizes: '192x192' },
    ],
  })

  // An app that wrote its own is served its own, at both addresses: the
  // fallback is only ever what a miss answers.
  files.held.set('ada/cookbook/icon.png', new TextEncoder().encode('mine'))
  files.held.set(
    'ada/cookbook/manifest.webmanifest',
    new TextEncoder().encode('{"name":"Ours","background_color":"#112233"}'),
  )
  let own = await apps.fetch(visit('/cookbook/icon.png'), env)
  assertEquals(await own.text(), 'mine')
  let ownMark = await apps.fetch(visit('/cookbook/icon.png?display'), env)
  assertEquals(await ownMark.text(), 'mine')
  let theirs = await apps.fetch(visit(painted), env)
  assertEquals(await theirs.json(), {
    name: 'Ours',
    background_color: '#112233',
    theme_color: '#1b3a2f',
  })
})

test('the generated icon serves at both icon addresses', async () => {
  let blobs = memoryBucket()
  blobs.held.set('space/.declarations/a1/icon.png', new Uint8Array([4, 5, 6]))
  let env = { BLOBS: blobs.bucket } as unknown as Env
  let space = {
    store: 'space',
    logo: { sha: 'sha', type: 'image/webp' },
  } as Space
  let app = {
    eid: 'a1',
    slug: 'notes',
    title: 'notes',
    access: 'public',
    generatedIcon: '2026-11-24T01:00:00.000Z',
  }
  let icon = (query: string) =>
    apps.unwritten(
      new Request(`https://ada.yaks.app/notes/icon.png${query}`),
      env,
      space,
      app as App,
      '/icon.png',
      '/notes/',
    ).then((r) => r!)
  for (let variant of ['?display', '']) {
    let result = await icon(variant)
    assertEquals(result.headers.get('content-type'), 'image/png')
    assertEquals(
      new Uint8Array(await result.arrayBuffer()),
      new Uint8Array([4, 5, 6]),
    )
  }
})

test('a generated display icon has a new cacheable URL', async () => {
  await using scenario = platform()
  let { env } = scenario
  let { app, dir, space } = await seeded(env, 'private', scenario.dir)
  let show = async (files: Record<string, string>) => {
    let source = `ada/.releases/${app.eid}/${crypto.randomUUID()}`
    await releaseFiles(env, source, files)
    await dir.stamp({
      entities: [{ entity: { eid: app.eid }, app: { source } }],
    })
    return { ...app, source }
  }
  let cookie = await as(ADA)
  let open = (path: string) =>
    apps.fetch(visit(path, { headers: { cookie } }), env)
  let first = appMark('/cookbook', await show({ 'icon.png': 'art' }))
  let own = await open(first)
  assertEquals(await own.text(), 'art')
  assertEquals(
    own.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )

  let pending = await show({ 'index.html': '<h1>Cookbook</h1>' })
  let second = appMark('/cookbook', pending)
  let fallback = await open(second)
  assert(fallback.headers.get('cache-control')?.endsWith(', immutable'))
  assertEquals(fallback.headers.get('content-type'), 'image/svg+xml')
  assertStringIncludes(await fallback.text(), '>C</text>')
  let generatedIcon = new Date().toISOString()
  await r2RawObjects(env.BLOBS).put(
    generatedIconKey(space, app),
    new TextEncoder().encode('generated art'),
  )
  await dir.stamp({
    entities: [{
      entity: { eid: app.eid },
      app_icon: { drawn: generatedIcon },
    }],
  })
  let third = appMark('/cookbook', { ...pending, generatedIcon })
  assert(third != second)
  let generated = await open(third)
  assertEquals(await generated.text(), 'generated art')
  assert(generated.headers.get('cache-control')?.endsWith(', immutable'))
  let stale = await open(first)
  assertEquals(stale.headers.get('cache-control'), 'private, no-cache')
  await stale.body?.cancel()
  // A page loading the mark or the icon by an address naming no version, or
  // an old one, is moved to the address the browser keeps (T-3334).
  let icon = iconAt('/cookbook/', { ...pending, generatedIcon }, space)
  for (
    let [asked, kept] of [
      ['/cookbook/icon.png?display', third],
      [first, third],
      ['/cookbook/icon.png', icon],
      ['/cookbook/icon.png?v=old', icon],
    ]
  ) {
    let image = { cookie, 'sec-fetch-dest': 'image' }
    let moved = await apps.fetch(visit(asked, { headers: image }), env)
    await moved.body?.cancel()
    assertEquals([moved.status, moved.headers.get('location')], [307, kept])
  }
  let image = { cookie, 'sec-fetch-dest': 'image' }
  let held = await apps.fetch(visit(third, { headers: image }), env)
  assertEquals(await held.text(), 'generated art')
})

test('an app that wrote an icon.svg and no icon.png is served the svg drawn', async () => {
  let drawing = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  let asked: string[] = []
  let up = true
  let b = memoryBucket()
  let env = {
    BLOBS: b.bucket,
    RASTER: {
      fetch: async (req: Request) => {
        asked.push(await req.text())
        return up
          ? new Response(drawing)
          : new Response('down', { status: 500 })
      },
    },
  } as unknown as Env
  let svg = '<svg viewBox="0 0 1 1"/>'
  b.held.set('ada/cookbook/icon.svg', new TextEncoder().encode(svg))
  let icon = () =>
    fileDoor.fileBytes(env, 'eid', 'ada/cookbook', '/icon.png', '')
  let got = await icon()
  assertEquals(got.headers.get('content-type'), 'image/png')
  assertEquals(new Uint8Array(await got.arrayBuffer()), drawing)
  assertEquals(asked, [svg])
  // A drawing that fails is not kept, and the gateway serves the platform's
  // tile (apps.ts `unwritten`) until a later request draws it.
  up = false
  let down = await icon()
  assertEquals(down.status, 503)
  assertEquals(down.headers.get('cache-control'), 'no-store')
})

test("an app's own colours, set through app_set, win over the platform's", async () => {
  await using scenario = platform()
  let { env, files } = scenario
  let { dir } = await seeded(env, 'public', scenario.dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode('<!doctype html><head></head><body>hi'),
  )
  let ctx = { env, dir, person: ADA } as unknown as Ctx
  await call(ctx, 'app_set', {
    space: 'ada',
    app: 'cookbook',
    theme_color: '#1b3a2f',
    background_color: '#fff8ec',
  })

  let html = await (await apps.fetch(visit('/cookbook/'), env)).text()
  assert(
    html.includes('<meta name="theme-color" content="#1b3a2f">'),
    html,
  )

  let got = await (await apps.fetch(
    visit(
      '/cookbook/manifest.webmanifest?background_color=112233&theme_color=445566',
    ),
    env,
  ))
    .json()
  assertEquals(
    (got as Record<string, unknown>).theme_color,
    '#1b3a2f',
  )
  assertEquals(
    (got as Record<string, unknown>).background_color,
    '#fff8ec',
  )
})

test("an app's _redirects send a page's address on, at the app's mount", async () => {
  await using scenario = platform()
  let { env, files } = scenario
  await seeded(env, 'public', scenario.dir)
  let put = (path: string, text: string) =>
    files.held.set(`ada/cookbook/${path}`, new TextEncoder().encode(text))
  put('index.html', '<!doctype html><head></head><body>hi</body>')
  put('_redirects', '/old /new 301\n/away https://example.org/x\n')
  let at = async (path: string) => {
    let r = await apps.fetch(visit(path), env)
    await r.body?.cancel()
    return [r.status, r.headers.get('location')]
  }
  assertEquals(await at('/cookbook/old?q=1'), [301, '/cookbook/new?q=1'])
  assertEquals(await at('/cookbook/away'), [302, 'https://example.org/x'])
  assertEquals((await at('/cookbook/'))[0], 200)
  assertEquals((await at('/cookbook/_redirects'))[0], 404)
})

test('a refresh after the page changes is sent the page, and one before is not', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  let { dir } = await seeded(env, 'public', scenario.dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode('<!doctype html><head></head><body>hi'),
  )
  let refresh = (etag = '') =>
    apps.fetch(
      visit('/cookbook/', { headers: { 'if-none-match': etag } }),
      env,
    )
  let first = await refresh()
  let etag = first.headers.get('etag') ?? ''
  await first.body?.cancel()
  assertEquals((await refresh(etag)).status, 304)
  // Only the colour moves: the bytes and the release stay put.
  await call({ env, dir, person: ADA } as unknown as Ctx, 'app_set', {
    space: 'ada',
    app: 'cookbook',
    theme_color: '#1b3a2f',
  })
  let after = await refresh(etag)
  assertEquals(after.status, 200)
  assertStringIncludes(
    await after.text(),
    '<meta name="theme-color" content="#1b3a2f">',
  )
})

test('a page view is one data point, and it names no visitor', async () => {
  let seen = dataset()
  await using scenario = platform({ VIEWS: seen })
  let { env, files } = scenario
  stores(env)
  let { app } = await seeded(env, 'public', scenario.dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode('<!doctype html><body>hi</body>'),
  )
  files.held.set('ada/cookbook/style.css', new TextEncoder().encode('b{}'))
  let visitor = {
    'user-agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0.0.0',
    referer: 'https://news.example.com/a/story?q=my+search',
    // What a proxy in front of us would have added, and what an app's own
    // worker sees: neither may reach the dataset.
    'cf-connecting-ip': '203.0.113.7',
    cookie: await as(ADA),
  }
  let page = await apps.fetch(visit('/cookbook/', { headers: visitor }), env)
  assertEquals(page.status, 200)
  await page.text()
  assertEquals(seen.points.length, 1)
  assertEquals(seen.points[0], {
    indexes: [app.eid],
    blobs: [
      'ada',
      'cookbook',
      '/cookbook/',
      // The harness is not workerd, so a request carries no `cf` — the column
      // is there and empty, which is what an unknown country looks like.
      '',
      'news.example.com',
      'browser',
    ],
    doubles: [200],
  })
  // Nothing about the person who asked is anywhere in the point.
  let written = JSON.stringify(seen.points[0])
  for (let secret of ['203.0.113.7', ADA, 'Mozilla', 'yak_session', 'Chrome']) {
    assert(!written.includes(secret), `${secret} is in the data point`)
  }
  // A stylesheet is not a page, a wrong address is not a view, and the
  // platform's own space index is not an app's page.
  await (await apps.fetch(visit('/cookbook/style.css'), env)).text()
  await (await apps.fetch(visit('/cookbook/gone.html'), env)).text()
  await (await apps.fetch(visit('/'), env)).text()
  await (await apps.fetch(visit('/cookbook/api/query'), env)).text()
  assertEquals(seen.points.length, 1)
})

// What the fake SQL API answers each of the four queries with, for one app:
// each row names the app it was grouped by, as `index1 AS app` asks.
let ROWS: Record<string, Record<string, unknown>[]> = {
  day: [{
    day: `${new Date().toISOString().slice(0, 10)} 00:00:00`,
    kind: 'person',
    views: 5,
  }],
  path: [{ path: '/cookbook/dinner', views: '4' }],
  site: [{ site: 'news.example.com', views: 3 }],
  country: [{ country: 'US', views: 5 }],
}

let rowsFor = (app: string) => (sql: string) =>
  (ROWS[Object.keys(ROWS).find((k) => sql.includes(` AS ${k},`)) ?? ''] ?? [])
    .map((row) => ({ app, ...row }))

test("/api/stats answers the app's own people, and nobody else", async () => {
  await using scenario = platform({
    CF_ACCOUNT: 'acc0unt',
    CF_ANALYTICS_TOKEN: 'a token',
  })
  let { env } = scenario
  let { app } = await seeded(env, 'public', scenario.dir)
  let api = analytics(rowsFor(app.eid))
  try {
    let mine = await apps.fetch(
      visit('/cookbook/api/stats', { headers: { cookie: await as(ADA) } }),
      env,
    )
    assertEquals(mine.status, 200)
    let said = await mine.json()
    assertEquals(said.on, true)
    assertEquals(said.total, 5)
    assertEquals(said.daily.length, 30)
    assertEquals(said.pages, [{ name: '/cookbook/dinner', views: 4 }])
    assertEquals(said.from, [{ name: 'news.example.com', views: 3 }])
    // Five queries, all of them scoped to this app and all of them sampled.
    assertEquals(api.asked.length, 5)
    for (let q of api.asked) assertStringIncludes(q, 'sum(_sample_interval)')

    // A public app's pages are the world's; its visitor counts are not.
    let theirs = await apps.fetch(visit('/cookbook/api/stats'), env)
    assertEquals(theirs.status, 401)
    await theirs.body?.cancel()
  } finally {
    api.done()
  }
})

test('/api/stats with no analytics token is a sentence, not a failure', async () => {
  await using scenario = platform()
  let { env } = scenario
  await seeded(env, 'public', scenario.dir)
  let door = await apps.fetch(
    visit('/cookbook/api/stats', { headers: { cookie: await as(ADA) } }),
    env,
  )
  assertEquals(door.status, 200)
  let said = await door.json()
  assertEquals(said.on, false)
  assertStringIncludes(said.say, 'not switched on')
})

// This case owns its seeded store and callers. Build them during module load;
// each reload (including the budget runner's second pass) gets a fresh scenario.
let wireFixture = async () => {
  let scenario = platform()
  try {
    let { env } = scenario
    let { dir, space, app } = await seeded(env, 'public', scenario.dir)
    let words = appDoc({
      $vocabulary: { 'https://yak.sh/vocab/member': true },
      $defs: {
        local_setting: {
          component: true,
          personal: 'entity',
          properties: { text: { type: 'string', search: true } },
        },
      },
    })
    stores(env, appVocab(words), {
      ...sqliteApp(),
      declaration: words,
      app: { eid: app.eid, mode: 'public', manifest: words },
    })
    let store = appStore(env.STORE, space, app)
    let declaration = await store('/vocab', {
      method: 'POST',
      body: JSON.stringify(words),
    }, KERNEL)
    assertEquals(declaration.status, 200, await declaration.text())
    await store('/apply', {
      method: 'POST',
      body: JSON.stringify([{
        entity: { eid: ADA },
        doc: { title: `lemons ${'public '.repeat(200)}` },
        local_setting: { text: 'lemons unsharedsetting' },
      }]),
    }, ADA_OWNS)
    let eli = 'e0000000-0000-4000-8000-000000000001'
    await dir.apply(
      { entities: [{ entity: { eid: eli }, person: {} }] },
      ADA_OWNS,
    )
    let cookie = await as(ADA)
    let page = client(env, cookie)
    let visitors = [client(env), client(env, await as(eli))]
    let grant = await granting(
      env.SESSION_SECRET!,
      storeName(space, app),
      { person: ADA, role: 'owner' },
      app.policy,
    )
    await scenario.settled()
    return { scenario, env, cookie, page, visitors, grant }
  } catch (error) {
    await scenario[Symbol.asyncDispose]()
    throw error
  }
}
let wireScene = await wireFixture()

test('the page wire: apply, query and search round-trip', async () => {
  await using _scenario = wireScene.scenario
  let { env, cookie, page, visitors, grant } = wireScene

  // The page's own envelope in, the page's own answer out — the shape the
  // guide documents and every deployed app reads.
  let wrote = await page.apply([{
    entity: { eid: '$cake' },
    doc: { title: 'Lemon drizzle', body: 'three lemons and a lemon' },
  }])
  assertEquals(wrote.ok, true)
  let eid = wrote.aliases.$cake
  assert(eid, 'the alias said what it minted')
  let [cake] = wrote.bundles.filter((b) =>
    (b.entity as { eid: string }).eid == eid
  )
  assertEquals(cake.$alias, '$cake')
  assertEquals((cake.doc as { title: string }).title, 'Lemon drizzle')

  // The filter grammar is the page's: the query string itself, and a row
  // carries the components the filter names, under the word it is called by.
  // Kept releases send suffix presence and optional selection (T-122930).
  let [row] = await page.query('.doc!&.created?')
  assertEquals(row.kind, 'doc')
  assertEquals((row.entity as { eid: string }).eid, eid)
  assertEquals((row.doc as { title: string }).title, 'Lemon drizzle')
  assertEquals(
    (row.created as { at: string }).at,
    (cake.created as { at: string }).at,
  )
  let old = await apps.fetch(
    visit(`/cookbook/api/query?q=${encodeURIComponent('.doc!&.created?')}`),
    env,
  )
  assertEquals(old.status, 200, await old.clone().text())
  assertEquals(await old.json(), [row])

  // A kept Vale worker sends a queried hero's whole identity at its STORE
  // binding (T-95272). JSON page writes and worker-grant writes keep that
  // form, while the archetype remains the store's own derived value.
  let identity = row.entity as { eid: string; archetype: string }
  assert(identity.archetype)
  let copied = (body: string) => ({
    entity: { ...identity, archetype: 'a-client-cannot-pick-this' },
    doc: { body },
  })
  let pageWrite = await apps.fetch(
    visit('/cookbook/api/apply', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify([copied('three lemons and a lemon glaze')]),
    }),
    env,
  )
  assertEquals(pageWrite.status, 200, await pageWrite.clone().text())
  assert(Array.isArray(await pageWrite.json()))
  let workerWrite = await apps.fetch(
    visit('/cookbook/api/apply', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-grant': grant,
      },
      body: JSON.stringify({
        entities: [copied('three lemons and a lemon icing')],
      }),
    }),
    env,
  )
  assertEquals(workerWrite.status, 200, await workerWrite.clone().text())
  assertEquals((await workerWrite.json()).ok, true)
  let [kept] = await page.query(`.entity.eid=${eid}`)
  assert(
    (kept.entity as { archetype: string }).archetype !=
      'a-client-cannot-pick-this',
  )
  assertEquals(
    (kept.doc as { body: string }).body,
    'three lemons and a lemon icing',
  )

  // An address, in the page's own grammar.
  assertEquals((await page.query(`.entity.eid=${eid}`)).length, 1)

  // Full text over the docs, and the platform's own rows stay out of the
  // answer: the store minted a `person` row for the writer.
  let hits = await page.search('drizzle')
  assertEquals(hits.length, 1)
  assertEquals((hits[0].entity as { eid: string }).eid, eid)
  // And over the body, which is the half a blob address could have eaten:
  // `doc.body` is swapped for its SHA-256 before the row is written
  // (@yaks/blob `store: "blob"`), so the index is told how to read one back
  // (T-33978) — a word only the body says still finds the doc, and the
  // snippet it comes back with is the prose, not the hash.
  let deep = await page.search('lemons')
  assertEquals(deep.length, 1)
  assertEquals((deep[0].entity as { eid: string }).eid, eid)
  assert(
    String((deep[0].rank as { snip: string }).snip).includes('lemons'),
    JSON.stringify(deep[0].rank),
  )
  // The store minted a `person` row for the writer, and it is the platform's
  // bookkeeping rather than anything anyone saved: it stays out of a question
  // that did not name it (C-32607 item 4 — `.created` dragged every one in),
  // and comes back when one does.
  assertEquals((await page.query('.created')).length, 1)
  assertEquals((await page.query('.person')).length, 1)
  assertEquals((await page.query('.local_setting&*')).length, 1)
  assertEquals((await page.query('.local_setting.text&*')).length, 1)
  assertEquals(await page.query<{ count: number }>('.local_setting&.count'), {
    count: 1,
  })
  assertEquals(
    (await page.query('.local_setting&.fields=local_setting.text')).length,
    1,
  )

  for (let visitor of visitors) {
    assertEquals(await visitor.query('.local_setting&*'), [])
    assertEquals(await visitor.query('.local_setting.text&*'), [])
    assertEquals(
      await visitor.query<{ count: number }>('.local_setting&.count'),
      {
        count: 0,
      },
    )
    assertEquals(
      await visitor.query('.local_setting&.fields=local_setting.text'),
      [],
    )
    let [publicPerson] = await visitor.search(
      'lemons',
      `.person&.entity.eid=${ADA}`,
    )
    assertEquals((publicPerson.entity as { eid: string }).eid, ADA)
    assertEquals(publicPerson.local_setting, undefined)
    assert(!JSON.stringify(publicPerson.rank).includes('unsharedsetting'))
  }
})

test('a store tells the directory its size within the storage allowance step', async () => {
  await using scenario = platform({}, true)
  let { env, states } = scenario
  let { dir, space, app } = await seeded(env, 'public', scenario.dir)
  assertEquals(app.meter, null)
  let page = client(env, await as(ADA))
  await page.apply([{
    entity: { eid: CAKE },
    doc: { title: 'Lemon cake', body: 'lemons '.repeat(4_000) },
  }])
  // Nobody asked the store: it said so itself, after the write committed
  // (graph.ts `#tell`). Sub-MiB movement is below the allowance step.
  let held = () => states.get(storeName(space, app))!.storage.sql.databaseSize
  let told = await until(async () =>
    (await dir.app(space, 'cookbook'))!.meter?.bytes
  )
  assert(Math.abs(Number(told) - held()) < 1024 ** 2)
  assert(held() > 0)
})

test('a bulk load is NDJSON in and NDJSON out, refusal and all', async () => {
  await using scenario = platform()
  let { env } = scenario
  stores(env)
  await seeded(env, 'public', scenario.dir)
  let cookie = await as(ADA)
  let page = client(env, cookie)
  // The door counts the bytes and hands the load to the store as it came: one
  // bundle per line, applied in chunks (@yaks/api `pour`), and its answer
  // handed back the same way rather than folded into the page's envelope.
  let poured = (body: string) =>
    apps.fetch(
      visit('/cookbook/api/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/x-ndjson', cookie },
        body,
      }),
      env,
    )
  let lines = async (r: Response) =>
    (await r.text()).split('\n').filter((l) => l.trim()).map((l) =>
      JSON.parse(l)
    )

  let made = Array.from(
    { length: 3 },
    (_, i) =>
      JSON.stringify({
        entity: { eid: `$r${i}` },
        doc: { title: `Recipe ${i}` },
      }),
  )
  let wrote = await poured(made.join('\n'))
  assertEquals(wrote.status, 200)
  assertEquals(wrote.headers.get('content-type'), 'application/x-ndjson')
  let saved = await lines(wrote)
  assertEquals(saved.length, 3)
  assertEquals(saved[0].doc.title, 'Recipe 0')
  assertEquals((await page.query('.doc')).length, 3)

  // A bad line is the last line of the answer, and it says which line it was.
  let no = await lines(
    await poured([
      JSON.stringify({ entity: { eid: '$ok' }, doc: { title: 'Fine' } }),
      JSON.stringify({
        entity: { eid: '$no' },
        doc: { name: 'not a property' },
      }),
    ].join('\n')),
  )
  assertEquals(no.length, 1)
  assertEquals(no[0].error, 'Refused')
  assertEquals(no[0].line, 2)
  assertEquals(no[0].committed, 0)
  // Its chunk rolled back whole: the good line beside it landed nothing.
  assertEquals((await page.query('.doc')).length, 3)
})

test('a subscription is that query still answering', async () => {
  await using scenario = platform()
  let { env } = scenario
  using storage = durable()
  let pages: Wire[] = []
  let at = stores(env, undefined, {
    sockets: {
      storage,
      acceptWebSocket: (ws) => void pages.push(ws),
      getWebSockets: () => pages,
    },
  })
  await seeded(env, 'public', scenario.dir)
  let name = 'ada/cookbook.aaa111'
  // The runtime's hibernation interface drives the production socket adapter
  // over the same graph API the page reads and writes.
  let sent: Frame[] = []
  let ws: Wire = {
    readyState: 1,
    send: (data: string) => void sent.push(JSON.parse(data)),
    serializeAttachment: () => {},
    deserializeAttachment: () => null,
  }
  // The page first reaches the app through its query door.
  let page = client(env, await as(ADA))
  let query = '.doc!&.created?&!person'
  let id = '1:.doc'
  let empty = await page.query(query)
  assertEquals(empty, [])
  pages.push(ws)
  await at(name).live!.message(
    ws,
    JSON.stringify({ subscribe: query, id }),
  )
  assertEquals(sent.length, 1)
  let [opened] = sent
  assertEquals(opened.id, id)
  assertEquals(opened.bundles, empty)
  assertEquals(opened.coverage, {})
  assertEquals(opened.transientReset, [])
  assert(typeof opened.revision == 'number')

  await page.apply([{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
  }])
  assertEquals(sent.length, 2)
  let [, updated] = sent
  assertEquals(updated.id, id)
  assertEquals(updated.bundles?.[0].kind, 'doc')
  assertEquals(updated.bundles?.[0].entity.eid, CAKE)
  assertEquals(updated.bundles, await page.query(query))
})

test('an open app takes a write from nobody, and a public one does not', async () => {
  await using open = platform()
  stores(open.env)
  await seeded(open.env, 'open', open.dir)
  let stranger = client(open.env)
  let wrote = await stranger.apply([
    { entity: { eid: CAKE }, doc: { title: 'a vote' } },
  ])
  assertEquals(wrote.ok, true)
  // Unattributed: nobody signed it, so nothing claims they did.
  let [row] = await stranger.query('.doc&?created')
  assertEquals((row.created as { by?: string }).by, undefined)

  // The same write on a `public` app is the member guard's no, said in the
  // sentence a page shows its person.
  await using shut = platform()
  stores(shut.env)
  await seeded(shut.env, 'public', shut.dir)
  let no = await apps.fetch(
    visit('/cookbook/api/apply', {
      method: 'POST',
      body: JSON.stringify({ entities: [{ entity: { eid: CAKE }, doc: {} }] }),
    }),
    shut.env,
  )
  assertEquals(no.status, 401)
  let said = await no.json()
  assertEquals(said.error.code, 'not_a_writer')
  assert(
    said.error.signIn.includes('/cookbook/_yaks/signin'),
    said.error.signIn,
  )
})

test('a break is the platform writing about the app, not in it', async () => {
  await using scenario = platform()
  let { env } = scenario
  stores(env)
  let { space, app } = await seeded(env, 'private', scenario.dir)
  for (
    let client of [{}, {
      headers: { 'user-agent': BROWSER_UA },
      cf: { verifiedBotCategory: 'Search Engine Crawler' },
    }]
  ) {
    let req = visit('/cookbook/api/report', {
      method: 'POST',
      headers: client.headers,
      body: JSON.stringify({
        message: 'TypeError: Failed to fetch at main.tsx:40',
        url: '/cookbook/',
      }),
    })
    let automated = await apps.fetch(Object.assign(req, { cf: client.cf }), env)
    assertEquals(automated.status, 204)
  }
  let who = { person: ADA, role: 'owner' as const }
  assertEquals((await openIn(env, space, app, who, true)).length, 0)
  // The report door takes anyone: a break belongs to whoever was looking.
  let filed = await apps.fetch(
    visit('/cookbook/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA },
      body: JSON.stringify({
        message: 'x is not a function',
        url: '/cookbook/',
      }),
    }),
    env,
  )
  assertEquals(filed.status, 204)
  // It landed under the kernel's own door — no person vouched, no level held,
  // and the member guard stands down for the platform's own row.
  let open = await openIn(env, space, app, who, true)
  assertEquals(open.length, 1)
  assertEquals(open[0].kind, 'exception')
  assertEquals(open[0].exception?.message, 'x is not a function')
  assertEquals(open[0].exception?.version, 1)
  // Served once, and marked so the next reply is quiet about it.
  assertEquals((await serve(env, space, who, app)).length, 1)
  assertEquals((await openIn(env, space, app, who)).length, 0)
})

test("a failed command's answer is not a second report of its break", async () => {
  await using scenario = platform()
  let { env } = scenario
  stores(env)
  let { space, app } = await seeded(env, 'private', scenario.dir)
  let store = appStore(env.STORE, space, app, env)
  // What @yaks/effects invocation.ts writes when a command fails: the call's
  // answer, carrying `exception` beside its `output`. Its worker break went
  // to the tracker; this row is the result, not a report.
  await metaOf(store).apply([{
    entity: { eid: crypto.randomUUID() },
    output: { source: crypto.randomUUID() },
    content: { body: 'Error: Worker exceeded CPU time limit.' },
    exception: { type: 'Error', value: 'Worker exceeded CPU time limit.' },
  }], KERNEL)
  let who = { person: ADA, role: 'owner' as const }
  assertEquals(await openIn(env, space, app, who, true), [])
})

test('a report survives a reset after its Operator accepted the repair', async () => {
  let time = clock(Date.now())
  let failed = Promise.withResolvers<void>()
  let keys: string[] = []
  await using scenario = platform({
    CLOCK: time,
    BUILDER: {
      ...operators,
      get: (id) => ({
        fetch: async (req) => {
          if (new URL(req.url).pathname != '/operator/receive') {
            return operators.get(id).fetch(req)
          }
          let { options, request } = await req.json()
          assertEquals(request.channel, 'error')
          keys.push(options.id)
          if (keys.length == 1) {
            failed.resolve()
            throw Object.assign(
              Error('Durable Object reset because its code was updated.'),
              { retryable: true, remote: true },
            )
          }
          return Response.json({ request: options.id })
        },
      }),
    },
  })
  let { env } = scenario
  stores(env)
  let { space, app } = await seeded(env, 'private', scenario.dir)
  let key = crypto.randomUUID()
  let reports: import('@yaks/graph').Bundle[] = []
  let errors = env.ERRORS!
  env.ERRORS = {
    send: async (rows) => {
      reports.push(...rows)
      await errors.send(rows)
    },
  }
  let post = () =>
    within(env, {}, () =>
      apps.fetch(
        visit('/cookbook/api/report', {
          method: 'POST',
          headers: { 'user-agent': BROWSER_UA, [IDEMPOTENCY]: key },
          body: JSON.stringify({ message: 'a page error', version: 1 }),
        }),
        env,
      ), time)
  let first = post()
  await Promise.race([failed.promise, first])
  await time.advance(100)
  assertEquals((await first).status, 204)
  assertEquals((await post()).status, 204)
  assert(keys[0])
  assertEquals(keys, [keys[0], keys[0]])
  assertEquals(
    reports.some((row) =>
      String((row.exception as { value?: string } | undefined)?.value)
        .includes('Durable Object reset')
    ),
    false,
  )
  let who = { person: ADA, role: 'owner' as const }
  assertEquals((await openIn(env, space, app, who, true)).length, 1)
})

test('draft edits leave served breaks open until deployment', async () => {
  await using scenario = platform()
  let { env } = scenario
  stores(env)
  let { space, app } = await seeded(env, 'public', scenario.dir)
  let who = { person: ADA, role: 'owner' as const }
  // The break the feedback letter was about: a page reporting that the script
  // it wanted never loaded, from before anyone had written that script.
  for (let url of ['/cookbook/app.js', '/cookbook/']) {
    await apps.fetch(
      visit('/cookbook/api/report', {
        method: 'POST',
        headers: { 'user-agent': BROWSER_UA },
        body: JSON.stringify({ message: `failed to load ${url}`, url }),
      }),
      env,
    )
  }
  assertEquals((await openIn(env, space, app, who, true)).length, 2)

  await wrote(env, space, app, who, [
    { path: 'app.js', bytes: new TextEncoder().encode('let go = 1') },
  ])

  // Draft bytes do not yet answer either served break.
  let open = await openIn(env, space, app, who, true)
  assertEquals(open.length, 2)
})

test('seen closes a whole deploy at once (T-34338)', async () => {
  await using scenario = platform()
  let { env } = scenario
  stores(env)
  let { space, app } = await seeded(env, 'public', scenario.dir)
  let who = { person: ADA, role: 'owner' as const }
  for (let n of [1, 2]) {
    await apps.fetch(
      visit('/cookbook/api/report', {
        method: 'POST',
        headers: { 'user-agent': BROWSER_UA },
        body: JSON.stringify({ message: `boom ${n}`, url: '/cookbook/' }),
      }),
      env,
    )
  }
  // One word, no ids: everything up to and including the version they are on.
  assertEquals(await archive(env, space, app, who, { seen: ['v1'] }), 2)
  assertEquals((await openIn(env, space, app, who, true)).length, 0)
})

test('DELETE / empties the app store and bears it again', async () => {
  await using scenario = platform({}, true)
  let { env, object, files } = scenario
  let { space, app } = await seeded(env, 'public', scenario.dir)
  let page = client(env, await as(ADA))
  await page.apply([{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
  }])
  assertEquals((await page.query('.doc')).length, 1)
  files.held.set('ada/cookbook/index.html', new Uint8Array([1]))

  await emptied(env, space, app, { person: ADA, role: 'owner' })

  // The bytes remain recoverable, and the store is a planted, empty graph — not one
  // with no tables at all, which is what an app made later here would wake in.
  assertEquals(files.held.has('ada/cookbook/index.html'), true)
  assertEquals((await page.query('.doc')).length, 0)
  assertEquals(
    (await object(storeName(space, app)).fetch(
      new Request('http://store/graph', {
        headers: { 'x-store': storeName(space, app) },
      }),
    ).then((r) => r.json())).db,
    `do:${storeName(space, app)}`,
  )
  // And the directory is untouched: emptying a store is not burying a row.
  assert(
    await directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
      .space('ada'),
  )
  assert(PLATFORM_STORE)
})

// ---- the routing order (apps.ts `served`, D-34197) --------------------------

// One rung a test, over the same stand-in: which part answers a path is the
// whole of what these hold, so each one asks an address whose answer only the
// rung it names can give.
//
// The home app's worker is a stub. A dispatch namespace is remote-only — there
// is no workerd implementation and `wrangler dev` leaves the binding undefined
// (dispatch.ts) — so what the seam itself does with a grant is dispatch_test.ts
// and what is proved here is that the kernel asks it, and where in the order.
// The `/.well-known/` half of rung 1 is decided before this part (@yaks/platform/routes
// `platform`, index.ts) and is held in route_test.ts and home_test.ts.

// The space, `cookbook` as its home app, `garden` beside it, and a home worker
// where one is given: an app answering `.get` for no other script is an app
// with no worker, which is the message the runtime knows one by. The worker is
// looked up per request, as the namespace does, so a test can swap it on the
// space it stood up instead of paying for another. `first` is a property of
// the `home` component the front page wears, written the way `app_set` writes
// it.
type Handler = (req: Request) => Response | Promise<Response>

let router = async (worker?: Handler, first?: string[]) => {
  let scenario = platform()
  let { env, files } = scenario
  stores(env)
  let { dir, space, app } = await seeded(env, 'public', scenario.dir)
  await dir.apply({
    entities: [
      {
        entity: { eid: '$garden' },
        doc: { title: 'Garden' },
        app: {
          slug: 'garden',
          space: space.eid,
          version: 1,
          access: 'public',
          store: 'ada/garden.bbb222',
        },
        former: { slug: 'garden' },
      },
      {
        entity: { eid: app.eid },
        home: first ? { first: JSON.stringify(first) } : {},
      },
    ],
  }, ADA_OWNS)
  await declared(env, space, (await dir.app(space, 'garden'))!)
  let script = scriptName(storeName(space, app))
  let k = {
    [Symbol.asyncDispose]: () => scenario[Symbol.asyncDispose](),
    env,
    dir,
    space,
    app,
    worker,
    at: (path: string, init?: RequestInit) =>
      apps.fetch(visit(path, init), env),
    put: (key: string, body: string) =>
      files.held.set(key, new TextEncoder().encode(body)),
  }
  ;(env as { DISPATCH?: unknown }).DISPATCH = {
    get: (name: string) => {
      let { worker } = k
      if (!worker || name != script) {
        throw new Error('Worker not found: ' + name)
      }
      return { fetch: (r: Request) => Promise.resolve(worker(r)) }
    },
  }
  return k
}

// The platform's inline scripts in a served page, and the hash a policy
// names each by.
let woven = (html: string) =>
  [...html.matchAll(/<script data-yak-at[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
let hashed = async (text: string) =>
  `'sha256-${
    btoa(String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
      ),
    ))
  }'`
let unwoven = (html: string) =>
  html.replace(/<script data-yak-at[^>]*>[\s\S]*?<\/script>/g, '')
    .replace(/<link rel="alternate" [^>]*\/llms\.(?:txt|json)\?guide=1">/g, '')
    .replace(
      /<noscript><a href="[^"]*\/llms\.txt\?guide=1">[^<]*<\/a><\/noscript>/g,
      '',
    )
    .replace(/<meta[^>]*>\n?/g, '')

test('Site keeps public worker pages and their release file fallbacks by default', async () => {
  await using scenario = platform()
  let { env, dir } = scenario
  let { app } = await seeded(env, 'public', dir)
  let source = `ada/.releases/${app.eid}/${crypto.randomUUID()}`
  await releaseFiles(env, source, {
    'index.html': '<head></head><body>Home</body>',
    'data/list.json': '[1]',
    'copy.json': '{"title":"Welcome"}',
    'copy.sv.json': '{"title":"Välkommen"}',
    'copy.locale.json': '{"default":"en","languages":{"sv":{}}}',
  })
  await stamp(env, {
    entities: [{ entity: { eid: app.eid }, app: { source } }],
  })
  let calls: string[] = []
  env.DISPATCH = {
    get: () => ({
      fetch: (req: Request) => {
        let url = new URL(req.url)
        calls.push(url.pathname)
        if (url.pathname.endsWith('/') || url.pathname.endsWith('.json')) {
          return Promise.resolve(new Response(null, { status: 404 }))
        }
        return Promise.resolve(
          new Response(`<h1 data-copy="title"></h1>${url.search}`, {
            headers: {
              'content-type': 'text/html',
              'cache-control': url.pathname.endsWith('/dynamic')
                ? 'no-store'
                : 'public, no-cache',
              ...url.searchParams.has('vary') ? { vary: 'Cookie' } : {},
            },
          }),
        )
      },
    }),
  } as typeof env.DISPATCH
  let held = (path: string, search = '') =>
    siteFetch(
      new Request(
        pageAt('ada.yaks.app', '/cookbook' + path, null, undefined, search),
      ),
      env,
    )
  for (let [path, text] of [['/', 'Home'], ['/data/list.json', '[1]']]) {
    let answer = await held(path)
    assertEquals(answer.status, 200)
    assertStringIncludes(await answer.text(), text)
  }
  let problem = await held('/p/1', '?q=a%26b')
  assertEquals(
    problem.headers.get('cache-control'),
    'public, max-age=30, must-revalidate',
  )
  assertEquals(
    problem.headers.get('x-yak-browser-cache'),
    'public, no-cache',
  )
  assertEquals(JSON.parse(problem.headers.get(SEEN)!).stranger, true)
  assertStringIncludes(await problem.text(), '?q=a%26b')
  let variant = new URL(pageAt(
    'ada.yaks.app',
    '/cookbook/p/1',
    null,
    undefined,
    '?q=a%26b',
  ))
  variant.searchParams.set('lang', 'sv')
  let swedish = await siteFetch(new Request(variant), env)
  assertEquals(swedish.headers.get('content-language'), 'sv')
  assertStringIncludes(await swedish.text(), 'Välkommen</h1>?q=a%26b')
  assertEquals((await held('/p/1', '?vary')).status, 204)
  assertEquals((await held('/dynamic')).status, 204)
  assertEquals(calls, [
    '/cookbook/',
    '/cookbook/data/list.json',
    '/cookbook/p/1',
    '/cookbook/p/1',
    '/cookbook/p/1',
    '/cookbook/dynamic',
  ])
})

test('worker HTML carries its reporter without changing its page or headers', async () => {
  let csp = "default-src 'self'; script-src 'self'"
  for (
    let html of [
      '<!doctype html><head><title>Menu</title></head><body>menu</body>',
      '<body>menu</body>',
      'menu',
    ]
  ) {
    await using k = await router(() =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(html))
            c.close()
          },
        }),
        {
          status: 201,
          statusText: 'Created menu',
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': csp,
            'cache-control': 'no-store',
            'x-menu': 'today',
          },
        },
      ), ['/garden/*'])
    // Its own slug, the home mount and the home router all serve worker HTML.
    for (
      let [path, at] of [
        ['/cookbook/menu', '/'],
        ['/menu', '/'],
        ['/garden/print', '/'],
      ]
    ) {
      let page = await k.at(path)
      assertEquals(page.status, 201)
      assertEquals(page.statusText, 'Created menu')
      assertEquals(page.headers.get('cache-control'), 'no-store')
      assertEquals(page.headers.get('x-menu'), 'today')
      assertStringIncludes(
        page.headers.get('reporting-endpoints')!,
        `${at}api/report`,
      )
      let body = await page.text()
      let scripts = woven(body)
      assertEquals(scripts.length, visitorScripts(body, at))
      assertEquals(body.includes('_app-'), false)
      assertStringIncludes(unwoven(body), html)
      // The worker's own policy still holds, and lets the platform's inline
      // scripts run by their hashes and nothing else.
      assertEquals(
        page.headers.get('content-security-policy'),
        `${csp} ${(await Promise.all(scripts.map(hashed))).join(' ')}`,
      )
    }
    // A non-home app keeps its slug prefix instead of the home mount.
    await stamp(k.env, {
      entities: [{ entity: { eid: k.app.eid }, home: null }],
    })
    let page = await k.at('/cookbook/menu')
    let body = await page.text()
    visitorScripts(body, '/cookbook/')
    assertStringIncludes(unwoven(body), html)
  }
})

// A worker that answers with its own page reads it through the files door
// and hands it on; the platform's scripts are woven into what leaves, once.
test("a worker's own page runs each platform script once", async () => {
  let env = { ASSETS } as unknown as Env
  let app = appFixture({ version: 1, source: null })
  // What the files door hands a worker's call: the page with no scripts.
  let handed = await apps.woven(env, doc('own'), '/', '/', app, '', null)
  assertEquals(woven(handed), [])
  // What leaves the worker.
  let page = await apps.reported(
    env,
    '/',
    new Response(handed, { headers: { 'content-type': 'text/html' } }),
    1,
    { badge: 'https://yaks.app/' },
  )
  let scripts = woven(await page.text())
  assert(scripts.length > 0)
  assertEquals(new Set(scripts).size, scripts.length)
})

test('worker non-HTML and bodyless answers are not rewritten', async () => {
  for (
    let [body, status, type] of [
      ['{"menu":true}', 202, 'application/json'],
      ['menu', 200, 'text/plain'],
      [null, 304, 'text/html'],
      [null, 200, 'text/html'],
    ] as const
  ) {
    await using k = await router(() =>
      new Response(body, {
        status,
        headers: { 'content-type': type, 'x-menu': 'today' },
      }), ['/garden/*'])
    for (let path of ['/cookbook/menu', '/menu', '/garden/print']) {
      let page = await k.at(path)
      assertEquals(page.status, status)
      assertEquals(page.headers.get('content-type'), type)
      assertEquals(page.headers.get('x-menu'), 'today')
      assertEquals(await page.text(), body ?? '')
    }
  }
})

test('visitors are served however many request units a month has seen', async () => {
  for (let tier of ['free', 'plus'] as const) {
    await using k = await router(() => new Response('the router'), [
      '/garden/*',
    ])
    let limit = tier == 'plus' ? PLUS.requests : FREE.requests
    await stamp(k.env, {
      entities: [{
        entity: { eid: k.space.eid },
        plan: { tier },
        meter: { month: monthOf(new Date()), requests: limit * 10 },
      }],
    })
    for (let path of ['/', '/garden/', '/cookbook/style.css']) {
      let res = await k.at(path)
      assertEquals(res.status, 200, path)
      await res.body?.cancel()
    }
  }
})

test("a stranger's reads are held to a rate per source, a member's are not", async () => {
  await using k = await router()
  stores(k.env)
  let spent = 0
  k.env.API_RATE = { limit: () => Promise.resolve({ success: ++spent <= 2 }) }
  let from = (cookie?: string) =>
    apps.fetch(
      visit('/garden/api/query', {
        headers: {
          'cf-connecting-ip': '203.0.113.9',
          ...(cookie ? { cookie } : {}),
        },
      }),
      k.env,
    )
  for (let want of [200, 200, 429]) {
    let res = await from()
    assertEquals(res.status, want)
    await res.body?.cancel()
  }
  let member = await from(await as(ADA))
  assertEquals(member.status, 200)
  await member.body?.cancel()
  assertEquals(spent, 3, 'a member spent the stranger allowance')
})

// Requests are inputs to the admission decision, not HTTP construction work.
let rateAddress = 'a'.repeat(64)
let ratePaths = [
  `/api/blob/${rateAddress}/${'b'.repeat(64)}`,
  `/api/blob/${rateAddress}`,
  '/api/assets/12345678-1234-4123-8123-123456789abc/app.js',
]
let rateRequest = (path: string, method = 'GET') => ({
  path,
  req: visit(`/cookbook${path}`, {
    method,
    headers: { 'cf-connecting-ip': '203.0.113.9' },
  }),
})
let rateFiles = [
  ...ratePaths.flatMap((p) => [rateRequest(p), rateRequest(p, 'HEAD')]),
  rateRequest(`/api/blob/${rateAddress}/3`, 'PUT'),
]
let rateData = [
  rateRequest('/api/query?.doc'),
  rateRequest('/api/blob/not-an-address'),
  rateRequest(`/api/blob/${rateAddress}`, 'POST'),
  rateRequest(`/api/blob/${rateAddress}/0`, 'PUT'),
]

test("a stranger past the rate still gets the app's files and images, and sends a photo's parts", async () => {
  // The serving door checks this before asking a store. Blob byte responses,
  // redirects and release assets are exercised above; this is the rate's
  // decision for those same addressed reads, not another platform boot.
  let asked: string[] = []
  let limit = {
    limit: ({ key }: { key: string }) => {
      asked.push(key)
      return Promise.resolve({ success: false })
    },
  }
  assertEquals(
    await Promise.all(
      rateFiles.map(({ req, path }) =>
        apps.apiAllowed(req, path, null, false, limit)
      ),
    ),
    rateFiles.map(() => true),
  )
  assertEquals(asked, [])
  assertEquals(
    await Promise.all(
      rateData.map(({ req, path }) =>
        apps.apiAllowed(req, path, null, false, limit)
      ),
    ),
    rateData.map(() => false),
  )
  assertEquals(asked, Array(4).fill('203.0.113.9'))
})

test('rung 1: a platform path never reaches an app', async () => {
  await using k = await router(() =>
    new Response('the router', { status: 200 })
  )
  // The store doors are the kernel's, under an app's slug and at the home
  // app's bare root alike: a home worker that answers everything else does not
  // answer these.
  for (let path of ['/cookbook/api/graph', '/api/graph']) {
    assertEquals(
      (await (await k.at(path)).json()).db,
      'do:ada/cookbook.aaa111',
    )
  }
  // And `/<x>/api/…` at an app that is not here is a 404 rather than the home
  // app's page: a page asking a store at a wrong address must not be handed
  // HTML it cannot parse.
  assertEquals((await k.at('/gone/api/query')).status, 404)
})

test("rung 2: an app's slug wins over the home app", async () => {
  await using k = await router(() =>
    new Response('the router', { status: 200 })
  )
  k.put('ada/garden/index.html', '<!doctype html><body>garden</body>')
  let page = await k.at('/garden/')
  assertEquals(page.status, 200)
  assert((await page.text()).includes('garden'))
  // Even where the app has nothing there: the segment is the garden app's, so
  // the home app and its worker are not asked at all.
  assertEquals((await k.at('/garden/nothing.txt')).status, 404)
})

test("rung 3: the home app's files answer the bare hostname", async () => {
  await using k = await router()
  k.put('ada/cookbook/index.html', '<!doctype html><body>cookbook</body>')
  k.put('ada/cookbook/photo.png', 'not really a png')
  assertEquals(await (await k.at('/photo.png')).text(), 'not really a png')
  // A path behind no file whose last segment names no file type is a route,
  // not a miss: the app's own page answers it (files.ts `pretty`).
  assert((await (await k.at('/about')).text()).includes('cookbook'))
})

test("rung 4: the space's index is `/`'s last word", async () => {
  // A home app with a front page keeps `/`.
  await using k = await router()
  k.put('ada/cookbook/index.html', '<!doctype html><body>cookbook</body>')
  assert((await (await k.at('/')).text()).includes('cookbook'))

  // Without one, `/` is the index — the space EXISTS, so its own address is a
  // door and not a 404 — while a path under it is still nothing.
  await using bare = await router()
  let listed = await bare.at('/')
  assertEquals(listed.status, 200)
  assert((await listed.text()).includes('href="/garden/"'))
  assertEquals((await bare.at('/nothing.txt')).status, 404)

  // A home worker that passes on `/` (its 404 is the pass verdict) leaves the
  // index to answer, and one that owns it wins: the index is what is left when
  // neither half of the home app has anything there.
  await using passing = await router(() => new Response('no', { status: 404 }))
  assert((await (await passing.at('/')).text()).includes('href="/garden/"'))
  await using own = await router(() =>
    new Response('the router', { status: 200 })
  )
  assertEquals(await (await own.at('/')).text(), 'the router')
})

test('rung 5: everything else is the home worker, else 404', async () => {
  await using k = await router((req) =>
    new Response(`ran ${new URL(req.url).pathname}`)
  )
  // Its files do not shadow it: the worker is asked first, exactly as it is
  // under an app's own slug, so it sees every path no other app claims.
  k.put('ada/cookbook/index.html', '<!doctype html><body>cookbook</body>')
  k.put('ada/cookbook/photo.png', 'not really a png')
  for (let path of ['/about', '/photo.png', '/deep/anything']) {
    assertEquals(await (await k.at(path)).text(), `ran ${path}`, path)
  }
  // And where the worker passes, its files answer behind it.
  k.worker = (req) =>
    new URL(req.url).pathname == '/menu'
      ? new Response('the menu')
      : new Response('no', { status: 404 })
  assertEquals(await (await k.at('/menu')).text(), 'the menu')
  assertEquals(await (await k.at('/photo.png')).text(), 'not really a png')
  // No worker and no file there is the 404 at the end of the order.
  k.worker = undefined
  assertEquals((await k.at('/nothing.txt')).status, 404)
})

// ---- rung 1½: `router.first` (T-34201) --------------------------------------

// The home app has named `/garden/*`, so the garden app's own paths are the
// home worker's first. Garden's page is what "the router was skipped" looks
// like: whatever else happened, the app that owns the path answered.
let OWNER = { person: ADA, role: 'owner' as const }

let fronted = async (worker: Handler) => {
  let k = await router(worker, ['/garden/*'])
  k.put('ada/garden/index.html', '<!doctype html><body>garden</body>')
  return k
}

test('rung 1½: a `first` glob hands the path to the home worker', async () => {
  let seen: string[] = []
  await using k = await fronted((req) => {
    seen.push(new URL(req.url).pathname)
    return new Response('the router')
  })
  assertEquals(await (await k.at('/garden/print')).text(), 'the router')
  // The path as the visitor asked it, whole — not the `/print` the garden
  // app's own worker would have been handed.
  assertEquals(seen, ['/garden/print'])
})

test("rung 1½: the router's 404 passes, and the app answers", async () => {
  await using k = await fronted(() => new Response('no', { status: 404 }))
  assertStringIncludes(await (await k.at('/garden/print')).text(), 'garden')
})

test('rung 1½: a router that throws is skipped, and written on the home app', async () => {
  await using k = await fronted(() => {
    throw new Error('the router fell over')
  })
  assertStringIncludes(await (await k.at('/garden/print')).text(), 'garden')
  // The break is the HOME app's — its code fell over — and it names the path
  // it fell over on. The app that answered wears nothing.
  let open = await openIn(k.env, k.space, k.app, OWNER, true)
  assertEquals(open.length, 1)
  assertEquals(open[0].exception?.message, 'the router fell over')
  assertStringIncludes(open[0].exception?.request ?? '', '/garden/print')
  let garden = (await k.dir.app(k.space, 'garden'))!
  assertEquals((await openIn(k.env, k.space, garden, OWNER, true)).length, 0)
})

test(
  'rung 1½: a router that hangs is skipped when its patience runs out',
  async () => {
    let entered = Promise.withResolvers<void>()
    await using k = await fronted(() => {
      entered.resolve()
      return new Promise<Response>(() => {})
    })
    let response: Response | undefined
    let failed: unknown
    // The one-second router deadline, on a clock this request alone keeps,
    // so nothing sleeps for it.
    let time = clock(Date.now())
    void apps.fetch(visit('/garden/print'), { ...k.env, CLOCK: time }).then(
      (r) => response = r,
      (e) => failed = e,
    )
    await entered.promise
    await time.advance(1_000)
    await until(() => failed !== undefined || response !== undefined)
    if (failed) throw failed
    assert(response)
    assertStringIncludes(await response.text(), 'garden')
    let open = await openIn(k.env, k.space, k.app, OWNER, true)
    assertEquals(open.length, 1)
    assertStringIncludes(open[0].exception?.message ?? '', 'did not answer')
  },
)

test('rung 1½: a glob over a store door never takes it', async () => {
  await using k = await fronted(() => new Response('the router'))
  // `/garden/*` covers `/garden/api/…` by its own shape, and the store doors
  // are the kernel's however the property is written (router.ts
  // PLATFORM_PATHS).
  assertEquals(
    (await (await k.at('/garden/api/graph')).json()).db,
    'do:ada/garden.bbb222',
  )
})

test('rung 1½: the router acts as the caller, not as the app it fronts', async () => {
  let env: Env
  await using k = await fronted(async () => {
    let asked = await apps.fetch(visit('/garden/api/query?.doc'), env)
    return new Response(String(asked.status))
  })
  env = k.env
  // Garden shuts its door: only its members see it at all.
  let garden = (await k.dir.app(k.space, 'garden'))!
  await k.dir.apply({
    entities: [{ entity: { eid: garden.eid }, app: { access: 'private' } }],
  }, ADA_OWNS)
  // The visitor is nobody, so the router is nobody: what it reads at another
  // app's store is the refusal the visitor would have read.
  assertEquals(await (await k.at('/garden/print')).text(), '401')
})

test("rung 1½: the router's own onward request is not intercepted again", async () => {
  let env: Env
  let ran = 0
  await using k = await router(async (req) => {
    ran++
    // The grant the kernel handed it, forwarded — which is what the router's
    // own `env.STORE`/`env.FILES` calls carry (dispatch.ts shim). A request
    // wearing one lands on its own app, or this is a loop. The grant stays
    // scoped to that app when the router tries to forward it elsewhere.
    let asked = await apps.fetch(
      new Request(visit('/cookbook/print'), { headers: req.headers }),
      env,
    )
    let other = await apps.fetch(
      new Request(visit('/garden/print'), { headers: req.headers }),
      env,
    )
    assertEquals(other.status, 401)
    assertEquals((await other.json()).error.code, 'not_a_reader')
    return new Response(`behind me: ${await asked.text()}`)
  }, ['/cookbook/print'])
  env = k.env
  k.put('ada/cookbook/index.html', '<!doctype html><body>cookbook</body>')
  assertStringIncludes(
    await (await k.at('/cookbook/print')).text(),
    'cookbook',
  )
  assertEquals(ran, 1)
})

// ---- the trash (T-34430) ----------------------------------------------------

// Trash releases the address. Its former files answer nothing there, including
// for the owner, who restores the retained app from the dashboard's trash page.
test('an app in the trash releases its address for visitors and its owner', async () => {
  await using k = await router()
  k.put('ada/garden/index.html', '<!doctype html><body>garden</body>')
  let garden = (await k.dir.app(k.space, 'garden'))!
  assertEquals((await k.at('/garden/')).status, 200)

  await trash(k.env, k.dir, k.space, garden, { person: ADA, role: 'owner' })
  let stranger = await k.at('/garden/')
  assertEquals(stranger.status, 404)
  assertStringIncludes(await stranger.text(), 'No apps at this address')
  // Its files are not reachable underneath it either — the gate is the app,
  // not the page.
  assertEquals((await k.at('/garden/index.html')).status, 404)

  let cookie = await as(ADA)
  let mine = await apps.fetch(
    visit('/garden/', { headers: { cookie } }),
    k.env,
  )
  assertEquals(mine.status, 404)
  let said = await mine.text()
  assertStringIncludes(said, 'No apps at this address')
  assertEquals(said.includes('Garden'), false)
})

// The front page is a word on the app (T-34227), so a trashed app that wears
// it is still wearing it — and the space is a space with no front page until
// it comes back. The restore itself is a form on that space's own page: no
// assistant, no script, one POST.
// The trash case starts from its own populated front page, not a timed boot.
let trashedFrontPage = await (async () => {
  let k = await router()
  k.put('ada/cookbook/index.html', '<!doctype html><body>cookbook</body>')
  k.put('ada/garden/index.html', '<!doctype html><body>garden</body>')
  return k
})()

test("a trashed front page is nobody's, and the owner restores it there", async () => {
  await using k = trashedFrontPage
  let stores = k.env.STORE, opened: string[] = []
  k.env.STORE = {
    ...stores,
    get: (id) => {
      opened.push(String(id))
      return stores.get(id)
    },
  }
  await trash(k.env, k.dir, k.space, k.app, { person: ADA, role: 'owner' })
  // Cookbook owns no components, so deleting it has no vocabulary to move
  // into Garden. That unrelated app's store stays asleep.
  assertEquals(opened.includes('ada/garden.bbb222'), false)

  // `/` is the space's index again, listing the app that is still here.
  let bare = await k.at('/')
  assertEquals(bare.status, 200)
  let listed = await bare.text()
  assert(listed.includes('href="/garden/"'))
  assertEquals(listed.includes('href="/cookbook/"'), false)
  // And a visitor is told nothing about what was deleted.
  assertEquals(listed.includes('In the trash'), false)

  // Where the owner restores it is the dashboard's trash page, drawn straight
  // in home_test.ts: reaching it through this stand-in would ask the OAuth
  // provider whether an agent has ever connected, and that is the whole kernel's.
  //
  // The button itself writes through the page graph's door: one write, and
  // the app is back — front page and all, because the word was never taken
  // off it.
  let cookie = await as(ADA)
  let back = await apps.fetch(
    new Request(`https://yaks.app${REACH}/apply`, {
      method: 'POST',
      headers: {
        cookie,
        [TAB_PERSON]: ADA,
        'content-type': 'application/json',
      },
      body: JSON.stringify([{
        entity: { eid: crypto.randomUUID() },
        restoreBinned: { space: k.space.eid, item: k.app.eid },
      }]),
    }),
    k.env,
  )
  assertEquals(back.status, 200, await back.clone().text())
  assertStringIncludes(await (await k.at('/')).text(), 'cookbook')
})

// A space in the trash answers nothing at any of its addresses (T-34431) —
// ahead of every rung of the order above, since none of them is reached. Its
// owner is the exception, and the page they get carries the one button that
// brings the space back.
test('a space in the trash serves nothing, and its owner restores it', async () => {
  await using k = await router()
  k.put('ada/cookbook/index.html', '<!doctype html><body>cookbook</body>')
  k.put('ada/garden/index.html', '<!doctype html><body>garden</body>')
  assertEquals((await k.at('/')).status, 200)

  await trashSpace(k.env, k.dir, k.space, { person: ADA, role: 'owner' })
  // Every page address under it, whichever rung would have answered: the
  // front page, an app of its own, and a file.
  for (let path of ['/', '/garden/', '/cookbook/index.html']) {
    let out = await k.at(path)
    assertEquals(out.status, 404, path)
    assertStringIncludes(await out.text(), 'No apps at this address')
  }
  // Its store door is machine-facing even when the space is unavailable.
  let missing = await k.at('/garden/api/query')
  assertEquals(missing.status, 404)
  assertEquals(await missing.json(), {
    error: { code: 'not_found', message: 'no app at that address' },
  })

  // The owner can restore the space from every address under it.
  let cookie = await as(ADA)
  let mine = await apps.fetch(
    visit('/garden/', { headers: { cookie } }),
    k.env,
  )
  assertEquals(mine.status, 404)
  let said = await mine.text()
  assertStringIncludes(said, 'ada is in the trash')
  assertStringIncludes(said, 'name="restore-space" value="ada"')

  // The button. One POST to the page it is on, no script, and the space is
  // serving again — every app of it, exactly as it was.
  let back = await apps.fetch(
    visit('/', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://ada.yaks.app',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ 'restore-space': 'ada' }).toString(),
    }),
    k.env,
  )
  assertEquals(back.status, 303)
  assertEquals((await k.at('/garden/')).status, 200)
  assertStringIncludes(await (await k.at('/')).text(), 'cookbook')
})

// ---- env.APP: the worker as the app's own gatekeeper (T-34303) --------------

test('a signed-in open starts the app store alongside its worker', async () => {
  let order: string[] = []
  await using k = await router(() => {
    order.push('worker')
    return new Response('<!doctype html><body>worker page</body>', {
      headers: { 'content-type': 'text/html' },
    })
  })
  await k.dir.apply({
    entities: [{ entity: { eid: k.app.eid }, app: { worker: 'version' } }],
  }, KERNEL)
  let stores = k.env.STORE
  k.env.STORE = {
    ...stores,
    get: (...args) => {
      let stub = stores.get(...args)
      return {
        fetch: (req) => {
          if (new URL(req.url).pathname == WAKE) order.push('wake')
          return stub.fetch(req)
        },
      }
    },
  }
  let page = await k.at('/', { headers: { cookie: await as(ADA) } })
  assertStringIncludes(await page.text(), 'worker page')
  assertEquals(order, ['wake', 'worker'])
})

test('a signed-in HTML file read starts its store before rendering its body', async () => {
  await using k = await router()
  k.put('ada/cookbook/index.html', '<body>file page</body>')
  let name = storeName(k.space, k.app)
  let order: string[] = []
  let stores = k.env.STORE
  k.env.STORE = {
    ...stores,
    get: (...args) => {
      let stub = stores.get(...args)
      return {
        fetch: (req) => {
          if (new URL(req.url).pathname == WAKE) {
            order.push(req.headers.get('x-store')!)
          }
          return stub.fetch(req)
        },
      }
    },
  }
  k.env.FILES = {
    fetch: async (req) => {
      let file = await fileDoor.fetch(req, k.env)
      if (
        !file.body || !file.headers.get('content-type')?.startsWith('text/html')
      ) {
        return file
      }
      let reader = file.body.getReader()
      return new Response(
        new ReadableStream({
          async pull(out) {
            let { value, done } = await reader.read()
            if (done) out.close()
            else {
              if (!order.includes('body')) order.push('body')
              out.enqueue(value)
            }
          },
          cancel: () => reader.cancel(),
        }, { highWaterMark: 0 }),
        file,
      )
    },
  }
  let page = await k.at('/', { headers: { cookie: await as(ADA) } })
  assertStringIncludes(await page.text(), 'file page')
  assertEquals(order, [name, 'body'])
})

test('Site hands off worker pages without starting their Store', async () => {
  for (let access of ['public', 'private'] as const) {
    await using k = await router(() => {
      throw Error('Site called the app worker')
    })
    await k.dir.apply({
      entities: [{
        entity: { eid: k.app.eid },
        app: { worker: 'version', access },
      }],
    }, KERNEL)
    let wakes: string[] = []
    let stores = k.env.STORE
    k.env.STORE = {
      ...stores,
      get: (...args) => {
        let stub = stores.get(...args)
        return {
          fetch: (req) => {
            if (new URL(req.url).pathname == WAKE) {
              wakes.push(req.headers.get('x-store')!)
            }
            return stub.fetch(req)
          },
        }
      },
    }
    await apps.edged(visit('/api/who'), k.env)
    assertEquals(wakes, [])
    let answer = await apps.edged(visit('/'), k.env)
    assertEquals(answer.status, 204)
    assertEquals(wakes, [])
  }
})

test('an app page passed by the front uses the gateway route and vouches for its visitor', async () => {
  let calls: Request[] = []
  await using k = await router((req) => {
    calls.push(req)
    return new Response('from the app')
  })
  let browser = crypto.randomUUID()
  await k.dir.apply({
    entities: [{ entity: { eid: browser }, browser: { by: ADA } }],
  }, KERNEL)
  let site = 0
  k.env.SITE = {
    fetch: () => {
      site++
      return Promise.resolve(
        new Response(null, {
          status: 204,
          headers: { 'cache-control': 'no-store' },
        }),
      )
    },
  }
  let cookie = await as(ADA)
  let headers = { cookie, 'x-yak-browsers': 'unverified' }
  assertEquals(
    await (await apps.fetch(visit('/', { headers }), k.env)).text(),
    'from the app',
  )
  assertEquals(
    await (await apps.fetch(
      visit('/', { headers: { ...headers, [SITE_CHECKED]: '1' } }),
      k.env,
    )).text(),
    'from the app',
  )
  assertEquals(site, 1)
  for (let call of calls) {
    assertEquals(call.headers.get(SITE_CHECKED), null)
    assertEquals(call.headers.get('x-yak-browsers'), instrumentEid(browser))
  }
})

test('warming a worker leaves the decision to give its file with the worker', async () => {
  let calls: string[] = []
  await using k = await router((req) => {
    if (req.headers.has(WARMING)) {
      calls.push(req.method)
      return new Response(null, { status: 204 })
    }
    return new URL(req.url).searchParams.has('invited')
      ? new Response(null, { status: 404 })
      : new Response('An invitation is required', { status: 403 })
  })
  k.put(
    'ada/cookbook/index.html',
    '<!doctype html><body>Invitation only</body>',
  )
  let prefetch = await k.at(APP_WARM)
  assertEquals(prefetch.status, 204)
  assertEquals(prefetch.headers.get('set-cookie'), null)
  assertEquals(calls, ['HEAD'])

  let turnedAway = await k.at('/')
  assertEquals(turnedAway.status, 403)
  assertEquals(await turnedAway.text(), 'An invitation is required')
  let letIn = await k.at('/?invited')
  assertEquals(letIn.status, 200)
  assertStringIncludes(await letIn.text(), 'Invitation only')
})

// The RSVP shape, end to end over the same stand-in: a `private` app nobody
// may read, and a worker route that checks an invitation code and writes the
// one row it names as the app. The grant is spent the way the shim spends it
// (dispatch.ts shim) — under grant, on the app's own door — because the shim
// runs inside the dispatch namespace and this harness stands where that
// namespace would be.
test('env.APP: a private app is written by its own worker, and by nobody else', async () => {
  let env: Env
  let door = (req: Request, path: string, init: RequestInit = {}) =>
    apps.fetch(
      new Request(visit(path), {
        ...init,
        headers: {
          ...(init.headers as object),
          // `env.APP`: the app itself. `env.STORE` and `env.FILES` forward
          // `x-yak-grant`, which is this visitor.
          'x-yak-grant': req.headers.get('x-yak-app-grant') ?? '',
        },
      }),
      env,
    )
  await using k = await router(async (req) => {
    let url = new URL(req.url)
    if (url.pathname == '/rsvp') {
      // The check comes first, and its refusal says nothing else.
      if (url.searchParams.get('code') != 'OPEN-SESAME') {
        return new Response('no invitation by that code', { status: 403 })
      }
      let wrote = await door(req, '/api/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          entities: [{ doc: { title: 'The Okonkwos' } }],
        }),
      })
      return new Response(await wrote.text(), { status: wrote.status })
    }
    // The app's own page, which the gate would otherwise hide from the guest
    // holding the card: the worker reads it and decides.
    if (url.pathname == '/card') {
      return apps.fetch(
        new Request(visit('/index.html'), { headers: req.headers }),
        env,
      )
    }
    return new Response('no', { status: 404 })
  })
  env = k.env
  k.put('ada/cookbook/index.html', '<!doctype html><body>rsvp</body>')
  await k.dir.apply({
    entities: [{ entity: { eid: k.app.eid }, app: { access: 'private' } }],
  }, ADA_OWNS)

  // The guest holds a code and nothing else — no session, no role.
  assertEquals((await k.at('/rsvp?code=OPEN-SESAME')).status, 200)
  // A wrong code is the app's own no, and it reached nothing.
  assertEquals((await k.at('/rsvp?code=guess')).status, 403)
  // The worker read its own page for them; asking for it directly is the
  // sign-in bounce a private app gives a stranger.
  assertStringIncludes(await (await k.at('/card')).text(), 'rsvp')
  assertEquals((await k.at('/index.html')).status, 303)
  // An address neither the worker nor the files hold is the worker's own
  // 404, whoever asks: nothing there is to sign in for.
  for (let cookie of ['', await as(ADA), await as('bea')]) {
    let gone = await apps.fetch(
      visit('/old-flyer.pdf', { headers: { cookie } }),
      env,
    )
    assertEquals([gone.status, await gone.text()], [404, 'no'])
  }
  // And the store door is still shut: `env.APP` is a door on the worker's own
  // path, never a hole in the app's mode.
  assertEquals((await k.at('/api/query?.doc')).status, 401)

  // One household row, signed by the app — not by a guest, and not by Ada.
  let cookie = await as(ADA)
  let asAda = (path: string) =>
    apps.fetch(visit(path, { headers: { cookie } }), env)
  let rows = await (await asAda(
    '/api/query?.doc.title="The Okonkwos"&?created',
  )).json()
  assertEquals(rows.length, 1)
  // A bare eid, because the app is not a person and has no name in this store
  // to resolve one to (listing.ts `named`) — and it is the app's own entity,
  // so `.created.by=<the app>` finds everything the worker wrote.
  assertEquals(rows[0].created.by, k.app.eid)
  // And the app is not a person for having written (graph.ts `#vouching`).
  assertEquals((await (await asAda('/api/query?.person')).json()).length, 0)
})

// An app emails its own customers (mail.md, "Who may send email"): `deliver`
// is an editor's, so a visitor of an open app may write the letter but never
// send it, and the worker sends it as the app.
test("env.APP: a stranger's request has the worker send a letter, which the stranger could not", async () => {
  let env: Env
  let letter = (grant: string) =>
    apps.fetch(
      new Request(visit('/api/apply'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-yak-grant': grant },
        body: JSON.stringify({
          entities: [
            {
              entity: { eid: '$host' },
              email: { address: 'host@example.com' },
            },
            {
              entity: { eid: '$note' },
              doc: { title: 'Your album is ready', body: 'Open it.' },
              mail: {},
              deliver: { to: '$host' },
            },
          ],
        }),
      }),
      env,
    )
  await using k = await router(async (req) => {
    let as = new URL(req.url).pathname == '/as-app'
      ? 'x-yak-app-grant'
      : 'x-yak-grant'
    let wrote = await letter(req.headers.get(as) ?? '')
    return new Response(await wrote.text(), { status: wrote.status })
  })
  env = k.env
  await k.dir.apply({
    entities: [{ entity: { eid: k.app.eid }, app: { access: 'open' } }],
  }, ADA_OWNS)
  stores(env, undefined, {
    app: { eid: k.app.eid, mode: 'open', manifest: {} },
  })

  assertEquals((await k.at('/as-visitor')).status, 403)
  let sent = await k.at('/as-app')
  assertEquals(sent.status, 200, await sent.clone().text())
  let rows = await (await apps.fetch(
    visit('/api/query?.deliver&?doc', { headers: { cookie: await as(ADA) } }),
    env,
  )).json()
  assertEquals(rows.map((r: { doc: { title: string } }) => r.doc.title), [
    'Your album is ready',
  ])
})

// A private app's worker serving its page to everyone: the page names its
// files at their release's addresses, and those are the worker's to give a
// stranger at the files' own paths, or to pass and leave refused.
test("a private app's release asset is its worker's to give a stranger", async () => {
  await using k = await router((req) => {
    let { pathname } = new URL(req.url)
    return pathname == '/site.css'
      ? new Response('body{}', { headers: { 'content-type': 'text/css' } })
      : new Response('no', { status: 404 })
  })
  await k.dir.apply({
    entities: [{ entity: { eid: k.app.eid }, app: { access: 'private' } }],
  }, ADA_OWNS)
  let release = crypto.randomUUID()
  let css = await k.at(`/api/assets/${release}/site.css`)
  assertEquals([css.status, await css.text()], [200, 'body{}'])
  let other = await k.at(`/api/assets/${release}/other.css`)
  assertEquals((await other.json()).error.code, 'not_a_reader')
})

test('a worker storefront can install without opening its private files', async () => {
  let open = true
  let own = false
  let key = '0123456789abcdef'
  let png = new Uint8Array([137, 80, 78, 71])
  await using k = await router((req) => {
    let { pathname } = new URL(req.url)
    if (own && pathname == '/manifest.webmanifest') {
      return Response.json({ name: 'Storefront', background_color: '#abcdef' })
    }
    if (open && pathname == '/' && req.method == 'GET') {
      return new Response('<!doctype html><head><title>Shop</title></head>', {
        headers: { 'content-type': 'text/html' },
      })
    }
    return new Response(null, { status: 404 })
  })
  k.env.RASTER = { fetch: () => Promise.resolve(new Response(png)) }
  k.put('ada/cookbook/icon.svg', '<svg viewBox="0 0 1 1"/>')
  k.put('ada/cookbook/private.txt', 'private')
  let blobs = r2RawObjects(k.env.BLOBS)
  for (let name of ['1320x2868', 'icon-512']) {
    await blobs.put(`${splashPrefix(k.space, k.app)}${key}/${name}.png`, png)
  }
  await k.dir.stamp({
    entities: [{
      entity: { eid: k.app.eid },
      app: { access: 'private' },
      app_splash: { key, dark: false },
    }, {
      entity: { eid: crypto.randomUUID() },
      hostname: { name: 'shop.example', serves: k.app.eid, stage: 'active' },
    }],
  }, ADA_OWNS)

  let path = '/manifest.webmanifest?background_color=123456&theme_color=345678'
  for (let host of ['ada.yaks.app', 'shop.example']) {
    let get = (path: string, init?: RequestInit) =>
      gateway.fetch(new Request(`https://${host}${path}`, init), k.env)
    let html = await (await get('/')).text()
    assertStringIncludes(html, 'href="/_web/install/manifest.webmanifest"')
    assertStringIncludes(html, 'content="default"')
    let touch =
      /rel="apple-touch-icon" sizes="180x180" href="([^"]+)"/.exec(html)![1]
    let set = /<meta data-yak-splash="([^"]+)"/.exec(html)![1]
    let splash = startup(set, false, [440, 956, 3])[0].href
    let live = '/_web/install' + path
    let manifest = await (await get(live)).json()
    assertEquals(manifest.background_color, '#123456')
    assertEquals(manifest.theme_color, '#345678')
    assertEquals(manifest.start_url, '/')
    assertEquals(manifest.icons[2].purpose, 'maskable')
    for (
      let image of [touch, '/icon.png?display', splash, manifest.icons[0].src]
    ) {
      let got = await get(image)
      assertEquals([got.status, got.headers.get('content-type')], [
        200,
        'image/png',
      ])
      assertEquals(await got.bytes(), png)
    }
    let head = await get(touch, { method: 'HEAD' })
    assertEquals([head.status, head.headers.get('content-type')], [
      200,
      'image/png',
    ])
    await head.body?.cancel()
    let manifestHead = await get(live, { method: 'HEAD' })
    assertEquals(
      [manifestHead.status, manifestHead.headers.get('content-type')],
      [200, 'application/manifest+json'],
    )
    assertEquals(manifestHead.body, null)
    assertEquals((await get('/private.txt')).status, 303)
  }

  own = true
  assertEquals(await (await k.at(path)).json(), {
    name: 'Storefront',
    background_color: '#abcdef',
    theme_color: '#345678',
  })
  own = false
  open = false
  assertEquals((await k.at(path)).status, 404)
  assertEquals((await k.at('/_web/install' + path)).status, 200)
  assertEquals((await k.at('/_web/install/apple-touch-icon.png')).status, 200)
})

// Where Cloudflare refuses the hop to the cache in front of `Files`, as it
// does inside an app worker's own call (files.ts `door`), the page and the
// upload are still served, whoever asks.
test('a page and an upload are served where the cache hop is refused', async () => {
  await using scenario = platform()
  let { env, files } = scenario
  stores(env)
  await seeded(env, 'public', scenario.dir)
  files.held.set(
    'ada/cookbook/index.html',
    new TextEncoder().encode('<!doctype html><body>the page</body>'),
  )
  let body = new Uint8Array([1, 2, 3])
  let upload = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: {
        cookie: await as(ADA),
        'content-type': 'application/octet-stream',
      },
      body,
    }),
    env,
  )
  let photo: string = (await upload.json()).url
  env.FILES = {
    fetch: () =>
      Promise.reject(
        new DOMException(
          'This ServiceStub cannot be serialized.',
          'DataCloneError',
        ),
      ),
  }
  let page = await apps.fetch(visit('/cookbook/'), env)
  assertEquals(page.status, 200)
  assertStringIncludes(await page.text(), 'the page')
  let got = await apps.fetch(visit(photo), env)
  assertEquals(got.status, 200)
  assertEquals(new Uint8Array(await got.arrayBuffer()), body)
})

for (let tier of ['free', 'plus'] as const) {
  test(`photo and file uploads enforce space R2 limits from bytes on ${tier}`, async () => {
    await using scenario = platform()
    let { env, files } = scenario
    stores(env)
    let { dir, space, app } = await seeded(env, 'public', scenario.dir)
    let cookie = await as(ADA)
    env.FILES = {
      fetch: (req) =>
        req.method == 'POST'
          ? Promise.resolve(new Response(null, { status: 204 }))
          : fileDoor.fetch(req, env),
    }
    let list = env.BLOBS.list.bind(env.BLOBS)
    let occupied = 0
    // Synthetic size metadata exercises GB ceilings without allocating GBs.
    env.BLOBS.list = async (opts) => {
      let page = await list(opts)
      if (opts.prefix == 'ada/') {
        page.objects.push({
          key: 'ada/another/blob',
          size: occupied,
          uploaded: new Date(),
        })
      }
      return page
    }
    let upload = (path: string, body: string, length?: string) =>
      apps.fetch(
        visit(`/cookbook/api/${path}`, {
          method: path == 'blob' ? 'POST' : 'PUT',
          body,
          headers: { cookie, ...(length ? { 'content-length': length } : {}) },
        }),
        env,
      )
    let photos = () =>
      [...files.held.keys()].filter((key) =>
        key.startsWith(blobPrefix(space, app))
      )
    let clearPhotos = () => photos().forEach((key) => files.held.delete(key))
    let cap = tier == 'plus' ? 50 * 1024 ** 3 : 1024 ** 3
    occupied = cap - 3
    files.held.clear()
    // The hourly reading puts the space near its line, so R2 itself is read.
    await stamp(env, {
      entities: [{
        entity: { eid: space.eid },
        plan: { tier },
        meter: { files: occupied },
      }],
    })
    // No length header, and an understated length: both are refused on bytes.
    for (let length of [undefined, '1']) {
      for (let path of ['blob', 'files/new.txt']) {
        let no = await upload(path, 'four', length)
        assertEquals(no.status, 413)
        let error = (await no.json()).error
        assertEquals(error.code, 'space_full')
        assertStringIncludes(
          error.message,
          `${tier == 'plus' ? 50 : 1} GB of photos and files`,
        )
        assertEquals(photos().length, 0)
      }
    }
    let yes = await upload('blob', 'abc')
    assertEquals(yes.status, 200)
    let photo = await yes.json()
    assertEquals(photos().length, 1)
    // At the limit, the same content is free and reads remain available.
    let duplicate = await upload('blob', 'abc')
    assertEquals(duplicate.status, 200)
    assertEquals((await duplicate.json()).eid, photo.eid)
    let read = await apps.fetch(visit(photo.url), env)
    assertEquals(await read.text(), 'abc')
    let no = await upload('blob', 'x')
    assertEquals(no.status, 413)
    await no.body?.cancel()
    clearPhotos()
    let put = await upload('files/new.txt', 'abc')
    assertEquals(put.status, 200)
    await put.body?.cancel()
    let smaller = await upload('files/new.txt', 'a')
    assertEquals(smaller.status, 200)
    await smaller.body?.cancel()
    let bigger = await upload('files/new.txt', 'four')
    assertEquals(bigger.status, 413)
    await bigger.body?.cancel()
    // The connector, ZIP drop and sandbox share this write seam.
    let current = (await dir.space(space.slug))!
    await assertRejects(
      () =>
        wrote(env, current, app, { person: ADA, role: 'owner' }, [
          { path: 'one.txt', bytes: new Uint8Array([1, 1]) },
          { path: 'two.txt', bytes: new Uint8Array([2, 2]) },
        ]),
      Error,
      'photos and files',
    )
    assertEquals(
      files.held.has(addressed(await digest(new Uint8Array([1, 1])))),
      false,
    )
    await sweep(env)
    let listing = await call({ env, dir, person: ADA }, 'app_list', {
      space: 'ada',
    })
    // The space's line says where it stands (@yaks/platform/standing `gauged`),
    // and its value carries the reading whole. The app's own files are stored
    // by their content, once for the whole bucket, as its releases always were
    // (written.ts), so what the reading holds is the photos.
    assertStringIncludes(
      listing.text,
      `${size(cap - 3)} of ${size(cap)} of photos and files`,
    )
    let [stood] = (listing.value as { spaces: Listed[] }).spaces
    assertEquals(stood.standing.limits.files, { used: cap - 3, limit: cap })
  })
}

test('an open visitor cannot choose generated media, and the editor browser can', async () => {
  let p = platform()
  stores(p.env, workshop(), {
    graph: (vocab) => {
      let storage = preparedStore(vocab, {
        derived: { ...builderDerived(vocab), ...toolDerived(vocab) },
      })
      cleanup(() => storage[Symbol.dispose]())
      return graph({ vocab, storage, plugins: [choices()] })
    },
    tools: (vocab) =>
      loadTools([builderDoc], builderRuns({ vocab }))
        .filter((tool) => tool.name == 'builder_choose'),
  })
  let { space, app } = await seeded(p.env, 'open', p.dir)
  let store = appStore(p.env.STORE, space, app, p.env)
  let run = crypto.randomUUID(), call = crypto.randomUUID()
  let first = crypto.randomUUID(), second = crypto.randomUUID()
  await metaOf(store).apply([
    { entity: { eid: run }, build: { key: 'take', call, inputs: 'i' } },
    { entity: { eid: call }, call: { source: run, args: {} } },
    {
      entity: { eid: first },
      built: { build: run, slot: 'song', key: 'first', call, inputs: 'i' },
    },
    {
      entity: { eid: second },
      built: { build: run, slot: 'song', key: 'take', call, inputs: 'i' },
      chosen: {},
    },
  ], KERNEL)
  let send = (cookie?: string) =>
    apps.fetch(
      visit('/cookbook/api/choose', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...cookie ? { cookie } : {},
        },
        body: JSON.stringify({ output: first, by: ADA }),
      }),
      p.env,
    )
  assertEquals((await send()).status, 401)
  assertEquals((await send(await as(ADA))).status, 200)
  let chosen = await metaOf(store).query('.built.current=true', KERNEL)
  assertEquals(chosen[0].entity.eid, first)
})

// A build's pages (T-124410): every HTML file answers at the address a static
// host gives it, and a page that is not there is the app's own 404.html. The
// files door says which file answered (`FILE`), and @yaks/platform/woven
// `baseOf` where its relative URLs start from.
let site = (written: Record<string, string>) => {
  let b = memoryBucket()
  for (let [path, body] of Object.entries(written)) {
    b.held.set(`ada/cookbook/${path}`, new TextEncoder().encode(body))
  }
  let env = { BLOBS: b.bucket } as unknown as Env
  return async (path: string) => {
    let r = await fileDoor.fileBytes(env, 'eid', 'ada/cookbook', path, '')
    return {
      status: r.status,
      file: r.headers.get(fileDoor.FILE),
      location: r.headers.get('location'),
      type: r.headers.get('content-type') ?? '',
      body: await r.text(),
    }
  }
}
let doc = (text: string) => `<!doctype html><head></head><body>${text}</body>`

test('public page filenames move permanently under either app mount', async () => {
  await using k = await router()
  k.put('ada/cookbook/news.html', doc('News'))
  k.put('ada/garden/guide/index.html', doc('Guide'))
  for (
    let [old, clean] of [
      ['/news.html', '/news'],
      ['/garden/guide/index.html', '/garden/guide/'],
    ]
  ) {
    let suffix = '?lang=en#lead'
    let res = await k.at(old + suffix)
    assertEquals(res.status, 308)
    assertEquals(
      new URL(res.headers.get('location')!, `https://ada.yaks.app${old}`).href,
      `https://ada.yaks.app${clean}${suffix}`,
    )
    let page = await k.at(clean)
    assertEquals(page.status, 200)
    await page.body?.cancel()
  }
})

test('served canonical, Open Graph and language URLs use clean paths', async () => {
  await using k = await router()
  k.put(
    'ada/cookbook/news.html',
    `<!doctype html><head>
    <link rel="canonical" href="https://ada.yaks.app/news.html">
    <link rel="alternate" hreflang="es" href="/news.html?lang=es">
    <meta property="og:url" content="https://ada.yaks.app/news.html">
    </head><body>News</body>`,
  )
  k.put(
    'ada/cookbook/sitemap.xml',
    '<urlset><url><loc>https://ada.yaks.app/news.html</loc></url></urlset>',
  )
  let page = await (await k.at('/news')).text()
  assertStringIncludes(page, 'rel="canonical" href="https://ada.yaks.app/news"')
  assertStringIncludes(page, 'hreflang="es" href="/news?lang=es"')
  assertStringIncludes(
    page,
    'property="og:url" content="https://ada.yaks.app/news"',
  )
  assertStringIncludes(
    await (await k.at('/sitemap.xml')).text(),
    '<loc>https://ada.yaks.app/news</loc>',
  )
})

test('intentional HTML filenames and colliding clean paths keep their own bytes', async () => {
  await using k = await router()
  k.put(
    'ada/cookbook/wrangler.jsonc',
    '{"assets":{"html_redirect_exclude":["/receipt.html"]}}',
  )
  k.put('ada/cookbook/receipt.html', doc('Receipt'))
  k.put('ada/cookbook/news.html', doc('Newsletter'))
  k.put('ada/cookbook/news', 'Existing data')
  for (
    let [path, contents] of [
      ['/receipt.html', 'Receipt'],
      ['/news.html', 'Newsletter'],
      ['/news', 'Existing data'],
    ]
  ) {
    let res = await k.at(path)
    assertEquals(res.status, 200, path)
    assertStringIncludes(await res.text(), contents)
  }
})

// What a path of a build answers: its status, the file that answered, and the
// text of the page. One request a test, which is what keeps each cheap.
let build = () =>
  site({
    'index.html': doc('home'),
    'about.html': doc('about'),
    'docs/index.html': doc('docs'),
    '404.html': doc('lost'),
    'style.css': 'body {}',
  })
let pages: [string, string, [number, string, string]][] = [
  ['/about', 'a page answers without its extension', [
    200,
    'about.html',
    'about',
  ]],
  ['/about.html', 'a page answers at its own file name', [
    200,
    'about.html',
    'about',
  ]],
  ['/docs/', 'a folder answers at its index', [200, 'docs/index.html', 'docs']],
  ['/nowhere/at/all', "a page that is not there is the app's 404", [
    404,
    '404.html',
    'lost',
  ]],
  ['/gone.html', "a page file that is not there is the app's 404", [
    404,
    '404.html',
    'lost',
  ]],
]
for (let [path, name, want] of pages) {
  let page = build()
  test(`a build's pages: ${name}`, async () => {
    let r = await page(path)
    assertEquals([r.status, r.file, r.body.replace(/<[^>]*>/g, '')], want)
  })
}

test('a folder without its slash is sent to it', async () => {
  let r = await build()('/docs')
  assertEquals([r.status, r.location], [307, 'docs/'])
})

test('a file that is not there is no page', async () => {
  let css = await build()('/gone.css')
  assertEquals([css.status, css.file, css.body.includes('lost')], [
    404,
    null,
    false,
  ])
})

test('an app without a 404.html still opens its index at a route', async () => {
  let route = await site({ 'index.html': doc('home') })('/recipes/42')
  assertEquals([route.status, route.file], [200, 'index.html'])
  let looped = await site({ 'index.html': doc('home') })(
    '/recipes/new/recipes/new',
  )
  assertEquals([looped.status, looped.file], [404, null])
})

let assetsOf = () =>
  site({
    'wrangler.jsonc': '{ "assets": { "directory": "./dist" } }',
    'index.html': doc('the source page'),
    'src/main.ts': 'export {}',
    'dist/index.html': doc('the build'),
    'dist/about/index.html': doc('built about'),
    'dist/assets/app.js': 'console.log(1)',
  })

test('assets.directory serves the folder of the app: its pages', async () => {
  let at = assetsOf()
  assertStringIncludes((await at('/about/')).body, 'built about')
})

test('assets.directory serves the folder of the app: its files', async () => {
  let js = await assetsOf()('/assets/app.js')
  assertEquals(js.status, 200)
  assertMatch(js.type, /javascript/)
})

for (const path of ['/src/main.ts', '/dist/index.html', '/wrangler.jsonc']) {
  test(`assets.directory serves nothing beside its folder: ${path}`, async () => {
    let r = await assetsOf()(path)
    assertEquals(r.status, 404)
    assert(!r.body.includes('the source page'))
  })
}

// What the gateway decides inline about a build's page, on its own.
test('a folder sent to its slash keeps the query', () => {
  let r = apps.folderMove('docs/', '?q=1', 'public, no-cache')
  assertEquals([r.status, r.headers.get('location')], [307, 'docs/?q=1'])
})

test('an app marked rooted keeps its pages based at the root', () => {
  let row = (more: object) =>
    appAbout({
      entity: { eid: 'a' },
      app: { slug: 'cookbook', space: 's', version: 1, access: 'public' },
      ...more,
    } as Row)
  assertEquals([row({}).rooted, row({ rooted: {} }).rooted], [false, true])
})

test('only a signed-out page visitor is offered the app badge', () => {
  let operator = 'Ada'
  let space = (tier: 'plus' | null) => ({ tier, operator }) as Space
  let app = { published: null } as unknown as App
  let asked = new Request('https://ada.yaks.app/', {
    headers: { 'x-yak-grant': 'g' },
  })
  let visit = new Request('https://ada.yaks.app/')
  let guest = { person: null, role: null }
  let who = { person: 'p', role: null }
  assertEquals(apps.worn(asked, space(null), app, {}, who), null)
  let signedOut = apps.worn(visit, space(null), app, {}, guest)
  assertEquals([signedOut?.badge, signedOut?.operator], [
    'https://yaks.app/',
    operator,
  ])
  let signedIn = apps.worn(visit, space(null), app, {}, who)
  assertEquals([signedIn?.badge, signedIn?.operator], [null, operator])
  let hidden = apps.worn(
    visit,
    { ...space('plus'), badgeHidden: true },
    app,
    {},
    guest,
  )
  assertEquals([hidden?.badge, hidden?.operator], [null, operator])
})

// A stranger served a published app's sample, or their own store of it, wears
// the bar that keeps it (@yaks/platform/visits `barOf`), beside the badge.
test("a visitor's page wears the bar that keeps what they made", async () => {
  let { tags, hashes } = await pageScript(ASSETS, '/notes/', 1, {
    badge: null,
    bar: { keep: 'https://yaks.app/install?name=notes', says: 'Keep it' },
  })
  assertStringIncludes(
    tags,
    'data-yak-keep="https://yaks.app/install?name=notes" data-yak-keep-says="Keep it"',
  )
  assertEquals(hashes, await Promise.all(woven(tags).map(hashed)))
})

// The badge is a door (T-131901): a published app's opens its own page on
// yaks.app, where a visitor can open it and make their own copy.
test("a published app's badge opens its own page", async () => {
  let space = { tier: null } as unknown as Space
  let shared = {
    published: { name: 'recipes', version: 1, at: '', about: '' },
  } as unknown as App
  let unshared = { published: null } as unknown as App
  assertEquals(
    badgeOf(space, shared, {}),
    'https://yaks.app/apps/recipes',
  )
  assertEquals(badgeOf(space, unshared, {}), 'https://yaks.app/')
  let { tags } = await pageScript(
    ASSETS,
    '/recipes/',
    1,
    { badge: badgeOf(space, shared, {}) },
  )
  assertStringIncludes(tags, 'data-yak-badge="https://yaks.app/apps/recipes"')
})

test('a drawing that fails leaves the app wearing the platform tile', async () => {
  let tile = new Uint8Array([1, 2, 3])
  let asked: string[] = []
  let env = {
    ASSETS: {
      fetch: (req: Request) => {
        asked.push(new URL(req.url).pathname)
        return Promise.resolve(new Response(tile))
      },
    },
  } as unknown as Env
  let r = (await apps.unwritten(
    new Request('https://ada.yaks.app/cookbook/icon.png'),
    env,
    { logo: null } as Space,
    { access: 'public' } as App,
    '/icon.png',
    '/cookbook/',
  ))!
  assertEquals(r.headers.get('content-type'), 'image/png')
  assertEquals(new Uint8Array(await r.arrayBuffer()), tile)
  assertEquals(asked, ['/connector-512.png'])
})

test('a public app is cached for everyone, an open or private one for its readers', () => {
  let rule = (access: string) => apps.keeping({ access } as App)
  assertEquals(rule('public'), 'public, no-cache')
  assertStringIncludes(rule('open'), 'private')
  assertStringIncludes(rule('private'), 'private')
})
