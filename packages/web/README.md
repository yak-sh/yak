# @yaks/web

The browser door serves configured applications over [@yaks/api](../api). A
**web facet** is an application's `./web` contribution: source URLs for its
entry, mounting module and optional stylesheet. Web discovers those facets from
the plugin config; it imports no application.

## Use

List web and browse beside the graph and API plugins in a `yak serve` config:

```json
{
  "db": "yak.db",
  "plugins": [
    "@yaks/kernel",
    "@yaks/provenance",
    "@yaks/id",
    "@yaks/doc",
    "@yaks/task",
    "@yaks/api",
    "@yaks/web",
    "@yaks/browse"
  ]
}
```

The routes facet answers `/` and entity addresses such as `/T-9` with the page
(`./page`). It and every file `/web/*` serves are read through Deno's module
loader (@yaks/api/asset), so a host from JSR answers them from what Deno keeps,
offline too, instead of fetching them from jsr.io. `/web/app.js` is the canvas
(`./canvas`): browse's browser entry bundled with the configured plugins' views.
A release ships the canvas of a fresh `yak init` already made, so a host
composed that way answers with it instead of bundling from JSR on the person's
machine. `/web/styles.css` serves @yaks/ui's stylesheet followed by browse's
styles. The manifest and icons live beside the page.

The page carries @yaks/tracker's page reporter inline, ahead of the app. It
posts what it catches to `POST /api/report`, @yaks/tracker's report `door` as
yaks.app's pages have it: a verified bot's render is dropped, the app's pages
together may report 30 breaks a minute, and each break goes to the host's
`report` as the configured person's, with the release its page named, tagged
`entrypoint: browser report` and the page's path. A host whose config names a
tracker spool files them as bugs.

`POST /web/apply` attributes writes to the configured person using the API's
admission and write handler. `/web/owner` resolves that person through the
graph's address interface. A config that names no person makes the page
read-only: `/web/owner` answers no owner and `/web/apply` refuses. The generic
`/apply`, `/query` and `/ws` doors stay with @yaks/api.

With secrets and connections configured, Browse's sidebar opens Configuration at
`/config`: replace a secret with a masked value, or sign in to an integration.
Credential writes go directly to `/web/apply`, never through an offline outbox.
Services are connected on the Connections page at `/connections`, which
@yaks/connections contributes with its own routes.

A one-segment alias such as `/lemon-cake` answers the page when it names an
entity, and the same page with status 404 otherwise. Other plugins keep their
more-specific routes.

`routes(host, options)`, from `./routes` or the package's main entry, answers
the routes as values a test or a host can call. `letters` is every letter an
entity id's page path can start with:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { letters } from '@yaks/web'
import { routes } from '@yaks/web/routes'
import { equal, throws } from '@yaks/testing'

let vocab = loadVocab([])
let store = graph({ storage: ram(vocab), vocab })
let reported: unknown[] = []
let serve = (person?: string) => {
  let doors = routes({
    vocab,
    graph: store,
    config: { db: ':memory:', plugins: [], person },
    report: (error) => reported.push(error),
  })
  return async (path: string, body?: unknown) => {
    let method = body ? 'POST' : 'GET'
    let door = doors.find((r) => r.method == method && r.path == path)!
    let init = { method, body: body && JSON.stringify(body) }
    return await door.handle(new Request('http://localhost' + path, init))
  }
}

let ask = serve()
let home = await ask('/')
equal(home.headers.get('content-type'), 'text/html; charset=utf-8')
equal(letters.includes('T'), true)

// No person is configured, so the page is read-only.
equal(await (await ask('/web/owner')).json(), {})
await throws(() => ask('/web/apply', []), 'names no person')

let person = '6b0a3f7e-2d7c-4c43-9d0e-6f1f4b0f8a11'
equal(await (await serve(person)('/web/owner')).json(), { owner: person })

await ask('/api/report', { message: 'TypeError: boom', stack: '' })
equal(reported.length, 1)
```

## Exports

| export               | provides                                                   |
| -------------------- | ---------------------------------------------------------- |
| `.`                  | `routes`, `letters` and the host's `Hosting` interface     |
| `./routes`           | routes facet composed by the browser host                  |
| `./app`              | `application`, the browsing app a config chose             |
| `./canvas`           | the canvas a composition serves, and `prepare`             |
| `./page`             | the page every address answers, and what it wears          |
| `./outlived`         | whether a page outlived the bundle it runs                 |
| `./assets`           | an asset build said as data, to serve or to write to disk  |
| `./navigate`         | the browser entry that starts `@yaks/ui/navigate`          |
| `./away`             | the browser entry opening a link off the site in a new tab |
| `./picture`          | a kept page's picture, made from a snapshot of it          |
| `./worker`           | a service worker keeping pages and files named by bytes    |
| `./keep`             | a page registering that worker and sending it snapshots    |
| `./opening`          | what a page shows while it opens, and when opening fails   |
| `./release-assets`   | a release's files named by bytes, kept past a deploy       |
| `./release-recovery` | the script that recovers a page whose modules are gone     |
| `./ready`            | a press on a link before the page's scripts run            |
| `./stage`            | a response that sends the opening markup first             |

## The page

`page()` of `./page` is the HTML every address answers, with the tracker's page
reporter first in its head. `dressing(app)` is what the page loads beside its
script, as assets:

```ts
import { dressing, page } from '@yaks/web/page'
import { equal } from '@yaks/testing'

equal((await page()).includes('<head><script data-yak-at="/">'), true)
let app = {
  entry: new URL('file:///example/main.ts'),
  mount: new URL('file:///example/mount.ts'),
}
equal(dressing(async () => app).map((asset) => asset.name), [
  'styles.css',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png',
])
```

## Kept pages

A **kept page** is drawn at once when its person opens it again, before the
network answers. A **snapshot** is a page's document as its person last saw it,
which the page (`keep`) sends its site's service worker while visible and when
leaving in place. A full navigation can reuse the latest saved picture. It keeps
the page underneath its dialogs, popovers, and menus. It holds what showed and a
screen's height either side of it, in the window and in each scrolled pane, and
only the rules of the page's sheets that something in it matches, so the picture
made of it paints at once however long the page is. The worker (`keeping`) keeps
the **picture** of each (`picture`): a snapshot whose scripts and frames never
run and which says it is kept, `data-kept` on its root and a status line over
it. A page in transition keeps its last complete picture until the new page
arrives. Layouts that can change between visits name their possible classes in
`data-kept-classes` so their rules survive. The worker's `prepare` script can
then apply the viewer's current layout before restoring scroll positions.

Opening the page again answers the picture at once while the worker asks for the
page as it is now. The bootstrap writes that page over it when it comes. Its
scripts run once as on any load. A page that cannot be had leaves the picture,
saying it is offline. The worker also answers files named by their bytes from
what it kept. A push naming the page its notification opens (`opens`) keeps a
picture of that page as it is when the push arrives, so opening it from the
notification, or offline, shows what the push was about at once. Visiting an
address it is told to forget at (signing out) forgets every kept page.

A site names the build that drew a page: `data-kept-build` on its document root
for the snapshots its pages send, and the `x-yak-page-build` header on the page
itself. The first page the worker sees from a new build drops every picture
another build drew, and the worker keeps no snapshot from one after that. An
open never waits on a check, so a picture still paints without starting a
stopped worker; only the first open after a release can show the previous
build's picture, which its page replaces as always.

A page **opening** (`opening`) wears its site's background from its first frame,
and its head's inline script shows the site's mark with a quiet bar when nothing
has painted 300 ms in, and says it is taking longer than usual, with Try again,
when nothing has painted 4 s in. Both leave by themselves once the page and its
stylesheets are in; neither reloads the page or drops a stylesheet. A page whose
own scripts fail before it loads says so. Try again forgets every kept page and
loads the page again. An open the worker cannot get from the network (offline,
unreachable, or a server error the site's own page does not say) is answered
with the site's **failure page** (`failurePage`), drawn by the same script. One
that is only slow is waited for.

A site's two halves are `keeping`, in its service worker, and `keep`, in the
page. This example is marked `ts ignore` because `self` and `window` are a
browser's:

```ts ignore
import { keeping } from '@yaks/web/worker'
import { keep } from '@yaks/web/keep'

keeping(self, { forget: ['/sign-out'] }) // in the site's service worker
keep(window, '/worker.js') // in the page
```

With stand-ins for the window, the worker's caches and the network, the page
sends a snapshot and the worker answers the next open with its picture:

```ts
import { DOMParser, parseHTML } from 'linkedom'
import { keep } from '@yaks/web/keep'
import { keeping } from '@yaks/web/worker'
import { equal } from '@yaks/testing'

let { document, window } = parseHTML(
  '<html><body><main>My notes</main><script>start()</script></body></html>',
)
let registered: string[] = []
let sent: unknown[] = []
keep({
  document: Object.assign(document, {
    readyState: 'complete',
    visibilityState: 'visible',
  }),
  location: { href: 'https://site.example/notes' },
  navigator: {
    serviceWorker: {
      register: async (at: string) => registered.push(at),
      controller: { postMessage: (message: unknown) => sent.push(message) },
      addEventListener: () => {},
    },
  },
  performance: { timeOrigin: 0 },
  innerHeight: 800,
  // The stand-in lays nothing out, so nothing is cut for being off screen.
  getComputedStyle: () => ({ display: 'none' }),
  MutationObserver: window.MutationObserver,
  addEventListener: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
} as never, '/worker.js')
equal(registered, ['/worker.js'])
equal(sent.length, 1)

let stores = new Map<string, Map<string, Response>>()
let open = async (name: string) => {
  let held = stores.get(name) ?? new Map<string, Response>()
  stores.set(name, held)
  let key = (r: Request | string) => typeof r == 'string' ? r : r.url
  return {
    match: async (r: Request | string) => held.get(key(r))?.clone(),
    put: async (r: Request | string, res: Response) => held.set(key(r), res),
    delete: async (r: Request | string) => held.delete(key(r)),
    keys: async () => [...held.keys()].map((url) => new Request(url)),
  }
}
let heard = new Map<string, (event: unknown) => void>()
keeping({
  caches: { open, delete: async (name: string) => stores.delete(name) },
  fetch: async () => new Response('<p>as it is now</p>'),
  location: { origin: 'https://site.example' },
  clients: { claim: async () => {} },
  addEventListener: (type: string, hear: (event: unknown) => void) =>
    heard.set(type, hear),
} as never, { forget: ['/sign-out'] })

let work: Promise<unknown>[] = []
let waitUntil = (p: Promise<unknown>) => work.push(p)
heard.get('message')!({ data: sent[0], waitUntil })
await Promise.all(work)

let answered: Promise<Response> | undefined
heard.get('fetch')!({
  request: {
    url: 'https://site.example/notes',
    mode: 'navigate',
    destination: 'document',
    method: 'GET',
    headers: new Headers(),
  },
  respondWith: (response: Promise<Response>) => answered = response,
  waitUntil,
})
let picture = await (await answered!).text()
equal(picture.includes('My notes'), true)
equal(picture.includes('start()'), false)
```

What the worker does with a request, and what a picture keeps, run anywhere:

```ts
import { picture } from '@yaks/web/picture'
import { pageKey, route } from '@yaks/web/worker'
import { equal } from '@yaks/testing'

let ask = (url: string) =>
  route(
    {
      url,
      mode: 'navigate',
      destination: 'document',
      method: 'GET',
      headers: new Headers(),
    },
    'https://site.example',
    { forget: ['/sign-out'] },
  )
equal(ask('https://site.example/a'), 'page')
equal(ask('https://site.example/sign-out'), 'forget')
equal(ask('https://elsewhere.example/a'), null)
equal(pageKey('https://site.example/a#top'), 'https://site.example/a')

let kept = picture('<html><body><script>startApp()</script>hi</body></html>', 0)
equal([kept.includes('startApp'), kept.includes('data-kept="0"')], [
  false,
  true,
])
```

## Assets

An **asset** (`Asset`) is one file a browser loads: its `name`, how it is made
(a browser module bundled with all it imports, a body made in the process, a
file a package ships, or none for a source already in the directory), and
whether it is `named`, written again under `_yak/` at a name of its bytes so a
browser keeps it for good. A named stylesheet has its `@import`s written in
place and what it points at named too. The bundles `split` into one group (the
scripts a page loads together) are made in one build: what two of them import is
written once, in one of a few chunks under `_yak/` named by their bytes, which
each imports from the site's root, so a page that loads several runs each shared
module once (`chunksOf` lists the chunks a build wrote). `served(assets, at)`
answers each at `at` and its name; `write(dir, assets)` writes them into a
static host's directory, with no earlier build's names left behind; `plan` is
the naming alone, pure over the files' bytes.

```ts
import { assertEquals } from '@std/assert'
import { plan } from '@yaks/web/assets'

let read = (name: string) => new TextEncoder().encode(`/* ${name} */`)
let { names } = plan([{ name: 'menu.js', named: true }, { name: 'a.js' }], read)
assertEquals(Object.keys(names), ['menu.js'])
assertEquals(/^_yak\/menu\.[0-9a-f]{10}\.js$/.test(names['menu.js']), true)
```

`served` answers assets as routes, and `write` puts them in a directory:

```ts
import { served, write } from '@yaks/web/assets'
import { equal } from '@yaks/testing'

let assets = [{ name: 'hello.js', body: () => 'export let hello = 1' }]
let [route] = served(assets, '/web/')
equal(route.path, '/web/hello.js')
let response = await route.handle(new Request('http://localhost/web/hello.js'))
equal(await response.text(), 'export let hello = 1')

let dir = await Deno.makeTempDir()
await write(dir, assets)
equal(await Deno.readTextFile(dir + '/hello.js'), 'export let hello = 1')
await Deno.remove(dir, { recursive: true })
```

`static.ts` writes the same module, page, stylesheet and icons into a static
host's asset directory:

```sh
deno run -A packages/web/static.ts /tmp/yak-web-assets @yaks/browse/web
```

A yaks.app host mounts those assets under its app's `/_web` address and supplies
its API prefix and authentication. It imports browse's `Hosting` declaration;
web contributes no app-specific graph state.

## Opening and failure pages

```ts
import { failurePage, openingHead } from '@yaks/web/opening'
import { equal } from '@yaks/testing'

let site = {
  name: 'Notes',
  background: '#fff',
  ink: '#111',
  dark: { background: '#000', ink: '#eee' },
  mark: '<svg></svg>',
  report: '/api/report',
}
equal(openingHead(site).includes('<script data-yak-opening>'), true)
let failed = failurePage(site, { state: 'offline', said: 'You are offline.' })
equal(failed.includes('You are offline.'), true)
```

## Streamed responses

`staged(open, close, later?, init?)` sends the markup before a marker at once
and the rest as it is drawn:

```ts
import { staged } from '@yaks/web/stage'
import { equal } from '@yaks/testing'

let page = staged('<body><!--list-->', '</body>', {
  marker: '<!--list-->',
  contents: Promise.resolve('<ul></ul>'),
})
equal(await page.text(), '<body><ul></ul></body>')
```

## Release assets

A page loaded before a deploy still asks for the modules it names.
`releaseAsset` answers from the current deployment first, then from an archive
of earlier ones. `releaseRecovery()` is the inline script for a page whose
modules all failed: it loads the page again.

```ts
import { releaseAsset, releaseAssetKey } from '@yaks/web/release-assets'
import { releaseRecovery } from '@yaks/web/release-recovery'
import { equal } from '@yaks/testing'

let path = '/_yak/pages.0b790f667e.js'
let current = { fetch: async () => new Response(null, { status: 404 }) }
let archive = {
  get: async (key: string) =>
    key == releaseAssetKey(path)
      ? { body: new Response('export {}').body!, etag: '"a"' }
      : null,
}
let asked = new Request('https://site.example' + path)
let module = await releaseAsset(asked, current, archive)
equal(await module.text(), 'export {}')
equal(releaseRecovery().startsWith('<script'), true)
```

## Home query and plugin views

A **home query** is the query the server lists at `/` when no configured package
offers a home page. The `@yaks/web` plugin's options name its heading and query:

```json
{
  "use": "@yaks/web",
  "with": { "home": { "title": "Documents", "query": ".doc" } }
}
```

Without `home`, the heading is `Home` and the query is `.doc`. The browser
bundle imports the configured plugins' `/views` facets; their portable `views`
and query-backed `inspectViews` enter the browsing app's shared registry, their
`places` its sidebar, and a `home` page or `tabs` the places @yaks/browse's
README describes. Domain packages own the queries and readings, not the web
door.

A place whose page asks its own package's `./routes` says `page.routed`. Where
the config composes that package without its `routes` facet, the canvas leaves
the place out, since this host would answer the page's requests with a 404.

`canvas(plugins, options)` of `./canvas` says what the canvas of a config is
made of: its **recipe**, which names the application, the plugins that draw and
the home query, and the entry module to bundle.

```ts
import { canvas } from '@yaks/web/canvas'
import { equal } from '@yaks/testing'

let home = { title: 'Documents', query: '.doc' }
let { recipe, entry } = await canvas(['@yaks/browse'], { home })
equal(JSON.parse(recipe), { app: '@yaks/browse', views: [], home })
equal(entry.code.includes('await mount('), true)
```

`made` bundles that entry and `prepare` writes the bundle into a directory ahead
of time. This example is marked `ts ignore` because bundling starts esbuild as a
process:

```ts ignore
import { made, prepare } from '@yaks/web/canvas'

let script = await made(['@yaks/browse'])
await prepare(new URL('file:///tmp/canvas/'), ['@yaks/browse'])
```

## Browser history

Web installs the `@yaks/ui/history` port before mounting browse. The port owns
`pushState`, `replaceState` and `popstate`; browse supplies the page's path and
where it was scrolled. Ordinary internal anchors follow that port, while
modified clicks keep their native new-tab behavior.

A site of server-drawn pages (yaks.app's signed-in pages) loads `./navigate` in
a script marked `data-navigate`: it starts `@yaks/ui/navigate` over the
browser's history, so a link to another such page is fetched and laid over the
one shown, and the shell and its images keep their nodes.

`navigation(win)` of `./navigate` answers that window's navigator, which takes a
page's address. The window here is a stand-in over a linkedom document:

```ts
import { DOMParser, parseHTML } from 'linkedom'
import { navigation } from '@yaks/web/navigate'
import { equal } from '@yaks/testing'

let html = (title: string) =>
  `<html><head><title>${title}</title><script data-navigate></script></head>` +
  `<body><h1>${title}</h1></body></html>`
let { document } = parseHTML(html('Home'))
let location = new URL('https://site.example/')
let go = navigation({
  document,
  location,
  DOMParser,
  fetch: async () =>
    new Response(html('Apps'), { headers: { 'content-type': 'text/html' } }),
  history: {
    pushState: (_: unknown, __: string, to: string) =>
      location.href = new URL(to, location).href,
  },
  performance: { now: () => 0, mark: () => {}, measure: () => {} },
  addEventListener: () => {},
  scrollTo: () => {},
  requestIdleCallback: () => 0,
  requestAnimationFrame: () => 0,
} as never)

await go(new URL('https://site.example/apps'))
equal(document.querySelector('h1')!.textContent, 'Apps')
equal(location.pathname, '/apps')
```

## A press before the scripts run

`ready(link, to, first)` of `./ready` prepares the view behind a link on a page
marked `data-site-home`, from `first`, the response fetched ahead. It answers
what a press on the link does: the view's frame is drawn at once, and the page
fills it when it arrives. It reads the global `window`, which this example
stands in for while it calls `ready`:

```ts
import { parseHTML } from 'linkedom'
import { ready } from '@yaks/web/ready'
import { equal, tick } from '@yaks/testing'

let { document, Event } = parseHTML(
  '<html><head></head><body><div data-site-home>' +
    '<a href="/manage">Dashboard</a></div></body></html>',
)
let address = new URL('https://site.example/')
let loaded: string[] = []
let tab = {
  Event,
  location: {
    href: address.href,
    pathname: '/',
    search: '',
    replace: (to: string) => loaded.push(to),
  },
  history: {
    pushState: (_: unknown, __: string, to: string) =>
      tab.location.pathname = to,
  },
  performance: { now: () => 0 },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
}
let first = Promise.withResolvers<null>()
let was = globalThis.window
globalThis.window = tab as never
let press = ready(document.querySelector('a')!, '/manage', first.promise)!
globalThis.window = was

press(new Event('click'))
equal(tab.location.pathname, '/manage')
equal(document.querySelector('[data-site-frame]')!.textContent, 'Loading…')

// The page cannot be had, so the browser loads the address instead.
first.resolve(null)
await tick()
equal(loaded, ['https://site.example/manage'])
equal(document.querySelector('[data-site-frame]'), null)
```

## Links that leave the site

`away(win, site)` of `./away` opens a link to another site in a new tab as it is
pressed. `site` is the host names that are the page's own:

```ts
import { parseHTML } from 'linkedom'
import { away } from '@yaks/web/away'
import { equal } from '@yaks/testing'

let { document } = parseHTML(
  '<a id="out" href="https://other.example/">Out</a>' +
    '<a id="in" href="/about">About</a>',
)
let heard = new Map<string, (event: Event) => void>()
away({
  document,
  location: { hostname: 'site.example', reload: () => {} },
  addEventListener: (type, hear) => heard.set(type, hear),
}, ['site.example'])

let press = (id: string) => {
  let link = document.querySelector('#' + id)!
  heard.get('click')!({ target: link, defaultPrevented: false } as never)
  return link.getAttribute('target')
}
equal(press('out'), '_blank')
equal(press('in'), null)
```

## Reloading after a deploy

`/web/app.js` carries its sha as its etag, and a deploy serves another bundle. A
page loaded before the deploy runs the old bundle, and what its old code asks (a
live query naming a word the new vocabulary dropped) can be refused by the new
server. `outlived()` (`./outlived`) says whether the bundle served now differs
from the one served when the page loaded, and browse reloads such a page onto
the code now served instead of reporting its refusals. A refusal on a page
running what is served is reported, as a bug. The tag is asked at the running
script's own path with `?tag` (`/web/app.js?tag`, or wherever a host mounts the
page and whichever script it serves there), never at the exact address it loaded
from: a page that fetches that address makes Chrome drop the bundle it cached,
and every reload would download and compile it again.

`outliving(tag)` is the comparison `outlived()` makes, with the tag's source
passed in:

```ts
import { outliving } from '@yaks/web/outlived'
import { equal } from '@yaks/testing'

let served = '"a"'
let changed = outliving(async () => served)
equal(await changed(), false)
served = '"b"'
equal(await changed(), true)
```

## Application contributions

An application exports `app` through `./web`:

```ts
import { application } from '@yaks/web/app'
import { equal } from '@yaks/testing'
const app = {
  entry: new URL('file:///example/main.ts'),
  mount: new URL('file:///example/mount.ts'),
}
equal(
  await application(['example'], undefined, async () => ({ app })),
  { ...app, plugin: 'example' },
)
```

The door loads the configured plugins' `/views` facets and passes them, with its
`home` option, to that application's `mount`. With several applications, set
web's `app` option to the chosen plugin name. No contribution or an ambiguous
choice fails explicitly. Static hosts pass an application's facet to
`assets.ts`; the browser history primitive is installed before its entry.

## Limits

The script is built with esbuild and Deno’s module resolver. From a checkout it
resolves the workspace; from JSR it resolves the matching release through
@yaks/cli's bundle machinery. Terminal rendering belongs to @yaks/tui, and the
terminal app belongs to browse.
