// An app's pages and files as a browser is answered them: read from its
// release, woven with the platform's tags, or kept from what its worker said.
import { iconCaching, type IconEnv, unwritten } from './app-icons.ts'
import {
  pageLinksAt,
  partialsFor,
  releaseAssets,
  sharedFiles,
} from './app-release.ts'
import { worn } from './page-corner.ts'
import { pageScript } from './page-script.ts'
import { holding } from '@yaks/blob'
import { prefixOf } from '@yaks/blob/file-root'
import { immutable } from '@yaks/platform/answers'
import { type Who } from '@yaks/platform/caller'
import { cssUrls } from '@yaks/platform/css-urls'
import { type App, type Space } from '@yaks/platform/directory-types'
import { type Assets, type Packing } from '@yaks/platform/fingerprint'
import { type Host } from '@yaks/platform/host'
import { ADDRESS, bearing, styleGuideRead } from '@yaks/platform/routes'
import { asset as siteAsset, client } from '@yaks/platform/site-assets'
import { releaseId } from '@yaks/platform/versions'
import { appFile, fileCache, pageTag, unchanged } from './app-file.ts'
import { assetUrl } from './asset-url.ts'
import * as files from './file-reads.ts'
import { platformPath } from './home-router.ts'
import {
  mapped,
  MAPPED_PAGE_BYTES,
  mapPolicy,
  packedAssets,
  released,
  reported as reportPage,
  weavePage,
} from './hosted-page.ts'
import { installVersion } from './install-icons.ts'
import { assetKept, loadsAsset, moduleAt } from './kept.ts'
import { appApi } from './ladder.ts'
import { type PageCopy } from './page-copy.ts'
import { included, type ReadPartial } from './partials.ts'
import { hasBase, paintedManifest } from './woven.ts'
import { json } from '@yaks/tracker/refused'
import { background, caught, defect, failing } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import { sharing } from '@yaks/workerd/shared'
import { type Clock } from '@yaks/workerd/timing'

type Html = {
  on(
    selector: string,
    handlers: {
      element(el: { getAttribute(name: string): string | null }): void
    },
  ): Html
  transform(res: Response): Response
}
declare let HTMLRewriter: { new (): Html }

/** The deployment an app's pages are served by. */
export type PageEnv = Host & IconEnv & {
  ASSETS: Parameters<typeof pageScript>[0]
}

/** What only the host serving a page can do. */
export type PagesHost<E> = {
  /** The page at an address that holds nothing. */
  nothingHere: (env: E) => Response
  /** The pack of a page's modules, where one is kept. */
  pack: (env: E, roots: string[], assets: Assets) => Promise<Packing | null>
  /** Whether a release was compiled by a toolkit since replaced. */
  stale: (env: E, source: string) => Promise<boolean>
  /** Asks for a release to be made again as itself. */
  remake: (env: E, job: { app: string; source: string }) => Promise<void>
}

/** An app's pages, as {@link appPages} serves them. */
export type AppPages<E> = {
  nothingAt: (pathname: string, env: E) => Response
  refresh: (env: E, space: Space, app: App) => Promise<void> | undefined
  woven: (
    env: E,
    ...args: Tail<Parameters<typeof weavePage>>
  ) => Promise<string>
  reported: (
    env: E,
    ...args: Tail<Parameters<typeof reportPage>>
  ) => Promise<Response>
  asset: (
    req: Request,
    env: E,
    space: Space,
    app: App,
    who: Who,
    path: string,
    at: string,
    c: Clock,
    copy: Promise<PageCopy | null> | null,
    bare?: string,
    sandbox?: () => Promise<string>,
    openPage?: () => void,
  ) => Promise<Response | null>
  kept: (
    req: Request,
    env: E,
    app: App,
    at: string,
    bare: string,
    page: Response,
  ) => Promise<Response>
}

export let pageWithPartials = (page: Response, read: ReadPartial): Response =>
  page.body && page.headers.get('content-type')?.startsWith('text/html')
    ? included(page, read)
    : page

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest
  : never

export let fromAppGuide = (req: Request, path: string): boolean =>
  !bearing(req) && styleGuideRead(req.method, path)

// One of the platform's own scripts, from its assets, asked the way the
// browser asked: its validators ride along, so a page that already holds the
// file is answered 304 and no bytes, where a bare request re-sent the whole
// file on every load.
export let platformFile = (
  req: Request,
  env: Pick<PageEnv, 'ASSETS'>,
  path: string,
): Promise<Response> =>
  env.ASSETS.fetch(
    new Request(new URL(path, req.url), {
      method: req.method,
      headers: [...req.headers].filter(([name]) => name.startsWith('if-')),
    }),
  )

// The store client under a name of its bytes (assets.ts), which never
// changes under it, so the browser keeps it. A page held from before a deploy
// names one this deploy no longer holds, and is sent to the client it has.
export let namedClient = async (
  req: Request,
  env: Pick<PageEnv, 'ASSETS'>,
  path: string,
): Promise<Response> => {
  let file = await platformFile(req, env, `/_yak/_${path.slice(1)}`)
  if (file.status == 404) {
    await file.body?.cancel()
    return new Response(null, {
      status: 302,
      headers: { location: 'client.js' },
    })
  }
  let headers = new Headers(file.headers)
  headers.set('cache-control', immutable['cache-control'])
  return new Response(file.body, { status: file.status, headers })
}

// Report a page's file that loads without reusable bytes, once per app and
// path while the isolate lives (T-3170).
let noticed = new Set<string>()

// One its answer says must not be kept (`no-store`, a picture whose consent
// can be taken back) is a decision, not a miss.
export let mutable = (req: Request, app: App, page: Response): void => {
  if (page.status != 200 || !loadsAsset(req)) return
  // A page answers whoever asks for it as a picture (a script sending an
  // image's headers): it is not a file, and is asked for again by design.
  if (page.headers.get('content-type')?.startsWith('text/html')) return
  let cache = page.headers.get('cache-control')
  if (assetKept(page.headers) || /no-store/i.test(cache ?? '')) return
  let path = new URL(req.url).pathname
  let key = `${app.eid} ${path}`
  if (noticed.has(key) || noticed.size > 1000) return
  noticed.add(key)
  // One bug per app: each of its files so loaded is an occurrence of it.
  defect(
    new Error('A page loads a file by an address the browser asks again'),
    { request: 'asset caching', app: app.eid, path, cache: cache ?? '' },
    { fault: `asset caching ${app.eid}` },
  )
}

// A page served from a release compiled by a toolkit this platform has moved
// on from asks for that release to be made again as itself (@yaks/esbuild/compiler-toolkit,
// remake.ts), after the page is answered: a later page imports the shared
// modules the toolkit makes now. Asked once per release by a kernel
// deployment (its assets binding); an ask that failed is asked again by the
// next page, so a release is never left stale by one refused write (a Store
// still on the last deploy's code refuses the remake's words until it moves).
// When each source was asked, or Infinity once its ask is done: a value, never
// the asking's promise, which settles only in the request that made it
// (@yaks/fp `Scope`). A stale source is asked again after `ASKING`: the
// directory may have accepted the ask while still serving an older toolkit.
let remakes = new WeakMap<PageEnv['ASSETS'], Map<string, number>>()
let ASKING = 60_000

/** An app's pages and files, answered with what `host` lends. */
export let appPages = <E extends PageEnv>(host: PagesHost<E>): AppPages<E> => {
  let nothingAt = (pathname: string, env: E) =>
    appApi(pathname)
      ? json(404, 'not_found', 'no app at that address')
      : host.nothingHere(env)

  let refresh = (
    env: E,
    space: Space,
    app: App,
  ): Promise<void> | undefined => {
    let source = app.source
    if (!source) return
    let refreshed = remakes.get(env.ASSETS) ?? new Map<string, number>()
    remakes.set(env.ASSETS, refreshed)
    let now = env.CLOCK?.now() ?? Date.now()
    if ((refreshed.get(source) ?? -Infinity) > now - ASKING) return
    // A refusal here is the platform's own write refused: every failure is ours.
    // Apart from the page's request: the ask is a directory write, and the
    // page neither waits on it nor reads its own directory lines again for it.
    let work = apart(async () => {
      if (await host.stale(env, source)) {
        await host.remake(env, { app: app.eid, source })
      } else {
        refreshed.set(source, Infinity)
      }
    }).catch((e) => {
      refreshed.delete(source)
      defect(e, {
        request: 'toolkit refresh',
        space: space.slug,
        app: app.slug,
      })
    })
    refreshed.set(source, now)
    for (let old of refreshed.keys()) {
      if (refreshed.size <= 512) break
      refreshed.delete(old)
    }
    background(work)
    return work
  }

  let pageHost = (env: E) => ({
    ...env,
    script: (name: string) => siteAsset(env, name),
    client,
    releaseAssets: (source?: string | null) => releaseAssets(env, source),
    pack: (roots: string[], assets: Assets) => host.pack(env, roots, assets),
    pageLinks: (
      source: string | null | undefined,
      at: string,
      address: string,
      assets?: Assets,
    ) => pageLinksAt(env, { source }, at, address, assets),
    failed: failing('page script'),
    share: sharing,
  })

  let woven = (env: E, ...args: Tail<Parameters<typeof weavePage>>) =>
    weavePage(pageHost(env), ...args)

  let reported = (
    env: E,
    ...args: Tail<Parameters<typeof reportPage>>
  ) => reportPage(pageHost(env), ...args)

  let asset = (
    req: Request,
    env: E,
    space: Space,
    app: App,
    who: Who,
    path: string,
    // Where this app is mounted for the browser that asked, which is what its
    // pages resolve their relative URLs against: `/<app>/`, or `/` when it is
    // the space's front page (T-33040). A sandboxed app's carries its page
    // token as its last segment (installed.ts), and `bare` is the same address
    // without it — what a manifest names, since a home screen keeps it.
    at: string,
    c: Clock,
    // The app's copy its page is filled with, read beside the page's bytes, or
    // null when it fills none (not a page, or a page its own worker asked for).
    copy: Promise<PageCopy | null> | null,
    bare = at,
    // A sandboxed app's page is woven these tags too: its storage (installed.ts
    // `stored`), asked for only once the file turns out to be a page.
    sandbox?: () => Promise<string>,
    openPage?: () => void,
  ) => {
    let prefix = prefixOf(space, app)
    let address = req.headers.get(ADDRESS) ?? req.url
    let partial = partialsFor(env, space, app)
    return appFile(req, path, at, c, {
      cache: fileCache(app),
      fromWorker: bearing(req),
      module: (module) => files.door(env).fetch(new Request(moduleAt(module))),
      rooted: !!app.rooted,
      shared: sharedFiles(app),
      read: (name, range, method, asset) =>
        files.fileBytes(
          env,
          app.eid,
          prefix,
          name,
          app.source ?? '',
          range,
          method,
          asset,
        ),
      guide: {
        title: app.title || app.slug,
        address: new URL(at, address).href,
        read: partial,
      },
      missing: () => host.nothingHere(env),
      unwritten: (retry) => unwritten(req, env, space, app, path, bare, retry),
      links: () => pageLinksAt(env, app, at, address),
      manifest: (got) => paintedManifest(req, got, app),
      iconCache: () => iconCaching(req, env, space, app),
      refresh: () => {
        refresh(env, space, app)
      },
      weave: (original, base, tags, words) =>
        woven(
          env,
          original,
          at,
          bare,
          app,
          tags,
          worn(req, space, app, env, who),
          base,
          address,
          words,
          installVersion(app),
          app.source,
          bearing(req) ? undefined : partial,
          bearing(req) ? 'worker' : 'all',
        ),
      copy,
      sandbox,
      openPage,
    })
  }

  let workerPage = async (
    env: E,
    page: Response,
    app: App,
    at: string,
    bare: string,
    base: string,
    holds: (path: string) => boolean,
    assets: Assets,
  ) => {
    let held = await holding({ stream: page.body! }, MAPPED_PAGE_BYTES)
    if (!(held instanceof Uint8Array)) {
      return released(
        new Response(held.stream, page),
        at,
        bare,
        app.source,
        base,
        holds,
        assets,
        true,
        sharedFiles(app),
      )
    }
    let original = new TextDecoder().decode(held)
    if (hasBase(original)) {
      let href: string | null = null
      await new HTMLRewriter().on('base[href]', {
        element: (el) => {
          href ??= el.getAttribute('href')
        },
      }).transform(new Response(original)).text()
      if (href == null || !URL.canParse(href, base)) {
        return new Response(held, page)
      }
      let resolved = new URL(href, base)
      if (resolved.origin != new URL(base).origin) {
        return new Response(held, page)
      }
      base = resolved.href
    }
    assets = await packedAssets(pageHost(env), original, at, bare, base, assets)
    let generated: string | undefined
    let html = mapped(
      original,
      at,
      bare,
      app.source,
      base,
      holds,
      assets,
      client(),
      (body) => generated = body,
    )
    let headers = new Headers(page.headers)
    await mapPolicy(headers, generated)
    headers.delete('content-length')
    headers.delete('etag')
    return released(
      new Response(html, {
        status: page.status,
        statusText: page.statusText,
        headers,
      }),
      at,
      bare,
      app.source,
      base,
      holds,
      assets,
      false,
      sharedFiles(app),
    )
  }

  // What an app's worker answered, kept by the browser as a file page's loads
  // are (T-3170). The worker writes its own addresses, so its page and its
  // stylesheet are each read for the release's files they name, which move to
  // the release's address, kept for good: a font or a picture the worker's page
  // names is fetched once, not on every page. What it answers with a validator
  // (its `env.FILES`' bytes carry one) is answered 304 when the browser
  // already holds it, which the worker's own fetch of its files could not hear.
  let kept = async (
    req: Request,
    env: E,
    app: App,
    at: string,
    bare: string,
    page: Response,
  ) => {
    if (!['GET', 'HEAD'].includes(req.method) || page.status != 200) return page
    let type = page.headers.get('content-type') ?? ''
    let html = type.startsWith('text/html')
    let css = type.startsWith('text/css')
    let id = releaseId(app.source)
    let base = req.headers.get(ADDRESS) ?? req.url
    let [holds, assets] = id && (html || css) && page.body
      ? await Promise.all([
        files.holding(env, app.source!),
        releaseAssets(env, app.source),
      ]).catch((e) => {
        caught(e, { request: 'release files', app: app.eid })
        return [null, {}] as const
      })
      : [null, {}] as const
    if (html) {
      return holds
        ? workerPage(env, page, app, at, bare, base, holds, assets)
        : page
    }
    if (css && holds) {
      let sheet = cssUrls(
        await page.text(),
        (ref) =>
          assetUrl(ref, at, bare, id!, platformPath, base, holds, assets),
      )
      let headers = new Headers(page.headers)
      headers.delete('content-length')
      headers.set('etag', await pageTag(sheet))
      page = new Response(sheet, { status: page.status, headers })
    }
    let etag = page.headers.get('etag')
    if (etag && unchanged(req, etag)) {
      await page.body?.cancel()
      let headers = new Headers()
      for (let name of ['cache-control', 'etag', 'vary', 'content-type']) {
        let value = page.headers.get(name)
        if (value) headers.set(name, value)
      }
      return new Response(null, { status: 304, headers })
    }
    return page
  }

  return { nothingAt, refresh, woven, reported, asset, kept }
}
