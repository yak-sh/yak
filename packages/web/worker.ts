/**
 * A site's service worker, keeping its pages and its files so opening one
 * again draws at once (./picture.ts).
 *
 * - A top-level page a person opens that was kept is answered with its picture at
 *   once, and the page is asked of the network as the picture's bootstrap
 *   asks it (`FRESH`), for the bootstrap to take.
 * - A page opened with no picture of its own, at an address the site's
 *   shell stands for (`shelled`), is answered with the shell the same way:
 *   the newest one a page sent. When neither comes in time online, it is
 *   answered with the site's generic shell (`genericShell`), which no cache
 *   holds, and any other page with the original network navigation.
 * - A page sends snapshots while open (./keep.ts), and its picture is kept
 *   under its address, the newest `pages` of them.
 * - A file named by its bytes (`named`, a path prefix) never changes, so it
 *   is answered from what was kept, and kept as it first passes; the newest
 *   `files` of them stay, counted as a page is left rather than on each
 *   file's way to a page that is loading: a picture drawn by an earlier
 *   release still has its sheet and fonts.
 * - A push naming the page its notification opens (`opens`) keeps a picture
 *   of that page as it is when the push arrives, so opening it from the
 *   notification, or offline, draws what the push was about at once.
 * - Visiting an address in `forget` (signing out, the sign-in page) forgets
 *   every kept page, any snapshot taken by a page loaded before it, and the
 *   databases its pages kept (`databases`).
 *
 * - Where the browser routes requests itself (Chromium's static routing), a
 *   page opened while the worker is stopped is answered from the kept
 *   pictures without starting it, which took 300 ms of a desktop open, and
 *   its bootstrap's same-origin request goes to the network without waiting
 *   for it to start, which took 1.4 s of another. The paths that forget
 *   always come to the worker, and every open while it runs.
 * - A page the site sends names the build that drew it (`BUILD_HEADER`), and a
 *   bootstrap that asked for its page without the worker says it (`LEARN`).
 *   Once the worker sees a build, it drops every picture another build drew and
 *   keeps none from one, so an open never waits on a check: only the first open
 *   after a release can draw the previous build's picture, which its page
 *   replaces as always.
 * - A picture that cannot be replaced by its page sends its address
 *   (`NETWORK`) before it loads again, and that next open of it comes from
 *   the network; one the worker cannot draw does too. The browser can
 *   start network-only opens while the worker starts (navigation preload).
 * - A page the network cannot give (`failed`) is answered with the site's
 *   page saying so: the browser offline, the site unreachable, or an error
 *   page the site did not draw (`drew`). One that is only slow is waited for.
 *
 * Every other request goes to the network as if there were no worker.
 *
 * @module
 */
import { SKIN_CHANGE } from '@yaks/ui/skins'
import { type Clock, system } from '@yaks/fp'
import {
  BUILD_HEADER,
  FRESH,
  FRESH_URL,
  FRESH_WAIT,
  HELD_FILE,
  LEARN,
  NETWORK,
  picture,
} from './picture.ts'
import { carried, pictureSheets } from './picture-sheets.ts'
import { keptReports } from './kept-reports.ts'
import type { Failure } from './opening.ts'

/** The caches this worker keeps pages and files in. */
export let PAGES = 'yak-pages'
export let FILES = 'yak-files'

/** What a site keeps: the paths whose visit forgets its pages, where its
 * files named by their bytes are, and how many of each are kept. Forgetting
 * also deletes the IndexedDB databases whose names start with `databases`:
 * what its pages kept of their own. `opens` reads the page a push's
 * notification opens from what was pushed. `shelled` says whether the
 * site's shell stands for a page at an address. `shellOnly` names paths and
 * their generic shells. Those pages and their descendants always read
 * their content from the network. `broke` is the door a
 * picture reports at when it falls back to the network
 * (@yaks/tracker/report), and `pictures: false` draws none. `failed` is the
 * page that says why an open could not be had (./opening.ts `failurePage`),
 * and `drew` whether an error page the server answered is the site's own,
 * which says so itself. */
export type Keeping = {
  forget: string[]
  named?: string
  pages?: number
  files?: number
  databases?: string
  opens?: (pushed: unknown) => string | undefined
  shelled?: (url: string) => boolean
  shellOnly?: Record<string, string>
  opening?: (source: 'picture' | 'shell' | 'push') => string
  /** Restore the current layout of a picture marked with CLASSES before
   * restoring scroll positions, as script supplied by this worker. */
  prepare?: string
  address?: (url: string) => string
  report?: string
  broke?: string
  pictures?: boolean
  /** The shell drawn at once for an address `shelled` stands for when no
   * picture comes in time: on an iPhone opened cold, Cache Storage can take
   * seconds, and the page itself draws nothing until the server, its sheet
   * and its head scripts are in. */
  genericShell?: string
  /** Let the browser check the picture cache before starting a stopped
   * worker. Set false to apply the worker's own lookup deadline to opens. */
  staticPictures?: boolean
  failed?: (why: Failure) => string
  drew?: (html: string) => boolean
  /** How long a file waits on the kept files before the network answers it,
   * in milliseconds (`FILE_WAIT`). */
  fileWait?: number
}

/** What a page sends its worker (./keep.ts): its address, its
 * whole document, its shell where it has one, when the snapshot was taken
 * and when the page was loaded, in milliseconds since the epoch. */
export type Snapshot = {
  keep: string
  html: string
  shell?: string
  build?: string
  at: number
  since: number
}

/** How a request is answered: `page` from a kept picture where there is one,
 * `fresh` with the page already asked for, `file` from what was kept,
 * `forget` passed on after forgetting the kept pages, or null, untouched.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = (path: string, o: { mode?: RequestMode; method?: string; fresh?: boolean } = {}) =>
 *   route({
 *     url: 'https://yaks.app' + path,
 *     mode: o.mode ?? 'cors',
 *     destination: o.mode == 'navigate' ? 'document' : '',
 *     method: o.method ?? 'GET',
 *     headers: new Headers(o.fresh ? { 'x-yak-fresh': '1' } : {}),
 *   }, 'https://yaks.app', { forget: ['/logout', '/login'], named: '/_yak/' })
 * assertEquals(at('/checks', { mode: 'navigate' }), 'page')
 * assertEquals(at('/logout', { mode: 'navigate', method: 'POST' }), 'forget')
 * assertEquals(at('/checks', { method: 'POST', mode: 'navigate' }), null)
 * assertEquals(at('/checks', { fresh: true }), 'fresh')
 * assertEquals(at('/_yak/pages.0123456789.css'), 'file')
 * assertEquals(at('/api/apply', { method: 'POST' }), null)
 * ```
 */
export let route = (
  req: Pick<Request, 'url' | 'mode' | 'destination' | 'method' | 'headers'>,
  origin: string,
  keeping: Keeping,
): 'page' | 'fresh' | 'file' | 'forget' | null => {
  let url = new URL(req.url)
  if (url.origin != origin) return null
  if (req.mode == 'navigate' && keeping.forget.includes(url.pathname)) {
    return 'forget'
  }
  if (req.method != 'GET') return null
  // Leave embedded navigations with the browser. Fetching one again from
  // the worker can lose the frame metadata a server uses on a redirect.
  if (req.mode == 'navigate') {
    return req.destination == 'document' ? 'page' : null
  }
  if (req.headers.has(FRESH)) return 'fresh'
  if (keeping.named && url.pathname.startsWith(keeping.named)) return 'file'
  return null
}

/** The address a page is kept under: its own, without a fragment. */
export let pageKey = (url: string): string => {
  let at = new URL(url)
  at.hash = ''
  return at.href
}

// Where the time the pages were last forgotten is kept, beside them, the
// shell, and the build the site's newest page came from.
export let FORGOT = '/.forgot'
let SHELL = '/.shell'
let BUILT = '/.built'
let DRAWN = 'x-yak-picture'

/** What a service worker needs of its global scope. */
export type Scope = {
  caches: CacheStorage
  fetch: typeof fetch
  location: { origin: string }
  clients: { claim(): Promise<void> }
  registration?: {
    navigationPreload?: { enable(): Promise<void>; disable?(): Promise<void> }
  }
  indexedDB?: Pick<IDBFactory, 'databases' | 'deleteDatabase'>
  navigator?: { onLine: boolean }
  addEventListener(
    type: 'fetch',
    hear: (e: FetchLike) => void,
  ): void
  addEventListener(
    type: 'install',
    hear: (e: InstallLike) => void,
  ): void
  addEventListener(
    type: 'activate',
    hear: (e: { waitUntil(p: Promise<unknown>): void }) => void,
  ): void
  addEventListener(
    type: 'message',
    hear: (
      e: {
        data: unknown
        ports?: readonly Pick<MessagePort, 'postMessage'>[]
        waitUntil(p: Promise<unknown>): void
      },
    ) => void,
  ): void
  addEventListener(
    type: 'push',
    hear: (e: PushLike) => void,
  ): void
}
/** A fetch event, as far as this worker reads it. */
export type FetchLike = {
  request: Request
  preloadResponse?: Promise<Response | undefined>
  respondWith(r: Promise<Response>): void
  waitUntil(p: Promise<unknown>): void
}

/** A route the browser takes a request by without the worker
 * (`InstallEvent.addRoutes`): to the worker's own fetch handler, the
 * network, or a cache. */
export type Route = {
  condition: {
    urlPattern?: { pathname: string }
    requestMode?: RequestMode
    requestDestination?: RequestDestination
    requestMethod?: string
    runningStatus?: 'running' | 'not-running'
  }
  source: 'fetch-event' | 'network' | { cacheName: string }
}

/** An install event, as far as this worker reads it. */
export type InstallLike = {
  addRoutes?(routes: Route[]): Promise<void>
  waitUntil(p: Promise<unknown>): void
}

/** The routes a stopped worker's opens take: the paths that forget to the
 * worker, then a page opened from its picture, if it has one, and a
 * same-origin request, its bootstrap's, to the network.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(routes(['/logout']), [
 *   { condition: { urlPattern: { pathname: '/logout' } }, source: 'fetch-event' },
 *   {
 *     condition: { requestMode: 'navigate', requestDestination: 'document', requestMethod: 'GET', runningStatus: 'not-running' },
 *     source: { cacheName: 'yak-pages' },
 *   },
 *   {
 *     condition: { requestMode: 'same-origin', requestMethod: 'GET', runningStatus: 'not-running' },
 *     source: 'network',
 *   },
 * ])
 * ```
 */
export let routes = (
  forget: string[],
  shellOnly: string[] = [],
  staticPictures = true,
): Route[] => [
  ...[...forget, ...shellOnly.flatMap((path) => [path, path + '/*'])]
    .map((pathname): Route => ({
      condition: { urlPattern: { pathname } },
      source: 'fetch-event',
    })),
  ...staticPictures
    ? [
      {
        condition: {
          requestMode: 'navigate',
          requestDestination: 'document',
          requestMethod: 'GET',
          runningStatus: 'not-running',
        },
        source: { cacheName: PAGES },
      } satisfies Route,
    ]
    : [],
  {
    condition: {
      requestMode: 'same-origin',
      requestMethod: 'GET',
      runningStatus: 'not-running',
    },
    source: 'network',
  },
]

/** A push event, as far as this worker reads it. */
export type PushLike = {
  data: { json(): unknown } | null
  waitUntil(p: Promise<unknown>): void
}

// How long a push waits for the page it opens: a browser gives its handler
// about half a minute.
let PUSHED = 10_000

// Give a picture a short head start; on Safari opening or reading Cache
// Storage can take seconds, and a cold open cannot even ask for HTML until
// the worker stops waiting for a picture.
let PICTURE_WAIT = 250

// How long a file waits on the kept files. Safari's Cache Storage can stall
// for minutes, and a module held that long never runs: on 28 November an
// Operator conversation drawn just after a release never started its chat.
// Opening it cold after a release commonly takes one to two seconds.
let FILE_WAIT = 1_000

/** Keep `scope`'s pages and files (see the module), now and as it runs. A
 * page open as the worker starts is its at once, so the page can be kept. */
export let keeping = (
  scope: Scope,
  opts: Keeping,
  time: Clock = system,
): void => {
  let { caches, location } = scope
  let pictures = opts.pictures ?? true
  let address = opts.address ?? ((url: string) => url)
  let keyOf = (url: string) => pageKey(address(url))
  let shells = Object.entries(opts.shellOnly ?? {})
  let shellAt = (url: string) => {
    let path = new URL(url).pathname
    return shells.find(([root]) => path == root || path.startsWith(root + '/'))
      ?.[1]
  }
  let most = { pages: opts.pages ?? 24, files: opts.files ?? 400 }
  // The page each kept page's picture asked for, until its bootstrap takes it.
  let asked = new Map<string, Promise<Response>>()
  // The pages whose next open comes from the network: their picture failed.
  let unpictured = new Set<string>()
  let own = [FORGOT, SHELL, BUILT].map((path) => location.origin + path)
  // What the worker notes beside the pictures, which no build drew.
  let marks = [FORGOT, BUILT].map((path) => location.origin + path)
  let trim = async (cache: Cache, keep: number) => {
    let keys = (await cache.keys()).filter((r) => !own.includes(r.url))
    await Promise.all(keys.slice(0, -keep).map((r) => cache.delete(r)))
  }
  let forgotAt = async (pages?: Cache) => {
    let said = await (pages ?? await caches.open(PAGES)).match(
      location.origin + FORGOT,
    )
    return said ? Number(await said.text()) : 0
  }
  let reports = opts.report && keptReports(scope, opts.report, forgotAt)
  // What the worker itself could not do, told at the site's door.
  let tell = (
    e: unknown,
    message = 'The worker could not draw a kept page',
  ) => {
    if (!opts.broke) return
    let error = e instanceof Error ? e : Error(String(e))
    return scope.fetch(location.origin + opts.broke, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: message + ': ' + error.message,
        stack: `${error.stack ?? ''}\n${location.origin}/worker.js`,
        page: location.origin + '/worker.js',
        mechanism: 'catch',
      }),
    }).catch(() => {})
  }
  scope.addEventListener('install', (e) => {
    if (!pictures || !e.addRoutes) return
    e.waitUntil(
      e.addRoutes(
        routes(opts.forget, shells.map(([path]) => path), opts.staticPictures),
      ).catch((error) =>
        tell(error, 'The worker could not route its kept pages')
      ),
    )
  })
  scope.addEventListener('activate', (e) => {
    // Every request can wait for activation: it never opens a page or a cache.
    let preload = scope.registration?.navigationPreload
    // WebKit can leave a preload pending when the navigation answers with
    // a picture. Only network-only navigations consume their own preload.
    let change = pictures ? preload?.disable?.() : preload?.enable()
    if (change) {
      e.waitUntil(
        change.catch((error) =>
          tell(error, 'The worker could not set navigation preload')
        ),
      )
    }
    e.waitUntil(scope.clients.claim())
  })
  // What an earlier worker kept that this one never draws: every picture
  // where it draws none, and those at the addresses only their shell
  // stands for. Swept beside the worker's first request, never as it
  // activates: every request waits on activation, and just after a release
  // Safari's Cache Storage can take seconds to open.
  let sweep = async () => {
    if (!pictures) return await caches.delete(PAGES)
    if (!shells.length) return
    let pages = await caches.open(PAGES)
    await Promise.all(
      (await pages.keys()).filter((entry) => shellAt(entry.url)).map(
        (entry) => pages.delete(entry),
      ),
    )
  }
  let swept: Promise<unknown> | undefined
  // A different skin invalidates the pictures and their shared shell.
  // Keep file caches, build and sign-out stamps, page graphs and reports.
  let clearPictures = async () => {
    if (!pictures) return
    let pages = await caches.open(PAGES)
    await Promise.all(
      (await pages.keys()).filter((r) => !marks.includes(r.url)).map((r) =>
        pages.delete(r)
      ),
    )
  }
  let forget = async () => {
    asked.clear()
    let { databases } = opts
    if (databases && scope.indexedDB) {
      for (let { name } of await scope.indexedDB.databases()) {
        if (name?.startsWith(databases)) scope.indexedDB.deleteDatabase(name)
      }
    }
    await caches.delete(PAGES)
    await (await caches.open(PAGES)).put(
      location.origin + FORGOT,
      new Response(String(Date.now())),
    )
    if (reports) await reports.forget()
  }
  let stored = (html: string, build?: string) =>
    new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        [DRAWN]: '1',
        ...build ? { [BUILD_HEADER]: build } : {},
      },
    })
  let built = async (pages: Cache) =>
    await (await pages.match(location.origin + BUILT))?.text()
  // A page's answer names the build that drew it: the first of a new one
  // drops the pictures any other drew, before a browser can open one
  // without the worker.
  let learn = async (build: string | null) => {
    if (!pictures || !build) return
    let pages = await caches.open(PAGES)
    if (await built(pages) == build) return
    await pages.put(location.origin + BUILT, new Response(build))
    await Promise.all(
      (await pages.keys()).filter((r) => !marks.includes(r.url)).map(
        async (r) => {
          let held = await pages.match(r)
          await held?.body?.cancel()
          if (held?.headers.get(BUILD_HEADER) != build) await pages.delete(r)
        },
      ),
    )
  }
  let taught = (build: string | null) =>
    learn(build).catch((error) =>
      tell(error, "The worker could not learn its site's build")
    )
  let hear = (e: FetchLike, answer: Promise<Response>) =>
    e.waitUntil(
      answer.then((res) => taught(res.headers.get(BUILD_HEADER)), () => {}),
    )
  let keep = async (
    { keep: url, html, shell, at, since, build }: Snapshot,
    source: 'picture' | 'push' = 'picture',
  ) => {
    if (!pictures || shellAt(url) != null) return
    let atUrl = new URL(url)
    if (atUrl.origin != location.origin) return
    let sheets = new Map<string, Promise<string>>()
    let text = async (res: Response, href: string) => {
      if (res.ok) return await res.text()
      void res.body?.cancel()
      throw new Error(
        `A picture's sheet answered ${res.status} at ${new URL(href).pathname}`,
      )
    }
    // A sheet kept before only a file's own bytes were (`whole`) may be another
    // address's: it is dropped and read again.
    let sheet = async (href: string) => {
      let css = await text(await file(new Request(href)), href)
      if (carried(css)) return css
      await (await caches.open(FILES)).delete(href)
      return await text(await file(new Request(href)), href)
    }
    let read = (href: string) => {
      let held = sheets.get(href) ?? sheet(href)
      sheets.set(href, held)
      return held
    }
    let styled = (markup: string) =>
      pictureSheets(markup, atUrl, opts.named, read)
    let [page, frame] = await Promise.all([
      styled(html),
      shell && opts.shelled?.(url) ? styled(shell) : undefined,
    ])
    let pages = await caches.open(PAGES)
    if (since < await forgotAt(pages)) return
    // A page an earlier build drew is not kept once a later one is seen.
    let live = await built(pages)
    if (live != null && build != live) return
    let key = pageKey(url)
    await pages.delete(key)
    if (page != null) {
      await pages.put(
        key,
        stored(
          picture(page, at, {
            opening: opts.opening?.(source),
            prepare: opts.prepare,
            door: opts.broke,
            fromServer: source == 'push',
          }),
          build,
        ),
      )
    }
    if (frame != null) {
      await pages.put(
        location.origin + SHELL,
        stored(
          picture(frame, at, {
            opening: opts.opening?.('shell'),
            prepare: opts.prepare,
            door: opts.broke,
            shell: true,
          }),
          build,
        ),
      )
    }
    await trim(pages, most.pages)
    await trim(await caches.open(FILES), most.files)
  }
  let timed = async (got: Promise<Response>, began: number) => {
    let res = await got
    if (!opts.opening || res.type == 'opaque' || res.type == 'opaqueredirect') {
      return res
    }
    let headers = new Headers(res.headers)
    headers.set(FRESH_WAIT, String(performance.now() - began))
    if (res.url) headers.set(FRESH_URL, address(res.url))
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    })
  }
  // A shell drawn from the worker's own code, never a cache, whose page is
  // read live.
  let generic = (html: string) =>
    stored(picture(html, Date.now(), {
      opening: opts.opening?.('shell'),
      door: opts.broke,
      shell: true,
      live: true,
    }))
  // A page's own picture, else the shell where it stands for the page.
  let kept = async (key: string) => {
    let shellOnly = shellAt(key)
    if (shellOnly != null) return generic(shellOnly)
    let pages = await caches.open(PAGES)
    let draw = async (key: string) => {
      let res = await pages.match(key)
      if (res?.headers.has(DRAWN)) return res
      await res?.body?.cancel()
    }
    let shell = opts.shelled?.(key)
    return await draw(key) ??
      (shell ? await draw(location.origin + SHELL) : undefined)
  }
  // The page from the network, however long it takes, or the site's page
  // saying why it can't be had. A slow answer is never given up on: the
  // site is slow, and asking again would only add to its load.
  let reached = async (answer: Promise<Response>) => {
    let { failed } = opts
    if (!failed) return answer
    let said = (why: Failure) =>
      new Response(failed(why), {
        status: 503,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        },
      })
    let got: Response
    try {
      got = await answer
    } catch (e) {
      return said({
        state: scope.navigator?.onLine == false ? 'offline' : 'unreachable',
        said: String(e),
      })
    }
    if (got.status < 500 || opts.drew?.(await got.clone().text())) return got
    return said({ state: 'failed', said: `The server answered ${got.status}` })
  }
  let requested = ({ request, preloadResponse }: FetchLike) =>
    preloadResponse?.then((preloaded) => preloaded ?? scope.fetch(request)) ??
      scope.fetch(request)
  let page = async (e: FetchLike) => {
    let req = e.request
    let key = keyOf(req.url)
    let began = performance.now()
    let network = () => {
      let now = scope.fetch(req)
      hear(e, now)
      return reached(now)
    }
    if (unpictured.delete(key)) return network()
    let lookup = kept(key).catch((error) => {
      tell(error)
      return undefined
    })
    let cancel: (() => void) | undefined
    // Offline, a slow picture may be the only way to show this page.
    let offline = scope.navigator?.onLine == false
    let drawn = offline ? await lookup : await Promise.race([
      lookup,
      new Promise<undefined>((done) =>
        cancel = time.after(PICTURE_WAIT, () => done(undefined))
      ),
    ]).finally(() => cancel?.())
    if (!drawn) {
      // No picture was sent, so don't fetch a separate replacement if the
      // cache wakes up later. Let go of the unread picture body instead.
      void lookup.then((res) => res?.body?.cancel()).catch(() => {})
      if (offline || !opts.genericShell || !opts.shelled?.(key)) {
        return network()
      }
      drawn = generic(opts.genericShell)
    }
    // The picture's bootstrap reads its page whole before writing it over
    // the picture, at the address redirects end at, so the page is asked as
    // the bootstrap asks it past a stopped worker (`FRESH`): a site that
    // streams a page to a navigation answers this one whole, and the page
    // is drawn once.
    let asking = scope.fetch(key, {
      mode: 'same-origin',
      credentials: 'same-origin',
      headers: { accept: 'text/html', [FRESH]: '1' },
      cache: 'no-store',
    })
    hear(e, asking)
    let fresh = timed(asking, began)
    // Keep the request alive until the bootstrap can take it. A picture may
    // also close before its bootstrap runs, in which case nobody takes it.
    e.waitUntil(fresh.then(() => {}, () => {}))
    asked.set(key, fresh)
    return drawn
  }
  // The page at `url` as it is now, kept as if it had just been left. One
  // that sends elsewhere (signed out) or fails is not kept.
  let refresh = async (url: string) => {
    let key = keyOf(new URL(url, location.origin).href)
    if (new URL(key).origin != location.origin || shellAt(key) != null) return
    let since = Date.now()
    let now = await scope.fetch(key, {
      credentials: 'same-origin',
      headers: { accept: 'text/html', purpose: 'prefetch' },
      cache: 'no-store',
      signal: AbortSignal.timeout(PUSHED),
    })
    let html = (now.headers.get('content-type') ?? '').includes('text/html')
    await learn(now.headers.get(BUILD_HEADER))
    if (!now.ok || !html || (now.url && pageKey(now.url) != key)) return
    await keep({
      keep: key,
      html: await now.text(),
      build: now.headers.get(BUILD_HEADER) ?? undefined,
      at: since,
      since,
    }, 'push')
  }
  let fresh = (e: FetchLike) => {
    let key = keyOf(e.request.url)
    let held = asked.get(key)
    asked.delete(key)
    if (held) return held
    let now = scope.fetch(e.request)
    hear(e, now)
    return timed(now, performance.now())
  }
  // A file named by its bytes is kept only as its own bytes: never another
  // address's it was sent on to, nor bytes its site says not to keep (an
  // earlier release's name answered with the current sheet).
  let whole = (res: Response) =>
    res.ok && !res.redirected &&
    !/\bno-store\b/.test(res.headers.get('cache-control') ?? '')
  // Files usually prefer the kept bytes. Start the normal fetch of a
  // stylesheet, or of a file a picture's bootstrap holds the page for
  // (`HELD_FILE`), alongside the lookup, though: the page cannot paint without
  // it, and the browser's HTTP cache can answer before Cache Storage does.
  // A bootstrap's held files waited on an iPhone's Cache Storage after a
  // release (T-7577).
  let fileWait = opts.fileWait ?? FILE_WAIT
  let file = async (req: Request, event?: FetchLike) => {
    let network = req.destination == 'style' || req.headers.has(HELD_FILE)
      ? scope.fetch(req)
      : undefined
    let files = caches.open(FILES)
    let lookup = files.then((files) => files.match(req, { ignoreVary: true }))
      .catch((error) => {
        event?.waitUntil(
          tell(error, 'The worker could not read its kept files') ??
            Promise.resolve(),
        )
        return undefined
      })
    let late: ReturnType<typeof setTimeout> | undefined
    let kept = Promise.race([
      lookup,
      new Promise<undefined>((done) =>
        late = setTimeout(() => done(undefined), fileWait)
      ),
    ])
    let first = await (network
      ? Promise.any([
        kept.then((res) => res ? { res, kept: true } : Promise.reject()),
        // A 404, redirect or fallback for an old fingerprint cannot beat
        // the actual kept sheet. Still return it if no kept copy turns up.
        network.then((res) =>
          whole(res) ? { res, kept: false } : Promise.reject()
        ),
      ]).catch(() => undefined)
      : kept.then((res) => res && { res, kept: true }))
      .finally(() => clearTimeout(late))
    if (first?.kept) {
      void network?.then((res) => res.body?.cancel()).catch(() => {})
      return first.res
    }
    void lookup.then((res) => res?.body?.cancel()).catch(() => {})
    let got = first?.res ?? await (network ?? scope.fetch(req))
    if (whole(got)) {
      // Cache Storage consumes the whole body. Let the browser read its
      // branch of the stream while the worker keeps the other one, split
      // now: once `got` is answered the browser reads it, and a response
      // being read cannot be cloned.
      let copy = got.clone()
      let saved = files.then((files) => files.put(req, copy))
      if (event) {
        event.waitUntil(
          saved.catch((error) =>
            tell(error, 'The worker could not keep a release file')
          ),
        )
      } else await saved
    }
    return got
  }
  scope.addEventListener('fetch', (e) => {
    e.waitUntil(
      swept ??= sweep().catch((error) =>
        tell(error, 'The worker could not clear its old pictures')
      ),
    )
    if (
      reports && e.request.method == 'POST' &&
      e.request.url == location.origin + opts.report
    ) return e.respondWith(reports.send(e.request))
    let how = route(e.request, location.origin, opts)
    if (how == 'forget') {
      e.waitUntil(forget())
      if (!pictures && e.request.method == 'GET') e.respondWith(requested(e))
    } else if (how == 'page') {
      e.respondWith(pictures ? page(e) : reached(requested(e)))
    } else if (how == 'fresh') e.respondWith(fresh(e))
    else if (how == 'file') e.respondWith(file(e.request, e))
  })
  // Beside showing the notification, never before it: what was pushed is
  // read again here, and a page that cannot be had leaves the last picture.
  scope.addEventListener('push', (e) => {
    let pushed: unknown
    try {
      pushed = e.data?.json()
    } catch {
      return
    }
    let url = pictures && opts.opens?.(pushed)
    if (url) {
      e.waitUntil(
        refresh(url).catch((e) =>
          tell(e, 'The worker could not keep a pushed page')
        ),
      )
    }
  })
  scope.addEventListener('message', (e) => {
    if (e.data === SKIN_CHANGE) {
      return e.waitUntil(
        clearPictures().catch((error) =>
          tell(error, 'The worker could not clear pictures after a skin change')
        ),
      )
    }
    let said = e.data as Partial<Snapshot> | null
    let failed = (e.data as { [NETWORK]?: unknown } | null)?.[NETWORK]
    if (typeof failed == 'string') {
      unpictured.add(keyOf(failed))
      asked.delete(keyOf(failed))
      return e.ports?.[0]?.postMessage(true)
    }
    let build = (e.data as { [LEARN]?: unknown } | null)?.[LEARN]
    if (typeof build == 'string') return e.waitUntil(taught(build))
    if (
      typeof said?.keep == 'string' && typeof said.html == 'string' &&
      (said.shell == null || typeof said.shell == 'string') &&
      (said.build == null || typeof said.build == 'string')
    ) {
      e.waitUntil(
        keep(said as Snapshot)
          .catch((e) => tell(e, 'The worker could not keep a page'))
          .finally(() => e.ports?.[0]?.postMessage(true)),
      )
    }
  })
}
