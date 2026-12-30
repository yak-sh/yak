// yaks.app's own pages as Site keeps them (site.ts `HOME`): the home app in
// the platform's own space answers them, woven and tagged with the app so a
// release of it purges them, and the Worker's own file answers a page the app
// has none of.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import type { Env } from './env.ts'
import { readAsset } from './testing.ts'
import { assets } from '../../packages/workerd/testing.ts'
import { declared } from './testing.ts'
import { directory, fetch as directoryDoor } from './directory.ts'
import { APEX, listingAt } from '@yaks/serving/kept'
import { signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS as OWNS, as } from '../../packages/identity/testing.ts'
import { fetch as siteFetch, forward, homeTarget, pencil } from './site.ts'
import { answer } from './apex.ts'
import { edged, fetch as appsFetch } from './apps.ts'
import { unfound } from '@yaks/serving/asset-url'
import { aim } from '@yaks/platform/routes'
import { ACCOUNT_SIDECAR_FOLD } from '@yaks/platform/names'
import { FEEDBACK_PILL } from '@yaks/identity/skins'
import { FUNNEL } from '@yaks/visits/view-point'
import { dataset } from '../../packages/cloudflare/testing.ts'
import { releasesPrefix } from '@yaks/blob/file-root'
import { releaseFiles } from '../../packages/release/testing.ts'

// A page, of the drawing `drawn` where one is given (drawing.ts).
let html = (body: string, drawn?: string) =>
  `<!doctype html><html><head>${
    drawn ? `<meta name="yak-drawing" content="${drawn}">` : ''
  }<link rel="stylesheet" href="style.css"></head><body>${body}</body></html>`

// The deploy's own files: a page of the site as the Worker drew it, of the
// drawing `drawn`, anything else (the woven scripts) from public/.
let disk = assets(readAsset)
let deploy = (drawn?: string) =>
  ({
    fetch: (req: Request) => {
      let path = new URL(req.url).pathname
      return ['/', '/pricing', '/help'].includes(path)
        ? Promise.resolve(
          new Response(html(`the Worker's ${path}`, drawn), {
            headers: { 'content-type': 'text/html' },
          }),
        )
        : disk.fetch(req)
    },
  }) as unknown as Env['ASSETS']

// A platform deployed with `ASSETS`, with the home app holding `files` where
// `files` is given.
let site = async (files?: Record<string, string>, ASSETS = deploy()) => {
  let scenario = platform({ ASSETS })
  let { env } = scenario
  let dir = directory({ fetch: (r: Request) => directoryDoor(r, env) })
  if (files) {
    // The directory's first write seeds the platform's own space.
    await dir.apply({ entities: [{ entity: { eid: ADA }, person: {} }] }, OWNS)
    let space = (await dir.space('yak'))!
    // Ada owns the platform's own space, so she may write its home app.
    await dir.apply({
      entities: [{
        entity: { eid: '$seat' },
        member: { space: space.eid, person: ADA, role: 'owner' },
      }, {
        entity: { eid: '$app' },
        doc: { title: 'yaks.app' },
        app: {
          slug: 'home',
          space: space.eid,
          version: 1,
          access: 'public',
          store: 'yak/home.aaa111',
        },
      }],
    }, OWNS)
    let app = (await dir.app(space, 'home'))!
    await dir.stamp({
      entities: [{ entity: { eid: app.eid }, app: { worker: '' } }],
    }, OWNS)
    await declared(env, space, app)
    for (let [path, text] of Object.entries(files)) {
      scenario.files.held.set(
        `yak/home/${path}`,
        new TextEncoder().encode(text),
      )
    }
  }
  return Object.assign(async (path: string) => {
    let got = await siteFetch(new Request(listingAt('yaks.app', path)), env)
    return {
      status: got.status,
      tags: got.headers.get('cache-tag') ?? '',
      kept: got.headers.get('cache-control') ?? '',
      headers: got.headers,
      text: await got.text(),
    }
  }, { env, dir })
}

let manifestFile = await Deno.readTextFile(
  new URL('../../apps/home/manifest.webmanifest', import.meta.url),
)

let home = await site({
  'wrangler.jsonc': await Deno.readTextFile(
    new URL('../../apps/home/wrangler.jsonc', import.meta.url),
  ),
  'manifest.webmanifest': manifestFile,
  'index.html': html('<h1>the app says hello</h1>'),
  'pricing.html': html('<h1>the app prices</h1>'),
})
let [front, pricing, help, manifest] = await Promise.all(
  ['/', '/pricing', '/help', '/manifest.webmanifest'].map(home),
)

test("the apex's pages are the home app's, kept and purged with it", () => {
  assertStringIncludes(front.text, 'the app says hello')
  assertStringIncludes(pricing.text, 'the app prices')
  for (let page of [front, pricing]) {
    assertEquals(page.status, 200)
    let tags = page.tags.split(',')
    assert(tags.includes('site'), page.tags)
    assert(tags.some((t) => t.startsWith('app:')), page.tags)
    assertEquals(page.kept, APEX)
    assertEquals(
      page.headers.get('link'),
      '<https://yaks.app/style.css>; rel=preload; as=style',
    )
    // What passes between the gateway and Site, and the browser's own
    // reports, which the apex's report door does not take.
    for (
      let name of [
        'x-yak-keep',
        'x-yak-seen',
        'x-yak-directory-copy',
        'nel',
        'reporting-endpoints',
      ]
    ) {
      assertEquals(page.headers.get(name), null, name)
    }
  }
})

test('the apex pages name one brand icon each for the tab and home screen', async () => {
  for (let page of [front, pricing, help]) {
    let { document } = parseHTML(page.text)
    for (
      let [rel, href] of [
        ['icon', 'https://yaks.app/favicon-32.png'],
        ['apple-touch-icon', 'https://yaks.app/apple-touch-icon.png'],
      ]
    ) {
      let links = [...document.querySelectorAll(`link[rel~="${rel}"]`)]
      assertEquals(links.map((link) => link.getAttribute('href')), [href])
      let file = await home.env.ASSETS.fetch(new Request(href))
      assertEquals(file.headers.get('content-type'), 'image/png')
      await file.body?.cancel()
    }
  }
  let { document } = parseHTML(front.text)
  assertEquals(
    [...document.querySelectorAll('link[rel="manifest"]')].map((link) =>
      link.getAttribute('href')
    ),
    ['/manifest.webmanifest'],
  )
  assertEquals(manifest.status, 200)
  let icons = JSON.parse(manifest.text).icons as { src: string }[]
  assertEquals(icons.map((i) => i.src), [
    '/icon-512.png',
    '/icon-192.png',
    '/install-icons/icon-maskable.png',
  ])
  assert(manifest.tags.includes('app:'), manifest.tags)
})

test("the home app's page wears the platform's reporter once, posting to the apex", () => {
  let reporters = front.text.match(/data-yak-at="[^"]*"[^>]*>/g) ?? []
  let at = reporters.map((tag) => tag.match(/data-yak-at="([^"]*)"/)![1])
  // The error buffer and opening observer run before the deferred reporter.
  assert(at.length > 0, front.text)
  assert(at.every((a) => a == '/'), at.join(' '))
  let reports = front.text.match(/<script src="[^"]*report\.js"[^>]*>/g) ?? []
  assertEquals(reports.length, 1)
  let [report] = reports
  assert(report)
  assertStringIncludes(report, ' async')
  assert(
    front.text.indexOf('yaks.early-report') < front.text.indexOf(report),
  )
  let openers = front.text.match(/<script\b[^>]*data-yak-open="[^"]+"/g)
  assertEquals(openers?.length, 1)
  assertStringIncludes(openers![0], 'data-yak-open="/api/interaction?open=1"')
})

let linking = await site({
  'wrangler.jsonc': '{}',
  'index.html': html(
    '<ul><li><a href="/blog">Blog</a></li><li><a href="/help">Help</a></li></ul>',
  ),
  'pricing.html': html('<ul><li><a href="/blog">Blog</a></li></ul>'),
})

test('site pages link to the blog only while the home app publishes one', async () => {
  let read = () => Promise.all(['/', '/pricing'].map(linking))
  for (let page of await read()) {
    assertEquals(page.status, 200)
    assert(!page.text.includes('href="/blog"'), page.text)
  }
  let { dir } = linking
  let app = (await dir.app((await dir.space('yak'))!, 'home'))!
  await dir.stamp({
    entities: [{
      entity: { eid: app.eid },
      publishing: { paths: '["blog","blog/first"]' },
    }],
  }, OWNS)
  for (let page of await read()) {
    assertStringIncludes(page.text, 'href="/blog"')
    assert(page.tags.includes(`app:${app.eid}`), page.tags)
  }
})

test("a page the home app has none of is the Worker's own", () => {
  assertEquals(help.status, 200)
  assertStringIncludes(help.text, "the Worker's /help")
  assert(!help.tags.includes('app:'), help.tags)
})

// The browser's own reports go to the app's door at the address it asked,
// which for a domain carried to the app is the domain's.
let carried = await edged(
  aim(
    new Request('https://her.com/'),
    'her.com',
    (await homeTarget(home.dir))!,
    home.env,
  ),
  home.env,
)
let carriedText = await carried.text()

test("an app at a domain's root names its report door at that domain", () => {
  assertEquals(
    carried.headers.get('reporting-endpoints'),
    'yak="https://her.com/api/report"',
  )
  assertStringIncludes(carriedText, 'href="/_web/install/favicon.png?v=')
  assertStringIncludes(
    carriedText,
    'href="/_web/install/apple-touch-icon.png?v=',
  )
})

// The same app at its space's address, its page based at yaks.app
// (site/mod.ts `based`).
let based = await site({
  'wrangler.jsonc': await Deno.readTextFile(
    new URL('../../apps/home/wrangler.jsonc', import.meta.url),
  ),
  'index.html': html('<h1>based</h1>').replace(
    '<head>',
    '<head><base href="https://yaks.app/">',
  ),
})
let alias = await (await edged(
  new Request('https://yak.yaks.app/home/'),
  based.env,
)).text()

test("a page based at another origin names its install files at the app's own", () => {
  assertStringIncludes(alias, '<h1>based</h1>')
  assertStringIncludes(
    alias,
    'href="https://yak.yaks.app/home/_web/install/manifest.webmanifest"',
  )
  assertStringIncludes(
    alias,
    'href="https://yak.yaks.app/home/_web/install/favicon.png?v=',
  )
})

test("a home page at the app's own address counts its visit and its clicks", async () => {
  let views = dataset()
  let env = { ...based.env, VIEWS: views } as unknown as Env
  let { document } = parseHTML(alias)
  let href = 'https://yak.yaks.app/home/'
  let sent: [string, string][] = []
  let click: (e: unknown) => void = () => {}
  new Function(
    'addEventListener',
    'navigator',
    'fetch',
    'location',
    'document',
    await Deno.readTextFile(new URL('./public/cta.js', import.meta.url)),
  )(
    (_: string, fn: typeof click) => click = fn,
    { sendBeacon: (to: string, body: string) => !!sent.push([to, body]) },
    fetch,
    { pathname: '/home/', href },
    document,
  )
  click({ target: { closest: () => ({ dataset: { cta: 'start' } }) } })
  assertEquals(sent, [
    [`${href}api/loaded`, '/home/'],
    [`${href}api/click`, 'start'],
  ])
  let post = async (
    to: string,
    body: string,
    headers: Record<string, string>,
  ) => {
    let got = await appsFetch(
      new Request(to, {
        method: 'POST',
        body,
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
          referer: href,
          ...headers,
        },
      }),
      env,
    )
    assertEquals(got.status, 204)
  }
  let steps = () =>
    views.points.splice(0).filter((p) => p.indexes?.[0] == FUNNEL)
      .map((p) => [1, 5, 7, 8].map((i) => p.blobs![i]))
  let counted = [
    ['home_loaded', 'browser', '', 'ask'],
    ['click', 'browser', 'start', 'ask'],
  ]
  // A browser that says the site, and one that says only its origin.
  for (
    let from of [
      { 'sec-fetch-site': 'same-origin' },
      { origin: 'https://yak.yaks.app' },
    ] as Record<string, string>[]
  ) {
    for (let [to, body] of sent) await post(to, body, from)
    assertEquals(steps(), counted)
  }
  await post(`${href}api/loaded`, '/home/churches', {
    'sec-fetch-site': 'same-origin',
  })
  assertEquals(steps(), [['home_loaded', 'browser', '', 'church']])
  // Another site's page counts nothing.
  for (let [to, body] of sent) {
    await post(to, body, { 'sec-fetch-site': 'cross-site' })
  }
  assertEquals(steps(), [])
})

// A visit to the apex as the gateway forwards it, by whoever `cookie` signs in.
let visit = async (path: string, cookie?: string) => {
  let got = await forward(
    new Request(
      `https://yaks.app${path}`,
      cookie ? { headers: { cookie } } : {},
    ),
    home.env,
    path,
  )
  return {
    kept: got.headers.get('cache-control') ?? '',
    tags: got.headers.get('cache-tag'),
    text: await got.text(),
  }
}
let reader = crypto.randomUUID()
await home.dir.apply({
  entities: [{
    entity: { eid: reader },
    person: {},
    desk_sidecar: { tucked: true, at: 1 },
  }],
}, OWNS)
let owner = await as(ADA), outsider = await as(reader)
let [mine, myPricing, strangers, outsiders] = await Promise.all([
  visit('/', owner),
  visit('/pricing', owner),
  visit('/'),
  visit('/', outsider),
])
let penciled = (cookie?: string) =>
  pencil(
    new Request('https://yaks.app/login/who', {
      headers: cookie ? { cookie } : {},
    }),
    home.env,
  )
let [myPencil, outsidersPencil, strangersPencil] = await Promise.all([
  penciled(owner),
  penciled(outsider),
  penciled(),
])

test("the home app's pages at the apex are the page everyone is, its writers' too", () => {
  for (let page of [mine, myPricing, strangers, outsiders]) {
    assert(!page.text.includes('data-yak-edit='), page.text)
    assert(!page.text.includes('data-sidecar-person='), page.text)
    assertStringIncludes(page.kept, 'public')
  }
  for (let page of [mine, strangers, outsiders]) {
    assertStringIncludes(page.text, 'the app says hello')
  }
  assertStringIncludes(myPricing.text, 'the app prices')
})

test('a member who may write the home app is answered its pencil, whose doors are its own api', () => {
  assertStringIncludes(myPencil?.['data-yak-edit'] ?? '', '?app=home')
  // Its doors are the app's own `api/`, which the apex's `/api/` is not.
  assertEquals(myPencil?.['data-yak-api'], '/home/')
  assertEquals(myPencil?.['data-yak-at'], '/')
  assertEquals(strangersPencil, null)
})

test('a signed-in reader gets the saved fold with the home app’s feedback pill', () => {
  assertEquals(outsidersPencil?.['data-yak-sidecar'], FEEDBACK_PILL)
  assertEquals(outsidersPencil?.['data-yak-edit'], undefined)
  assertEquals(outsidersPencil?.['data-sidecar-person'], reader)
  assertEquals(outsidersPencil?.['data-sidecar-fold'], 'true')
  assertEquals(outsidersPencil?.['data-sidecar-save'], ACCOUNT_SIDECAR_FOLD)
})

// A release check from a tab left open on yaks.app, by a browser with no
// cookie yet (public/release.js, at the tag's `data-yak-api`).
let checked = await answer(
  new Request('https://yaks.app/home/api/release?version=1'),
  home.env,
)

test("an open tab of the apex asks the home app's own api of its releases, which leaves a stranger a stranger", async () => {
  assertStringIncludes(strangers.text, 'data-yak-api="/home/"')
  assertEquals(checked.status, 200)
  assertEquals(await checked.json(), { version: 1 })
  assertEquals(checked.headers.get('set-cookie'), null)
})

// A module of the app's own `api/`, at the apex and at the app's address.
let door = 'api/storage.js'
let [atApex, atApp] = await Promise.all([
  answer(
    new Request(`https://yaks.app/home/${door}`, {
      headers: { cookie: owner },
    }),
    home.env,
  ),
  appsFetch(new Request(`https://yak.yaks.app/home/${door}`), home.env),
].map(async (got) => {
  let res = await got
  return { status: res.status, text: await res.text() }
}))

test("the pencil's doors at the apex are the home app's own", () => {
  assertEquals(atApex.status, 200)
  assertEquals(atApex, atApp)
})

let none = await site()
let before = await Promise.all(['/', '/pricing'].map(none))

test("before the home app is there, every page is the Worker's own, kept", () => {
  for (let [i, path] of ['/', '/pricing'].entries()) {
    assertEquals(before[i].status, 200)
    assertStringIncludes(before[i].text, `the Worker's ${path}`)
    assertEquals(before[i].tags, 'site')
  }
})

test("before the home app is there, the Worker's own manifest answers too", async () => {
  let page = await none('/manifest.webmanifest')
  assertEquals(page.status, 200)
  assertEquals(
    page.headers.get('content-type')?.split(';')[0],
    'application/manifest+json',
  )
  assertEquals(page.text, manifestFile)
})

// A deployed one: where no deploy is known, nothing is kept.
let deployed = await site()
deployed.env.CF_VERSION_METADATA = { id: 'v1' } as Env['CF_VERSION_METADATA']
let guides = await Promise.all(['/docs', '/docs/code'].map(deployed))

test('a page of the documentation is kept with no tag a directory write purges', () => {
  for (let page of guides) {
    assertEquals(page.status, 200)
    assertEquals(page.tags, '')
    assertStringIncludes(page.kept, 'stale-while-revalidate')
  }
})

// The app's own files, as `yak admin push apps/home` sends them.
let dir = new URL('../../apps/home/', import.meta.url)
let held = [...Deno.readDirSync(dir)].map((e) => e.name)
let missing = await unfound(
  held,
  (path) => Deno.readTextFile(new URL(path, dir)).catch(() => null),
)

test("the home app's pages load nothing its release lacks: the site's files are yaks.app's", () => {
  assertEquals(missing, [])
})

test('the released games page loads its assets from the apex deployment', async () => {
  let poster = '/home-play/mossvale.webp'
  let page = html(
    `<h1>Released games</h1><img src="${poster}">`,
    'games',
  ).replace(
    '<link rel="stylesheet" href="style.css">',
    `<base href="https://yaks.app/">` +
      `<link rel="preload" as="image" href="${poster}">` +
      '<link rel="stylesheet" href="_home.css">' +
      '<script type="module" src="away.js"></script>',
  )
  let files = new Map([
    [poster, 'poster bytes'],
    ['/_home.css', 'body {}'],
    ['/away.js', 'export {}'],
  ])
  let games = await site(
    {},
    {
      fetch: (req: Request) => {
        let path = new URL(req.url).pathname
        if (path == '/games') {
          return Promise.resolve(
            new Response(page.replace('Released games', 'Built-in games'), {
              headers: { 'content-type': 'text/html' },
            }),
          )
        }
        return Promise.resolve(
          files.has(path)
            ? new Response(files.get(path))
            : new Response(null, { status: 404 }),
        )
      },
    } as Env['ASSETS'],
  )
  let space = (await games.dir.space('yak'))!
  let app = (await games.dir.app(space, 'home'))!
  let source = releasesPrefix(space, app) + crypto.randomUUID()
  let next = { ...app, source, version: 2 }
  await releaseFiles(games.env, source, { 'games.html': page })
  await declared(games.env, space, next)
  await games.dir.stamp({
    entities: [{
      entity: { eid: app.eid },
      app: {
        source,
        version: next.version,
      },
    }],
  }, OWNS)

  let got = await games('/games')
  assertEquals(got.status, 200)
  assertStringIncludes(got.text, 'Released games')
  assertEquals(
    got.headers.get('link'),
    '<https://yaks.app/_home.css>; rel=preload; as=style',
  )
  let { document } = parseHTML(got.text)
  for (
    let [selector, attr, path] of [
      ['link[rel="preload"][as="image"]', 'href', poster],
      ['img', 'src', poster],
      ['link[rel="stylesheet"]', 'href', '/_home.css'],
      [
        'script[type="module"][src$="/away.js"], script[src="away.js"]',
        'src',
        '/away.js',
      ],
    ]
  ) {
    let ref = document.querySelector(selector)?.getAttribute(attr)
    assert(ref, selector)
    let url = new URL(ref, 'https://yaks.app/games')
    assertEquals(url.pathname, path)
    let asset = await answer(new Request(url), games.env)
    assertEquals(asset.status, 200)
    assertEquals(await asset.text(), files.get(path))
  }
})

// A deploy drawn as `b`, and the home app's release a page of each drawing.
let drawn = await site({
  'wrangler.jsonc': await Deno.readTextFile(
    new URL('../../apps/home/wrangler.jsonc', import.meta.url),
  ),
  'index.html': html('<h1>the app from before</h1>', 'a'),
  'pricing.html': html('<h1>the old pricing page</h1>', 'a'),
  'help.html': html('<h1>the app helps</h1>', 'b'),
}, deploy('b'))
let [older, oldPricing, same] = await Promise.all(
  ['/', '/pricing', '/help'].map(drawn),
)

test("the deploy's compatible pages are kept and purged when the home app releases", () => {
  assertStringIncludes(older.text, "the Worker's /")
  assertStringIncludes(oldPricing.text, "the Worker's /pricing")
  assertStringIncludes(same.text, 'the app helps')
  assert(same.tags.includes('app:'), same.tags)
  for (let page of [older, oldPricing]) {
    assertStringIncludes(page.kept, 'public')
    assertEquals(page.tags, same.tags)
  }
})
