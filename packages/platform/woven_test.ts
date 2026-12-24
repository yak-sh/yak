// The page transforms an app's HTML gets on its way out, as pure text: the
// `<base>` that makes an installed copy's relative URLs resolve, the tags
// that make it installable at all — the icon, the manifest link, the chrome
// colour, the two Apple words — and the manifest generated for an app that
// wrote none (T-34493, T-33055). yaks.app's serving half — which bytes
// answer `icon.png` and `manifest.webmanifest` — is workers/yak
// serving_test.ts.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  based,
  manifesting,
  paintedColors,
  pinned,
  type Theme,
} from './woven.ts'

let ICON = '<link rel="apple-touch-icon" href="/cookbook/icon.png">'
let MANIFEST = '<link rel="manifest" href="/cookbook/manifest.webmanifest" ' +
  'crossorigin="use-credentials" data-yak-manifest>'
let CAPABLE = '<meta name="apple-mobile-web-app-capable" content="yes">'
let MOBILE = '<meta name="mobile-web-app-capable" content="yes">'
let STATUS_BAR =
  '<meta name="apple-mobile-web-app-status-bar-style" content="default">'
let MANAGED_META = '<meta data-yak-theme-color>'

let page = (head: string) => `<!doctype html><html><head>${head}</head><body>`

let app = (title: string, theme: Theme | null = null) => ({
  slug: 'cookbook',
  title,
  theme,
})

test('a page with none of the five tags is given all of them, in its head', () => {
  let out = pinned(
    '/cookbook/',
    page('<title>Cookbook</title>'),
    app('Cookbook'),
  )
  assert(out.includes(ICON), out)
  assert(out.includes(MANIFEST), out)
  assert(out.includes(MANAGED_META), out)
  assert(out.includes(CAPABLE), out)
  assert(out.includes(MOBILE), out)
  assert(out.includes(STATUS_BAR), out)
  // Inside the head, where the parser reads them.
  assert(out.indexOf(ICON) < out.indexOf('</head>'), out)
})

test('a page that declares one is given only the other four', () => {
  let mine = '<link rel="apple-touch-icon" href="logo.png">'
  let one = pinned('/cookbook/', page(mine), app('Cookbook'))
  assert(one.includes(mine), one)
  assert(!one.includes(ICON), one)
  assert(one.includes(MANIFEST), one)
  assert(one.includes(MANAGED_META), one)

  let theirs = '<link rel=manifest href="app.webmanifest" crossorigin>'
  let two = pinned('/cookbook/', page(theirs), app('Cookbook'))
  assert(two.includes(theirs), two)
  assert(!two.includes(MANIFEST), two)
  assert(two.includes(ICON), two)
})

test('a page naming its own theme-color or Apple tags keeps them, untouched', () => {
  let mine = '<meta name="theme-color" content="#1b3a2f">'
  let out = pinned('/cookbook/', page(mine), app('Cookbook'))
  assert(out.includes(mine), out)
  assert(!out.includes(MANAGED_META), out)
  // Every other tag still lands — one answer per question, decided alone.
  assert(out.includes(ICON), out)
  assert(out.includes(CAPABLE), out)
  assert(out.includes(STATUS_BAR), out)

  let apple = '<meta name="apple-mobile-web-app-capable" content="yes">' +
    '<meta name="apple-mobile-web-app-status-bar-style" content="black">'
  let two = pinned('/cookbook/', page(apple), app('Cookbook'))
  assert(two.includes('status-bar-style" content="black"'), two)
  assert(!two.includes(STATUS_BAR), two)
})

test('a page that declares all five is untouched', () => {
  let mine = '<link rel="apple-touch-icon-precomposed" href="logo.png">' +
    "<link rel='manifest' href='app.webmanifest' crossorigin='anonymous'>" +
    '<meta name="theme-color" content="#000">' +
    MOBILE + CAPABLE +
    '<meta name="apple-mobile-web-app-status-bar-style" content="black">'
  assertEquals(pinned('/cookbook/', page(mine), app('Cookbook')), page(mine))
  // And a `rel`/`name` that merely mentions the word is not a declaration.
  let other = '<link rel="stylesheet" href="manifest.css">'
  assert(pinned('/cookbook/', page(other), app('Cookbook')).includes(MANIFEST))
})

test("a manifest on the app's own origin is fetched with the person's cookies", () => {
  let use = (tag: string) =>
    tag.replace(/^<link/i, '<link crossorigin="use-credentials"')
  let kept = (tag: string) => tag
  let cases: [string, (tag: string) => string][] = [
    ['<link rel="manifest" href="app.webmanifest">', use],
    ["<LINK rel='Manifest' href='/cookbook/m.json'>", use],
    ['<link href=./m.json rel=manifest>', use],
    ['<link rel="manifest" href="app.webmanifest" crossorigin>', kept],
    ['<link rel="manifest" href="https://cdn.example/m.json">', kept],
    ['<link rel="manifest" href="//cdn.example/m.json">', kept],
    ['<link rel="stylesheet" href="manifest.css">', kept],
  ]
  for (let [tag, becomes] of cases) {
    let out = pinned('/cookbook/', page(tag), app('Cookbook'))
    assert(out.includes(becomes(tag)), out)
  }
})

test('a store that answers anyone has its manifest fetched without cookies', () => {
  let out = pinned('/', page(''), app('Cookbook'), false)
  assert(out.includes('crossorigin="anonymous"'), out)
  assert(!out.includes('use-credentials'), out)
})

test('a page with no head at all still gets its tags', () => {
  let out = pinned('/', '<!doctype html><p>hi', app('Cookbook'))
  assert(out.startsWith('<!doctype html><link rel="apple-touch-icon"'), out)
  assert(out.includes('href="/manifest.webmanifest"'), out)
  // The base still lands first, so it is the head's first word.
  assert(based('/', out).startsWith('<!doctype html><base href="/">'), out)
})

test('a page naming its own base keeps it, and is given no second one', () => {
  let own = page('<base href="/elsewhere/">')
  assertEquals(based('/sisters/', own), own)
})

test("the app's own theme colour is what the injected meta and the manifest both wear", () => {
  let mine = app('Cookbook', { themeColor: '#1b3a2f', backgroundColor: '#fff' })
  let out = pinned('/cookbook/', page('<title>x</title>'), mine)
  assert(out.includes('<meta name="theme-color" content="#1b3a2f">'), out)

  let m = manifesting(mine, '/cookbook/')
  assertEquals(m.theme_color, '#1b3a2f')
  assertEquals(m.background_color, '#fff')
})

test('hostile stored colours fall back to the page', () => {
  let evil = app('Cookbook', {
    themeColor: '#000"><script>alert(1)</script>',
    backgroundColor: 'x" onload="y',
  })
  let out = pinned('/cookbook/', page('<title>x</title>'), evil)
  assert(out.includes(MANAGED_META), out)
  assert(!out.includes('<script>'), out)
  let m = manifesting(evil, '/cookbook/')
  assertEquals(m.theme_color, undefined)
  assertEquals(m.background_color, undefined)
})

test('the generated manifest names the app, its root, its icon and its colours', () => {
  let url = new URL('https://example.com/cookbook/manifest.webmanifest')
  url.search = 'background_color=f9f6ed&theme_color=385744'
  let m = manifesting(
    app('Cookbook'),
    '/cookbook/',
    undefined,
    paintedColors(url),
  )
  assertEquals(m.name, 'Cookbook')
  assertEquals(m.short_name, 'Cookbook')
  assertEquals(m.start_url, '/cookbook/')
  assertEquals(m.scope, '/cookbook/')
  assertEquals(m.display, 'standalone')
  assertEquals(m.theme_color, '#385744')
  assertEquals(m.background_color, '#f9f6ed')
  assertEquals(m.icons, [
    { src: '/cookbook/icon.png', type: 'image/png', sizes: '512x512' },
    { src: '/cookbook/icon.png', type: 'image/png', sizes: '192x192' },
  ])
})

test('an app with no title is named by its slug', () => {
  let m = manifesting(app(''), '/')
  assertEquals(m.name, 'cookbook')
  assertEquals(m.icons[0].src, '/icon.png')
})

test('an app with a drawn splash marks it for the device, unless its page names its own', () => {
  let splash = { key: '0123456789abcdef', dark: true }
  let drawn = { ...app('Cookbook'), splash }
  let marks = (html: string) => html.match(/data-yak-splash=/g)?.length ?? 0
  let out = pinned('/cookbook/', page(''), drawn)
  assertEquals(out.match(/apple-touch-startup-image/g), null)
  assert(out.includes(
    '<meta data-yak-splash="/cookbook/api/splash/0123456789abcdef/" data-yak-splash-dark>',
  ))
  let own = '<link rel="apple-touch-startup-image" href="/mine.png">'
  assertEquals(marks(pinned('/cookbook/', page(own), drawn)), 0)
  assertEquals(marks(pinned('/cookbook/', page(''), app('Cookbook'))), 0)
  assertEquals(
    manifesting(drawn, '/cookbook/').icons[0].src,
    '/cookbook/api/splash/0123456789abcdef/icon-512.png',
  )
})
