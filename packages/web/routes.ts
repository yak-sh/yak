import { application } from './app.ts'
// The routes facet, exported as `@yaks/web/routes`: the addresses a person
// opens in a browser. `/` is the root canvas, and each entity is at its own id — `/T-9`, or `/%23abc123` for one the
// store has not numbered. Every one of them answers the same page, and the app
// reads the address and draws the rest (main.tsx).
//
// The id routes are one prefix per series letter the vocabulary uses, in both
// cases. Any other path is a name an id may be written as (`/lemon-cake`, an
// alias), resolved the way every door resolves an id (Graph.address): the page
// when it names an entity, and the same page answered 404 when it names
// nothing, which the app draws as its 404 face. That route is a catch-all, and
// @yaks/api lets the route naming a path most closely answer it, so `/query`,
// `/ws` and every other plugin's route stay theirs.
//
// `/web/*` is what that page loads: the canvas (./canvas.ts), its stylesheet (@yaks/ui's in its default theme and skin, then this
// package's own), icons and manifest. The vocabulary is @yaks/api's `/vocab`.
//
// The page (./page.ts) carries the tracker's page reporter (@yaks/tracker/page)
// inline, ahead of its own code, as yaks.app weaves it into every app's page
// (workers/yak/page-script.ts). What it catches it posts to `/api/report`,
// which is yaks.app's report door (@yaks/tracker/report `door`) handing each
// break to the host's own telemetry.

import { queryRedirect } from '@yaks/query'
import { applier, type Authenticate, type Route } from '@yaks/api'
import { IDEMPOTENCY, PERSON_OUTBOX } from '@yaks/api/headers'
import type { Graph, ReadOpts } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { addressId } from '@yaks/id'
import type { Vocab } from '@yaks/vocab'
import { type Kept, kept } from '@yaks/cli/page'
import { OUTDATED, RUNS, strong } from './outlived.ts'
import { made, viewPages } from './canvas.ts'
import { pageRedirect } from './addresses.ts'
import { dressing, page as html } from './page.ts'
import { served } from './assets.ts'
import { preload } from './preload.ts'
import { person } from '@yaks/cli/host'
import type { Config } from '@yaks/cli/config'
import { type Context, door, flood, thrown } from '@yaks/tracker/report'
import type { Vault } from '@yaks/secrets'
import { authorization } from './authorize.ts'

/** What this facet reads off the host it is composing into: the vocabulary
 * its plugins loaded, and the graph a name is resolved in. */
export type Hosting = {
  config?: Config
  vocab: Vocab
  graph: Graph
  who?: Authenticate
  vault?: Vault
  /** aborts as the host closes, ending the app's build if it is still going */
  stopping?: AbortSignal
  /** where the page and the app's build are handed to start ahead of the
   * first request, as the host warms (@yaks/host `Host.early`) */
  early?: (make: () => Promise<unknown>) => void
  /** the host's telemetry, where what a page reports is sent */
  report?: (error: unknown, context?: Partial<Context>) => unknown
}

/** Every letter an id's page path can start with, in both cases. Any letter:
 * the number names the entity, and an id keeps the letter it was printed with
 * after its entity's components change. */
export let letters: string[] = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
  .flatMap((l) => [l, l.toLowerCase()])

// Whether a path names an entity to whoever asks: one segment, resolved to an
// eid the graph holds, alive or deleted (a deleted entity's page reads its
// history), read as the API's doors read for that person, so what their scope
// hides answers 404 as a name nothing carries does. A name no plugin resolves
// is taken as an eid, and one a plugin recognises but finds naming nothing is
// refused: both are no entity.
let names = async (
  graph: Graph,
  path: string,
  opts: ReadOpts,
): Promise<boolean> => {
  let id = addressId(decodeURIComponent(path.slice(1)))
  if (!id || id.includes('/')) return false
  try {
    let eid = (await graph.address([id], undefined, opts)).get(id) ?? id
    return (await graph.get([eid], undefined, opts)).length > 0
  } catch {
    return false
  }
}

// The page's bundle, one per host, which its routes serve and its filter
// compares a page's against. Made as the host warms, once it listens, so the
// first page load finds it built and the listening waits on none of the views.
let bundles = new WeakMap<Hosting, Kept>()
let bundle = (host: Hosting, options: Options): Kept => {
  let built = bundles.get(host) ?? kept(
    '/web/app.js',
    'text/javascript; charset=utf-8',
    (signal) => made(host.config?.plugins ?? [], options, signal),
    { early: host.early, closing: host.stopping },
  )
  bundles.set(host, built)
  return built
}

/**
 * Whether `request` is the socket of a page running older code than the
 * bundle tagged `now`. A page names the tag it loaded with (./outlived.ts
 * `running`); one that names none is a page from before it did, told by its
 * browser's `origin`, which a terminal or extension never sends as http(s).
 * Never before the bundle is made, nor for a page that cannot tell its tag. A
 * tag a proxy weakened (`W/`) names the same bundle (./outlived.ts `strong`).
 *
 * ```ts
 * import { behind } from '@yaks/web/routes'
 * import { equal } from '@yaks/testing'
 *
 * let ws = (query: string, origin?: string) =>
 *   new Request(`https://box.example/ws${query}`, {
 *     headers: origin ? { origin } : {},
 *   })
 * let page = 'https://box.example'
 * equal(behind(ws('?runs="a"'), '"b"'), true)
 * equal(behind(ws('?runs="b"'), '"b"'), false)
 * equal(behind(ws('?runs=W/"b"'), '"b"'), false)
 * equal(behind(ws('?runs='), '"b"'), false)
 * equal(behind(ws('', page), '"b"'), true)
 * equal(behind(ws(''), '"b"'), false)
 * equal(behind(ws('', 'chrome-extension://abc'), '"b"'), false)
 * equal(behind(ws('?runs="a"'), undefined), false)
 * ```
 */
export let behind = (request: Request, now: string | undefined): boolean => {
  let url = new URL(request.url)
  if (url.pathname != '/ws' || !now) return false
  let runs = url.searchParams.get(RUNS)
  if (runs != null) return !!runs && strong(runs) != now
  return /^https?:/.test(request.headers.get('origin') ?? '')
}

/** Refuses the socket of a page running older code than the bundle served
 * now ({@link behind}): the page reloads on that refusal (@yaks/browse
 * live.ts), onto the code that reads what the server now sends. */
export let filter =
  (host: Hosting, options: Options = {}) => (request: Request): void => {
    if (!behind(request, bundle(host, options).tag())) return
    throw Object.assign(new Refused(OUTDATED.message), { name: OUTDATED.name })
  }

/** The page at every entity's address, and `/web/*`. */
export type Options = { home?: { title: string; query: string }; app?: string }

export let routes = (host: Hosting, options: Options = {}): Route[] => {
  // Made as the host warms.
  let cached = kept('/', 'text/html; charset=utf-8', html, {
    early: host.early,
  })
  // Breaks a minute this app's pages may report, all together: a page in a
  // render loop that throws every frame must not file one a frame.
  let over = flood(30)
  let owner = () =>
    person({
      graph: host.graph,
      config: host.config ?? { db: ':memory:', plugins: [] },
    })
  let app = () => application(host.config?.plugins ?? [], options.app)
  let pages: Promise<Set<string>> | undefined
  let dashboard = () =>
    pages ??= app().then(async (chosen) =>
      new Set([
        ...chosen.pages?.(host.vocab) ?? [],
        ...chosen.pages ? await viewPages(host.config?.plugins ?? []) : [],
      ])
    )
  let known = async (path: string, request: Request) => {
    if (
      host.config && /^\/[a-z][a-z0-9-]*$/.test(path) &&
      (await dashboard()).has(path)
    ) {
      return true
    }
    let person = (await host.who?.(request))?.by ?? null
    return names(host.graph, path, { person })
  }
  let moved = (location: string) =>
    new Response(null, {
      status: 308,
      headers: { location },
    })
  let page = async (request: Request) => {
    let url = new URL(request.url)
    if (url.pathname == '/') {
      let legacy = pageRedirect(url)
      if (legacy && await known(new URL(legacy, url).pathname, request)) {
        return moved(legacy)
      }
      let query = queryRedirect(url)
      if (query) return moved(query)
    }
    return preload(await cached(request))
  }
  let named = async (request: Request) => {
    if (await known(new URL(request.url).pathname, request)) {
      return page(request)
    }
    let lost = await page(new Request(request.url))
    return new Response(lost.body, { status: 404, headers: lost.headers })
  }
  return [
    ...host.vault && host.vocab.comp('connection')
      ? [authorization({ ...host, vault: host.vault })]
      : [],
    { method: 'GET', path: '/*', handle: named },
    {
      method: 'GET',
      path: '/',
      handle: page,
      says: 'the canvas: open it in a browser',
    },
    {
      method: 'GET',
      path: '/inspect',
      handle: (request) => {
        let url = new URL(request.url)
        url.pathname = '/'
        return moved(
          pageRedirect(url) ?? queryRedirect(url) ??
            '/' + url.search + url.hash,
        )
      },
    },
    {
      method: 'POST',
      path: '/web/apply',
      handle: async (request) => {
        let by = await owner()
        // This door is the configured person's keyboard, in both web and TUI.
        // The API owns admission, stamps and writes; the page owns attribution.
        // A graph that names no person has no keyboard here to write as.
        if (!by) {
          throw new Refused(
            'This graph names no person for its page to write as',
          )
        }
        let via = await host.who?.(request)
        let writer = { by, via: via?.via ?? via?.by }
        return applier({
          graph: host.graph,
          authenticate: () => writer,
          receiptActor: request.headers.get(IDEMPOTENCY)?.startsWith(
              PERSON_OUTBOX,
            )
            ? { by }
            : undefined,
        }).apply(request)
      },
    },
    {
      method: 'GET',
      path: '/web/owner',
      handle: async () => Response.json({ owner: await owner() }),
    },
    {
      method: 'POST',
      path: '/api/report',
      // Whoever is looking at the page is the configured person.
      handle: door({
        flooding: () => over('page'),
        file: async (b) => {
          let by = await owner()
          await host.report?.(...thrown(b, by ? { user_id: by } : {}))
        },
      }),
    },
    { method: 'GET', path: '/%23*', handle: page },
    ...letters.flatMap((l): Route[] => [
      { method: 'GET', path: `/${l}-*`, handle: page },
      { method: 'GET', path: `/${l}`, handle: page },
    ]),
    { method: 'GET', path: '/web/app.js', handle: bundle(host, options) },
    ...served(dressing(app), '/web/'),
  ]
}
