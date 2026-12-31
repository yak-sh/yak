// What a page an app's worker made loads of the release's files is kept by
// the browser for good, as a file page's loads are (T-3170): its fonts,
// pictures and stylesheets move to the release's address, and
// what the worker answers with a validator is answered 304 when held.
import { cleanup, equal, test } from '@yaks/testing'
import { assertMatch } from '@std/assert'
import { digest } from '@yaks/graph/sha256'
import { parseHTML } from 'linkedom'
import { KERNEL } from '@yaks/store/meta'
import { inline } from '@yaks/serving/woven'
import { connector, fresh, type Kernel, seed, unique } from './probe.ts'
import { appWorker, serverSource } from '../../packages/release/testing.ts'

let policy = "default-src 'none'; script-src 'self'; style-src 'self'"
let worker = 'data:text/javascript,' + encodeURIComponent(`export default {
  fetch: async (req, env) => {
    let url = new URL(req.url)
    let mount = req.headers.get('x-yak-mount') ?? '/' + req.headers.get('x-yak-app') + '/'
    let path = '/' + url.pathname.slice(mount.length)
    let text = (body, type) =>
      new Response(body, { headers: { 'content-type': type } })
    if (path == '/made') {
      return text('<link rel="icon" href="icon.svg">' +
        '<link rel="preload" as="font" href="fonts/f.ttf">' +
        '<link rel="stylesheet" href="look.css">' +
        '<link rel="stylesheet" href="private.css">' +
        '<img src="' + new URL('art/p.svg', url).href + '"><img src="drawn.png"><a href="art/p.svg">p</a>',
        'text/html')
    }
    if (path == '/with-policy') {
      let file = await env.FILES.fetch('/with-policy.html')
      let headers = new Headers(file.headers)
      headers.set('content-security-policy', ${JSON.stringify(policy)})
      return new Response(file.body, { status: file.status, headers })
    }
    if (path == '/studio') {
      return text('<base href="' + mount + 'styles/">' +
        '<link rel="stylesheet" href="studio.css">', 'text/html')
    }
    if (path == '/home-page') {
      let icon = new URL(mount + 'icon.svg', url)
      return text('<link rel="icon" href="' + icon.href + '">', 'text/html')
    }
    if (path == '/public-files') {
      return text('<link rel="stylesheet" href="theme/kit.css">' +
        '<link rel="stylesheet" href="owner.css">', 'text/html')
    }
    if (path == '/theme/kit.css') throw new Error('dispatch should not run for this file')
    if (path == '/look.css') {
      return text("@font-face{src:url('fonts/f.ttf')}" +
        '.x{background:url(drawn.png)}', 'text/css')
    }
    if (path == '/private.css') return new Response('.p{}', {
      headers: { 'content-type': 'text/css', 'cache-control': 'private, no-store' },
    })
    if (path.startsWith('/images/')) {
      let access = req.headers.get('cookie')?.includes('photos=allowed')
      if (!access) return new Response('Passcode required', { status: 403 })
      let file = await env.FILES.fetch(path)
      let headers = {
        'content-type': file.headers.get('content-type'),
        'cache-control': 'private, max-age=3600',
      }
      if (path == '/images/dynamic.svg') {
        await file.body?.cancel()
        return new Response('<svg>drawn</svg>', { headers })
      }
      return new Response(file.body, { status: file.status, headers })
    }
    if (path == '/styles/studio.css') return env.FILES.fetch(path)
    if (path.startsWith('/fonts/') || path == '/icon.svg' || path == '/icon.png') {
      return env.FILES.fetch(path)
    }
    if (path == '/drawn.png') {
      return new Response('drawn', {
        headers: { 'content-type': 'image/png', 'cache-control': 'max-age=300' },
      })
    }
    return new Response(null, { status: 404 })
  },
}`)
// A 1×1 picture, as an app's icon.png must decode.
let PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
// yak-raster draws an app's icon.svg at icon.png: here, as that picture.
let k: Kernel = await fresh({
  RASTER: {
    fetch: () =>
      Promise.resolve(
        new Response(Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))),
      ),
  },
  DISPATCH: await appWorker(new URL(worker), (...asked) => k.at(...asked)),
})
cleanup(() => k.stop())

let space = unique('kept')
let { cookie } = await seed(k, [{ slug: space, apps: ['made', 'front'] }])
let agent = connector(k, cookie)
let host = `${space}.yaks.app`
await agent.tool('app_files', {
  space,
  app: 'made',
  files: [
    serverSource,
    { path: 'icon.svg', content: '<svg/>' },
    { path: 'fonts/f.ttf', content: 'font bytes' },
    { path: 'art/p.svg', content: '<svg>art</svg>' },
    { path: 'views.js', content: 'export let view = 1' },
    {
      path: 'with-policy.html',
      content: '<html><head></head><body>' +
        '<script type="module" src="./views.js"></script>' +
        '<script>throw Error("author code")</script></body></html>',
    },
  ],
})
await agent.tool('app_deploy', { space, app: 'made' })
await agent.tool('app_files', {
  space,
  app: 'front',
  files: [
    serverSource,
    { path: 'icon.svg', content: '<svg/>' },
    { path: 'styles/studio.css', content: '.front{}' },
  ],
})
await agent.tool('app_deploy', { space, app: 'front' })
let customHost = `${space}.example`
await agent.tool('app_new', {
  blank: true,
  space,
  slug: 'gated',
  title: 'Gated',
  access: 'private',
})
await agent.tool('app_files', {
  space,
  app: 'gated',
  files: [
    serverSource,
    { path: 'wrangler.jsonc', content: '{"assets":{"public":["theme/"]}}' },
    { path: 'theme/kit.css', content: '.kit{}' },
    { path: 'theme/favicon.svg', content: '<svg>listed icon</svg>' },
    { path: 'owner.css', content: '.owner{}' },
    { path: 'theme/room.js', content: 'export let room = import.meta.url' },
    { path: 'owner.js', content: 'export let owner = import.meta.url' },
    { path: 'icon.png', base64: PNG },
    { path: 'icon.svg', content: '<svg>gated icon</svg>' },
    { path: 'fonts/f.ttf', content: 'gated font' },
    { path: 'images/photo.svg', content: '<svg>photo</svg>' },
    { path: 'images/dynamic.svg', content: '<svg>file</svg>' },
    {
      path: 'styles/studio.css',
      content: "@font-face{src:url('../fonts/f.ttf')}",
    },
  ],
})
await agent.tool('app_deploy', { space, app: 'gated' })
let placed = (await k.dir.space(space))!
let app = (await k.dir.app(placed, 'gated'))!
let front = (await k.dir.app(placed, 'front'))!
await k.dir.apply({
  entities: [{
    entity: { eid: crypto.randomUUID() },
    hostname: { name: customHost, serves: app.eid, stage: 'active' },
  }, { entity: { eid: front.eid }, home: {} }],
}, KERNEL)
let at = (path: string, init: RequestInit = {}) => k.at(host, path, init)
let release = (path: string) =>
  new RegExp(`/made/api/assets/[0-9a-f]{64}/${path}`)

let faviconOf = (html: string) =>
  /<link rel="icon"[^>]+href="([^"]+)"/.exec(html)?.[1] ?? ''

// A page's stylesheets as it links them, read against the page's address.
let stylesOf = (html: string, page = '/') =>
  [...parseHTML(html).document.querySelectorAll('link[rel=stylesheet]')]
    .map((link) => {
      let url = new URL(link.getAttribute('href')!, `https://${host}${page}`)
      return url.pathname + url.search
    })

test("a worker's page names release files by their hashes", async () => {
  let html = await (await at('/made/made')).text()
  assertMatch(faviconOf(html), /^\/made\/_web\/install\/favicon\.png\?v=.+$/)
  assertMatch(
    html,
    new RegExp(`as="font" href="${release('fonts/f.ttf').source}"`),
  )
  assertMatch(html, new RegExp(`<img src="${release('art/p.svg').source}"`))
  equal(stylesOf(html, '/made/made'), ['/made/look.css', '/made/private.css'])
  assertMatch(html, /<img src="drawn.png">/)
  assertMatch(html, /<a href="art\/p.svg">/)
  // And it wears the platform's reporter, as every page does.
  assertMatch(html, /data-yak-version/)
})

test("a worker's policy admits the import map generated for its release files", async () => {
  let page = await at('/made/with-policy')
  equal(page.status, 200)
  let html = await page.text()
  let maps = [...html.matchAll(/<script type="importmap">([^<]+)<\/script>/g)]
  equal(maps.length, 1)
  let body = maps[0][1]
  let view = JSON.parse(body).imports['/made/views.js']
  assertMatch(view, release('views.js'))
  equal((await at(view)).status, 200)
  let csp = page.headers.get('content-security-policy')!.split(', ')[0]
  let header = csp.split('; ').find((value) => value.startsWith('script-src '))
  equal(header?.split(' ').includes((await inline(body)).hash), true)
  equal(
    header?.split(' ').includes(
      (await inline('throw Error("author code")')).hash,
    ),
    false,
  )
  equal(csp.split('; ').filter((value) => !value.startsWith('script-src ')), [
    "default-src 'none'",
    "style-src 'self'",
  ])
})

test('a worker links a release stylesheet relative to its page base', async () => {
  for (let [domain, mount] of [[host, '/gated/'], [customHost, '/']]) {
    let html = () => k.at(domain, mount + 'studio').then((res) => res.text())
    let [url] = stylesOf(await html())
    assertMatch(
      url,
      new RegExp(`^${mount}api/assets/[a-f0-9]{64}/styles/studio\\.css$`),
    )
    let file = await k.at(domain, url)
    equal(file.status, 200)
    equal(
      file.headers.get('cache-control'),
      'private, max-age=31536000, immutable',
    )
    let css = await file.text()
    let font = new URL(
      css.match(/url\('([^']+)'\)/)![1],
      'https://' + domain + url,
    )
    assertMatch(
      font.pathname,
      new RegExp(`^${mount}api/assets/[a-f0-9]{64}/fonts/f\\.ttf$`),
    )
    let bytes = await k.at(domain, font.pathname)
    equal(await bytes.text(), 'gated font')
    equal(
      bytes.headers.get('cache-control'),
      'private, max-age=31536000, immutable',
    )
    equal(stylesOf(await html()), [url])
  }
})

test('a worker-served release icon at its bare address leads to its fingerprint', async () => {
  let icon = await at('/made/icon.svg', {
    headers: { 'sec-fetch-dest': 'image' },
  })
  equal(icon.status, 307)
  let location = icon.headers.get('location')!
  assertMatch(location, release('icon.svg'))
  let named = await at(location)
  equal(await named.text(), '<svg/>')
  equal(
    named.headers.get('cache-control'),
    'public, max-age=31536000, immutable',
  )
})

test("a home app's mounted icon and stylesheet lead to their fingerprints", async () => {
  for (
    let [path, dest, body] of [
      ['icon.svg', 'image', '<svg/>'],
      ['styles/studio.css', 'style', '.front{}'],
    ]
  ) {
    let alias = await at('/front/' + path, {
      headers: { 'sec-fetch-dest': dest },
    })
    equal(alias.status, 307)
    let location = alias.headers.get('location')!
    assertMatch(location, /^\/api\/assets\/[a-f0-9]{64}\//)
    equal(await (await at(location)).text(), body)
  }
})

test('the home worker links from the root at both of its page addresses', async () => {
  let icons = []
  for (let path of ['/home-page', '/front/home-page']) {
    let page = await at(path)
    equal(page.status, 200)
    let icon = faviconOf(await page.text())
    assertMatch(icon, /^\/_web\/install\/favicon\.png\?v=.+$/)
    icons.push(icon)
  }
  equal(icons[0], icons[1])
  let favicon = await at(icons[0])
  equal([favicon.status, favicon.headers.get('content-type')], [
    200,
    'image/png',
  ])
  await favicon.body?.cancel()
})

test('a private release serves its public assets without dispatching', async () => {
  for (let domain of [host, customHost]) {
    let mount = domain == host ? '/gated/' : '/'
    let get = (path: string, init?: RequestInit) => k.at(domain, path, init)
    let html = await (await get(mount + 'public-files')).text()
    let [kit, owner] = stylesOf(html)
    assertMatch(kit, /\/api\/assets\/[a-f0-9]{64}\//)
    equal((await get(mount + 'theme/kit.css')).headers.get('location'), kit)
    let css = await get(kit)
    equal(await css.text(), '.kit{}')
    equal(
      css.headers.get('cache-control'),
      'private, max-age=31536000, immutable',
    )
    equal((await get(kit, { method: 'HEAD' })).status, 200)
    let refused = await get(owner)
    equal(refused.status, 401)
    equal(
      (await refused.json()).error.message,
      'this app is private: its worker answered 404 for /owner.css, and ' +
        'assets.public in its Wrangler config does not list it',
    )
    // A module that resolves paths as it runs keeps its release's address,
    // where a public one is anyone's too.
    let release = app.source!.slice(app.source!.lastIndexOf('/') + 1)
    let at = (path: string) => get(`${mount}api/assets/${release}/${path}`)
    let module = await at('theme/room.js')
    equal([module.status, await module.text()], [
      200,
      'export let room = import.meta.url',
    ])
    equal((await at('owner.js')).status, 401)
    if (domain == host) {
      equal(
        await (await get(owner, { headers: { cookie } })).text(),
        '.owner{}',
      )
      equal(await (await get(kit, { headers: { cookie } })).text(), '.kit{}')
    }
  }
})

test('a file the worker passes at its bare address leads to its fingerprint', async () => {
  for (
    let [path, dest, body] of [
      ['views.js', 'script', 'export let view = 1'],
      ['art/p.svg', 'image', '<svg>art</svg>'],
    ]
  ) {
    let asset = await at('/made/' + path, {
      headers: { 'sec-fetch-dest': dest },
    })
    equal(asset.status, 307)
    let location = asset.headers.get('location')!
    assertMatch(location, release(path))
    let named = await at(location)
    equal(await named.text(), body)
    equal(
      named.headers.get('cache-control'),
      'public, max-age=31536000, immutable',
    )
  }
})

test("a worker's stylesheet names the release's fonts by their hashes", async () => {
  let css = await at('/made/look.css')
  let sheet = await css.text()
  assertMatch(sheet, new RegExp(`url\\('${release('fonts/f.ttf').source}'\\)`))
  assertMatch(sheet, /url\(drawn\.png\)/)
  let again = await at('/made/look.css', {
    headers: { 'if-none-match': css.headers.get('etag')! },
  })
  equal(again.status, 304)
})

test('a release file is kept for good, publicly for a public app', async () => {
  let html = await (await at('/made/made')).text()
  let font = await at(html.match(release('fonts/f.ttf'))![0])
  equal(await font.text(), 'font bytes')
  equal(
    font.headers.get('cache-control'),
    'public, max-age=31536000, immutable',
  )
})

test('a file the worker hands on at its own address answers 304 when it is held', async () => {
  let font = await at('/made/fonts/f.ttf')
  equal(
    font.headers.get('cache-control'),
    'private, max-age=60, must-revalidate',
  )
  equal(await font.text(), 'font bytes')
  let held = await at('/made/fonts/f.ttf', {
    headers: { 'if-none-match': font.headers.get('etag')! },
  })
  equal(held.status, 304)
  equal(held.headers.get('cache-control'), font.headers.get('cache-control'))
  equal(await held.text(), '')
})

test('a file a page loads at an address the browser asks again is reported, once', async () => {
  let before = k.reported.length
  let load = () =>
    at('/made/drawn.png', { headers: { 'sec-fetch-dest': 'image' } })
  equal(await (await load()).text(), 'drawn')
  equal(await (await load()).text(), 'drawn')
  // Fetched by the page's own script, it is the page's data, not a load.
  await (await at('/made/fonts/f.ttf')).text()
  await k.flushReports()
  let paths = k.reported.slice(before).filter((row) => row.error)
    .map((row) => (row.error as { tags: Record<string, string> }).tags.path)
  equal(paths, ['/made/drawn.png'])
})

test('a page asked for as a picture is not reported as a file a page loads', async () => {
  let before = k.reported.length
  let page = await at('/made/made', { headers: { 'sec-fetch-dest': 'image' } })
  equal(page.status, 200)
  assertMatch(page.headers.get('content-type')!, /^text\/html/)
  await page.text()
  await k.flushReports()
  equal(k.reported.slice(before).filter((row) => row.error), [])
})

// A private app's artwork is available only to its readers (T-10413).
test("a private app's worker does not hand its icon to a stranger", async () => {
  let image = { headers: { 'sec-fetch-dest': 'image' } }
  for (let asked of ['/gated/icon.png', '/gated/icon.png?v=old']) {
    let response = await at(asked, image)
    equal(response.status, 404)
    await response.body?.cancel()
  }
})

test('a worker handing over its icon.svg drawn hands it at the address a browser keeps', async () => {
  let image = { headers: { 'sec-fetch-dest': 'image' } }
  let moved = await at('/made/icon.png', image)
  equal(moved.status, 307)
  let icon = await at(moved.headers.get('location')!, image)
  equal(icon.headers.get('content-type'), 'image/png')
  equal(
    icon.headers.get('cache-control'),
    'public, max-age=31536000, immutable',
  )
})

test("a private app's worker hands a stranger its release's file, kept privately", async () => {
  let html = await (await at('/gated/made')).text()
  let url = html.match(/\/gated\/api\/assets\/[0-9a-f]{64}\/fonts\/f\.ttf/)![0]
  let font = await at(url)
  equal(await font.text(), 'gated font')
  equal(
    font.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )
  let held = await at(url, {
    headers: { 'if-none-match': font.headers.get('etag')! },
  })
  equal(held.status, 304)
})

test("a private app's worker hands a stranger its icon at its own address", async () => {
  let sha = await digest('<svg>gated icon</svg>')
  let icon = await at(`/gated/api/assets/${sha}/icon.svg`, {
    headers: { 'sec-fetch-dest': 'image' },
  })
  equal(icon.status, 200)
  equal(await icon.text(), '<svg>gated icon</svg>')
  let own = await at('/gated/icon.svg')
  equal([own.status, await own.text()], [200, '<svg>gated icon</svg>'])
  equal(own.headers.get('cache-control'), 'private, no-store')
})

test("a private app's listed icon loads for a stranger at its path", async () => {
  let asked = await at('/gated/theme/favicon.svg', {
    headers: { 'sec-fetch-dest': 'image' },
  })
  equal(asked.status, 307)
  await asked.body?.cancel()
  let icon = await at(asked.headers.get('location')!)
  equal([icon.status, await icon.text()], [200, '<svg>listed icon</svg>'])
})

test('a passcode-gated worker can replace headers and still serve fingerprinted images', async () => {
  let headers = { 'sec-fetch-dest': 'image', cookie: 'photos=allowed' }
  let path = '/images/photo.svg'
  let sha = await digest('<svg>photo</svg>')
  let url = `/gated/api/assets/${sha}${path}`
  let moved = await at('/gated' + path, { headers })
  equal([moved.status, moved.headers.get('location')], [307, url])
  let named = await at(url, { headers })
  equal(
    named.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )
  equal(await named.text(), '<svg>photo</svg>')
  let range = await at(url, { headers: { ...headers, range: 'bytes=5-9' } })
  equal([range.status, await range.text()], [206, 'photo'])
  for (let asked of ['/gated' + path, url]) {
    let denied = await at(asked)
    equal([denied.status, await denied.text()], [403, 'Passcode required'])
  }
  let dynamic = await at('/gated/images/dynamic.svg', { headers })
  equal([dynamic.status, await dynamic.text()], [200, '<svg>drawn</svg>'])
})

test("a private app's icon stays its people's where no worker hands it out", async () => {
  let icon = '<svg>kept icon</svg>'
  let shut = async (slug: string, files: object[]) => {
    await agent.tool('app_new', {
      blank: true,
      space,
      slug,
      title: slug,
      access: 'private',
    })
    await agent.tool('app_files', { space, app: slug, files })
    await agent.tool('app_deploy', { space, app: slug })
  }
  // One app has no worker; the other's worker serves only the root's icon.
  await shut('bare', [{ path: 'icon.svg', content: icon }])
  await shut('picky', [serverSource, {
    path: 'hidden/icon.svg',
    content: icon,
  }])
  let sha = await digest(icon)
  let status = async (path: string, headers: Record<string, string> = {}) => {
    let response = await at(path, {
      headers: { 'sec-fetch-dest': 'image', ...headers },
    })
    await response.body?.cancel()
    return response.status
  }
  // At its path, a refused icon is nothing there, not a sign-in page.
  for (let path of ['/bare/icon.svg', '/picky/hidden/icon.svg']) {
    equal(await status(path), 404)
  }
  for (
    let path of [
      `/bare/api/assets/${sha}/icon.svg`,
      `/picky/api/assets/${sha}/hidden/icon.svg`,
    ]
  ) {
    equal(await status(path), 401)
    // The address names a file: its owner is given it.
    equal(await status(path, { cookie }), 200)
  }
})
