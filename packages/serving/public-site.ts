import { LANGUAGE, language, languageAt } from '@yaks/copy'
import { mode, reads } from '@yaks/member'
import { appFile, fileCache, reporting } from './app-file.ts'
import { apiOut } from './asset-url.ts'
import * as fileRules from '@yaks/platform/file-rules'
import * as files from './files.ts'
import { covered } from './home-router.ts'
import { weavePage } from './hosted-page.ts'
import { browserImmutable, keep, kept, personal, visitor } from './kept.ts'
import { immutable } from '@yaks/platform/answers'
import { door, indexes, type Looks, type Reading, rung } from './ladder.ts'
import type { Host } from '@yaks/platform/host'
import {
  ADDRESS,
  API_AT,
  foreign,
  handedOff,
  hostOf,
  MOUNT,
  SIGNIN_PAGE,
} from '@yaks/platform/routes'
import { sandboxed, tokenOf } from '@yaks/platform/installs'
import { assetPath, fingerprintPath, releaseId } from '@yaks/platform/versions'
import { badged, paintedManifest } from './woven.ts'
import { prefixOf } from '@yaks/platform/file-root'
import type { Assets } from '@yaks/platform/fingerprint'
import type { PageCopy } from './page-copy.ts'
import type { Region } from './regional-route.ts'
import { EDGE_REGION, regionOf } from './regional-route.ts'
import { installFile, installVersion } from './install-icons.ts'
import { storeName } from '@yaks/platform/names'
import { versionedAsset } from './release-asset.ts'
import type { AppModule } from '@yaks/esbuild/file'

type PageApp = Parameters<typeof weavePage>[4]
type Space = Parameters<typeof badged>[0] & {
  eid: string
  slug: string
  store: string
  trashed?: unknown
}
type App = PageApp & NonNullable<Reading['app']> & {
  source?: string | null
  worker?: string | null
  first: string[]
  publishing?: boolean
  fence?: string | null
  preview?: Parameters<typeof badged>[1]['preview']
  rooted?: boolean | null
  generatedIcon?: string | null
  files?: string | null
}
type Route = { space: Space | null; app: App | null; home: App | null }

type Directory =
  & Pick<Looks<Route>, 'page' | 'former' | 'formerly' | 'transferred'>
  & {
    stale?: boolean
  }

type Clock = Parameters<typeof appFile>[3]
type HostPage = Parameters<typeof weavePage>[0]
type ReadFile = Parameters<typeof appFile>[4]['read']
export type Site = Host & {
  directory(req: Request, region?: Region): Directory
  withFiles(dir: Directory): {
    host: HostPage
    read(app: App, prefix: string): ReadFile
    copy(
      app: App,
      prefix: string,
      req: Request,
      mount: string,
    ): Promise<PageCopy | null>
    partial(app: App, prefix: string): Parameters<typeof weavePage>[12]
    asset(
      req: Request,
      asset: NonNullable<Assets[string]>,
    ): Promise<Response | null>
    alias(
      req: Request,
      app: App,
      at: string,
      path: string,
      page: Response,
    ): Promise<Response>
    refresh(space: Space, app: App): void
    /** A compiled module by its name and batch (@yaks/esbuild/file). */
    module(module: AppModule): Promise<Response>
  }
}

let nobody = { person: null, role: null }
let missed = () => new Response(null, { status: 404 })
let namedAsset = async (
  req: Request,
  part: string,
  app: App,
  read: ReadFile,
  site: ReturnType<Site['withFiles']>,
  c: Clock,
) => {
  let fingerprint = fingerprintPath(part)
  if (fingerprint) {
    let path = fileRules.decoded(fingerprint.path)
    if (!path || fileRules.inside(path)) return null
    let index = await site.host.releaseAssets(app.source)
    let asset = index[path.slice(1)]
    return asset?.sha == fingerprint.sha && !asset.module
      ? site.asset(req, asset)
      : null
  }
  let versioned = assetPath(part)
  if (!versioned || versioned.release != releaseId(app.source)) return null
  let out = apiOut(versioned.path)
  if (out) {
    return new Response(null, {
      status: 302,
      headers: {
        location: out + new URL(req.url).search,
        'cache-control': browserImmutable,
      },
    })
  }
  let asked = new URL(req.headers.get(ADDRESS) ?? req.url).pathname
  let mount = asked.slice(0, asked.indexOf('/api/assets/') + 1)
  return versionedAsset(
    req,
    app.source!,
    versioned.path,
    c,
    mount,
    read,
    immutable['cache-control'],
  )
}

/** Read with the gateway's route ladder and render with the gateway's
 * release reader. Null hands over routes owned by the kernel, including
 * workers, access grants, and older releases that need authorization. */
export let publicPage = async (
  request: Request,
  site: Site,
  c: Clock,
): Promise<Response | null> => {
  let address = new URL(request.url)
  if (request.method != 'GET' || personal(request.url)) return null
  let req = visitor(request.url)
  if (!req) return null
  let original = new URL(req.url)
  let host = hostOf(req, site)
  let region = regionOf(request.headers.get(EDGE_REGION))
  if (foreign(host, site) || handedOff(host, original.pathname, site)) {
    return null
  }
  let dir = site.directory(req, region)
  let { pathname, search } = new URL(req.url)
  let step = await rung({
    host: hostOf(req, site),
    method: req.method,
    pathname,
    search,
    mount: req.headers.get(MOUNT),
  }, {
    kept: () => Promise.resolve(null),
    page: (space, app, path) => dir.page(space, app, path),
    formerly: (space) => dir.formerly(space),
    former: (space, app) => dir.former(space, app),
    transferred: dir.transferred &&
      ((space, app) => dir.transferred!(space, app)),
  }, site)
  if (step.to != 'app' || (!step.read.app && pathname != '/')) return null
  let { app, space, path, bare } = step
  if (
    (app.access != 'public' && app.access != 'open') || sandboxed(app) ||
    app.worker !== '' || !releaseId(app.source) || app.fence ||
    app.publishing ||
    tokenOf(path) ||
    (dir.stale && app.access != 'public') ||
    (!step.front && covered(step.read.home, pathname))
  ) return null
  // The app's sign-in page is the kernel's to draw: here it would be answered,
  // and kept, as the app's own page.
  if (
    path == SIGNIN_PAGE || path == '/icon.png' || path == '/calendar.ics' ||
    /^\/calendar\/[a-zA-Z0-9_-]+\.ics$/.test(path) ||
    installFile(path)
  ) return null
  if (app.rooted && files.loopedFromRoot(path)) return null
  let target = door({
    path,
    method: req.method,
    who: nobody,
    access: mode(app.access),
  })
  if (
    target.to != 'api' && (target.to != 'page' || target.form != null ||
      target.seen != 'page')
  ) return null
  let serving = site.withFiles(dir)
  let prefix = prefixOf(space, app)
  let read = serving.read(app, prefix)
  let partial = serving.partial(app, prefix)
  let at = req.headers.get(ADDRESS) ?? req.url
  let lang = language(address.searchParams.get(LANGUAGE))
  let copyReq = lang ? new Request(languageAt(req.url, lang), req) : req
  let api = req.headers.get(API_AT)
  let page = target.to == 'api'
    ? await namedAsset(req, target.door, app, read, serving, c)
    : await appFile(req, path, bare, c, {
      read,
      guide: {
        title: app.title || app.slug,
        address: new URL(bare, at).href,
        read: partial ?? (() => Promise.resolve(null)),
      },
      copy: fileRules.page(path)
        ? serving.copy(app, prefix, copyReq, bare)
        : null,
      cache: fileCache(app),
      shared: reads(mode(app.access), null),
      rooted: !!app.rooted,
      fromWorker: false,
      missing: missed,
      unwritten: () => Promise.resolve(null),
      links: () => serving.host.pageLinks(app.source, bare, at),
      manifest: (got) => paintedManifest(req, got, app),
      iconCache: () => Promise.resolve(fileCache(app)),
      refresh: () => serving.refresh(space, app),
      module: (module) => serving.module(module),
      weave: (original, base, tags, words) =>
        weavePage(
          serving.host,
          original,
          bare,
          bare,
          app,
          tags,
          {
            ...badged(space, app, site, req.headers.get(ADDRESS)),
            ...(api ? { api } : {}),
          },
          base,
          at,
          words,
          installVersion(app),
          app.source,
          partial,
        ),
    })
  if (!page) return null
  if (indexes(pathname, page.status)) {
    await page.body?.cancel()
    return null
  }
  if (target.to != 'api') page = await serving.alias(req, app, bare, path, page)
  let out = keep(
    reporting(page, req, bare, app),
    {
      space,
      app,
      seen: {
        space: space.slug,
        handle: space.store,
        app: app.eid,
        slug: app.slug,
        store: storeName(space, app),
        stranger: true,
      },
    },
    target.to == 'api'
      ? [200, 302, 404]
      : page.status == 308
      ? [308]
      : undefined,
  )
  return kept(out, false, original.pathname, !dir.stale)
}
