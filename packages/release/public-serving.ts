// The service-bound runtime for public pages and release bytes: the `Site` and
// `Files` entrypoints, over the entrypoint class, directory object and
// documentation pages its host lends.
import { apex, type Host, url } from '@yaks/platform/host'
import { validateListing } from '@yaks/serving/site-validation'
import {
  copyOf,
  EPOCH,
  MEND,
  MEND_PATH,
  regionalOf,
  servingDirectory,
} from '@yaks/directory/directory-copy'
import { pageLine, routePage } from '@yaks/directory/directory-route'
import { doorOf, resending } from '@yaks/durable-object/door'
import { KERNEL } from '@yaks/directory/store-wake'
import type { ChildDoor } from '@yaks/host/children'
import { PLATFORM_STORE } from '@yaks/platform/names'
import {
  PAGE_ROUTE,
  regionalLook,
  regionalSpace,
} from '@yaks/serving/regional-route'
import { elapsed, hop } from '@yaks/workerd/hops'
import {
  background,
  caught,
  failing,
  responding,
  within,
} from '@yaks/workerd/defects'
import { inFlight, sharing } from '@yaks/workerd/shared'
import {
  r2RawObjects,
  releasedBytes,
  releaseIndex,
  servedObjects,
} from '@yaks/platform/bucket'
import { assetsIn, servingIn } from './release-files.ts'
import { releaseReads } from '@yaks/serving/release-reads'
import { drawn } from '@yaks/model/raster'
import { asset, client } from '@yaks/platform/site-assets'
import { clock, timed } from '@yaks/workerd/timing'

import { type EntryCache, purging, stored } from '@yaks/workerd/cache'
import { appCopy } from '@yaks/serving/page-copy'
import { fixed, moduleAt } from '@yaks/serving/kept'
import { immutable } from '@yaks/platform/answers'
import { addressed, releaseId } from '@yaks/platform/versions'
import { readView, type ServingIndex } from '@yaks/platform/release-index'
import { passSite } from '@yaks/serving/public-site-choice'
import { publicPage, type Site as Serving } from '@yaks/serving/public-site'
import { fileRequest, releaseFile } from '@yaks/serving/release-file'
import { servedAppModule } from '@yaks/esbuild/file'
import { keptPack, pagePacks } from '@yaks/esbuild/packs'
import type { Assets, Packing } from '@yaks/platform/fingerprint'
import { releasedAlias } from '@yaks/serving/release-asset'
import { type Region } from '@yaks/serving/regional-route'
import { loopedFromRoot, pageHrefs } from '@yaks/serving/files'
import { page, type Serving as ReleaseConfig } from '@yaks/platform/file-rules'
import { origin } from '@yaks/tracker/report'
import type { ServingCopies } from '@yaks/directory/directory-copy'
import type { Bucket } from '@yaks/blob'
import type { ReleaseEnv } from '@yaks/platform/bucket'
import type { Bindings as Reporting } from '@yaks/workerd/defects'
import type { Purged } from '@yaks/workerd/purge'

type Fetcher = { fetch(req: Request): Promise<Response> }

/** What the public pages' Worker binds. */
export type PublicServingEnv =
  & Pick<Host, 'APEX'>
  & Pick<
    Reporting,
    'ERRORS' | 'ENVIRONMENT' | 'CF_VERSION_METADATA' | 'WORKER_NAME'
  >
  & {
    ASSETS: Fetcher
    BLOBS: Bucket
    RASTER?: Fetcher
    SERVING_COPY?: ServingCopies
    /** Comma-separated rollout spaces. Unset admits every eligible space. */
    REGIONAL_ROUTE_SPACES?: string
    /** The kernel, where the compiler is bound. */
    LEGACY_SITE: {
      refresh(app: string, source: string): Promise<void>
      pack(roots: string[], assets: Assets): Promise<Packing | null>
    }
  }
type Bindings = PublicServingEnv

type ServingEnv =
  & Bindings
  & Pick<ReleaseEnv, 'RELEASE_VIEWS' | 'FILE_CACHE' | 'CLOCK'>

type ServingDir = ReturnType<Serving['directory']>
let openFiles = () => caches.open('Files')
let { configOf, ofRelease } = releaseReads(sharing)
let retained = new WeakMap<ServingDir, ServingEnv>()

let observed = <T>(
  env: Bindings,
  name: string,
  req: Request | undefined,
  retain: Retain,
  work: () => Promise<T>,
) =>
  within(env, { request: name }, work, undefined, {
    retain,
    origin: origin(
      env.WORKER_NAME ?? 'yak-site',
      env.CF_VERSION_METADATA?.id,
      name,
      req,
    ),
  })

let files = (req: Request, env: ServingEnv) => {
  let c = clock()
  let blobs = servedObjects(env)
  return c.counting(async () =>
    timed(
      await releaseFile(req, {
        blobs,
        configOf: (prefix) =>
          env.RELEASE_VIEWS?.get(prefix)?.config ?? configOf(blobs, prefix),
        draw: (svg, eid) => drawn(env, svg, eid, caught),
      }, c),
      c,
      'file_',
    )
  )
}

let cachedFile = (req: Request, env: ServingEnv) =>
  req.method != 'GET' || req.headers.has('range')
    ? files(req, env)
    : stored(openFiles, req, (req) => files(req, env), {
      hold: background,
      failed: failing('Files cache'),
    })

let routing = (
  env: ServingEnv,
  directory: () => ChildDoor,
  req: Request,
  region?: Region,
): ServingDir => {
  let views = new Map<string, ServingIndex>()
  let path = new URL(req.url).pathname
  let send = resending(
    doorOf((req) => directory().fetch(req)),
    {
      report: failing('Site directory'),
    },
  )
  let direct = {
    fetch: (req: Request) => {
      let at = new URL(req.url)
      if (req.headers.has(MEND)) at.searchParams.set('mend', '1')
      let headers = {
        ...Object.fromEntries(req.headers),
        ...req.method == 'POST' && at.pathname == MEND_PATH ? KERNEL : {},
      }
      headers['x-yak-static-query'] = '1'
      headers['x-store'] = PLATFORM_STORE
      hop('hops')
      return elapsed('directory_wait', () =>
        send.consume(
          at.pathname + at.search,
          async (answer) =>
            answer.body
              ? new Response(await answer.arrayBuffer(), answer)
              : answer,
          { method: req.method },
          headers,
        ))
    },
  }
  let copyFirst = fixed(path) || loopedFromRoot(path)
  let dir = servingDirectory(direct, {
    copy: copyOf(env),
    public: true,
    copyFirst,
  })
  let serving: ServingDir = {
    get stale() {
      return dir.stale
    },
    page: async (space, app) => {
      let q = pageLine(space, app, !app, undefined, !!app && page(path))
      let key = q
      let nearby =
        region && !copyFirst && regionalSpace(env.REGIONAL_ROUTE_SPACES, space)
          ? regionalOf(env.SERVING_COPY, region)
          : undefined
      let regional = nearby &&
        await regionalLook(() => nearby.regionalRead(key))
          .catch((
            error,
          ) => (caught(error, { request: 'regional route read', region }),
            null)
          )
      let answer = regional?.answer?.body
      if (answer == null) {
        let req = new Request(
          `http://directory/query?q=${encodeURIComponent(key)}`,
          {
            headers: regional?.reachable
              ? { [PAGE_ROUTE]: JSON.stringify([region, space, app]) }
              : {},
          },
        )
        let read = await dir.fetch(req)
        let epoch = read.headers.get(EPOCH)
        if (!read.ok || epoch == null || !/^\d+$/.test(epoch)) {
          await read.body?.cancel()
          throw Error(
            `Directory route answered ${read.status} without a usable revision`,
          )
        }
        answer = await read.text()
      }
      let route = routePage(answer, space, app)
      await Promise.all(route.views.map(async (index) => {
        try {
          views.set(index.source, await readView(index))
        } catch (error) {
          caught(error, { request: 'read release view', source: index.source })
        }
      }))
      return route
    },
    formerly: () => Promise.resolve(null),
    former: () => Promise.resolve(null),
  }
  retained.set(serving, { ...env, RELEASE_VIEWS: views })
  return serving
}

let partials = new Map<string, string | null>()
// This isolate's pages' packs (@yaks/esbuild/packs).
let packing = pagePacks()
type Legacy = Bindings['LEGACY_SITE']
let warmed = new WeakMap<Legacy, Map<string, number>>()
type ReadFile = ReturnType<ReturnType<Serving['withFiles']>['read']>
let fileHost = (
  env: ServingEnv,
  legacy: Legacy,
): ReturnType<Serving['withFiles']> => {
  let raw = r2RawObjects(env.BLOBS)
  let index = releaseIndex(env)
  let releaseAssets = (source?: string | null) =>
    releaseId(source)
      ? assetsIn(raw, source!, index, env.RELEASE_VIEWS?.get(source!))
      : Promise.resolve({})
  let read: ReturnType<Serving['withFiles']>['read'] =
    (app, prefix) => (path, range, method, asset) =>
      cachedFile(
        fileRequest(app.eid, prefix, path, app.source ?? '', {
          range,
          method,
          asset,
        }),
        env,
      )
  let text = async (read: ReadFile, path: string) => {
    let got = await read('/' + path, null, 'GET', true)
    if (got.ok) return got.text()
    await got.body?.cancel()
    if (got.status == 404) return null
    throw new Error(`${path} answered ${got.status}`)
  }
  return {
    host: {
      APEX: env.APEX,
      ASSETS: env.ASSETS,
      script: (name: string) => asset(env, name),
      client,
      releaseAssets,
      // A page's pack is read here; one not kept yet the kernel makes, where
      // the compiler is bound.
      pack: (roots, assets) =>
        packing(roots, assets, {
          read: (key) => keptPack({ store: raw }, key),
          start: (roots, assets) => legacy.pack(roots, assets),
          hold: (work) =>
            background(
              work.then(() => {}, (e) => caught(e, { request: 'page pack' })),
            ),
        }),
      failed: failing('page script'),
      share: sharing,
      pageLinks: async (source, at, address, assets) => {
        let [serving, files]: [
          ReleaseConfig,
          Awaited<ReturnType<typeof assetsIn>>,
        ] = await Promise.all([
          source
            ? servingIn(raw, source, index, env.RELEASE_VIEWS?.get(source))
            : {},
          assets ??
            (source
              ? assetsIn(raw, source, index, env.RELEASE_VIEWS?.get(source))
              : {}),
        ])
        return pageHrefs(
          address,
          at,
          serving.assets,
          (name) => Object.hasOwn(files, name),
        )
      },
    },
    read,
    copy: (app, prefix, req, mount) =>
      appCopy(
        (path) => text(read(app, prefix), path),
        ofRelease,
        prefix,
        req,
        mount,
      )
        .catch((
          error,
        ) => (caught(error, { request: 'page copy', app: app.eid }), null)),
    partial: (app, prefix) => (path) =>
      ofRelease(
        partials,
        prefix,
        () => text(read(app, prefix), path),
        `${prefix}/${path}`,
      )
        .catch((
          error,
        ) => (caught(error, { request: 'page partial', app: app.eid }), null)),
    asset: (req, asset) =>
      releasedBytes(req, env, asset, immutable['cache-control']),
    alias: (req, app, at, path, page) =>
      releasedAlias(
        req,
        () => releaseAssets(app.source),
        (sha) => raw.open(addressed(sha)),
        at,
        path,
        page,
      ),
    // An app's compiled module, from the Files cache under the key Files
    // keeps it by, so a page's preloads after the first visit read no bucket.
    module: (module) =>
      stored(
        openFiles,
        new Request(moduleAt(module)),
        async () =>
          await servedAppModule(raw, module) ??
            new Response('not found', { status: 404 }),
        {
          hold: background,
          failed: failing('Files cache'),
        },
      ),
    refresh: (_space, app) => {
      if (!app.source) return
      let seen = warmed.get(legacy) ?? new Map<string, number>()
      warmed.set(legacy, seen)
      let source = app.source
      let at = Date.now()
      if ((seen.get(source) ?? -Infinity) > at - 60_000) return
      seen.set(source, at)
      if (seen.size > 512) seen.delete(seen.keys().next().value!)
      background(
        inFlight(seen, source, async () => {
          let { stale } = await import('./stale.ts')
          if (await stale(env, source)) {
            await legacy.refresh(app.eid, source)
          } else {
            seen.set(source, Infinity)
          }
        }).catch((error) => {
          seen.delete(source)
          caught(error, { request: 'toolkit refresh', app: app.eid })
        }),
      )
    },
  }
}

let host = (env: Bindings, directory: () => ChildDoor): Serving => {
  let local = { ...env, FILE_CACHE: openFiles }
  return {
    APEX: env.APEX,
    directory: (req, region) => routing(local, directory, req, region),
    withFiles: (dir) => fileHost(retained.get(dir) ?? local, env.LEGACY_SITE),
  }
}

type Retain = (work: Promise<void>) => void
type Context = { cache?: EntryCache }

/** What the entrypoints take of the Worker they stand in. */
export type PublicServingHost<E extends PublicServingEnv> = {
  /** the runtime's entrypoint class (`WorkerEntrypoint`) */
  base: new () => { env: E; ctx: Context }
  /** keeps work going behind an answer (`waitUntil`) */
  retain: Retain
  /** the platform directory's stack, found again at each request */
  directory: (env: E) => ChildDoor
  /** the documentation page at a path, or null where there is none */
  docs: (
    req: Request,
    env: E,
    path: string,
  ) => Promise<Response | null>
}

let documentation = async <E extends PublicServingEnv>(
  req: Request,
  env: E,
  docs: PublicServingHost<E>['docs'],
  c: ReturnType<typeof clock>,
) => {
  let path = new URL(req.url).pathname
  let root = `/${encodeURIComponent(apex(env))}`
  if (!path.startsWith(`${root}/docs`)) return null
  let name = path.slice(root.length)
  // Its reads of the deploy's files, summed apart: a colo's first read of a
  // file is most of a page that is not yet kept there.
  let read = c.sum('assets')
  let files = {
    ...env,
    ASSETS: { fetch: (req: Request) => read(() => env.ASSETS.fetch(req)) },
  }
  let page = await c.time(
    'static',
    () => docs(new Request(url(env, name)), files, name),
  )
  if (
    !page || page.status != 200 || page.headers.has('set-cookie') ||
    page.headers.get('cache-control')?.includes('no-store')
  ) {
    await page?.body?.cancel()
    return null
  }
  // Drawn from the deploy's markdown alone, so no directory write purges it.
  return validateListing(req, page, undefined, [])
}

/** The `Site` entrypoint: a public page, or word that the kernel answers it. */
export type SiteEntry = new () => {
  fetch(req: Request): Promise<Response>
  purge(tags: string[]): Promise<Purged>
}

/** The `Files` entrypoint: a release's file, kept in the colo. */
export type FilesEntry = new () => { fetch(req: Request): Promise<Response> }

/** The entrypoints of the Worker that serves public pages and release bytes. */
export let publicServing = <E extends PublicServingEnv>(
  { base, retain, directory, docs }: PublicServingHost<E>,
): { Site: SiteEntry; Files: FilesEntry } => {
  class Site extends base {
    fetch(req: Request) {
      let { env } = this
      return observed(env, 'Site fetch', req, retain, () => {
        let c = clock()
        return c.counting(async () => {
          let answer = await documentation(req, env, docs, c) ??
            await publicPage(req, host(env, () => directory(env)), c)
          if (!answer) return passSite()
          answer.headers.set(
            'x-yak-site-version',
            env.CF_VERSION_METADATA?.id ?? '',
          )
          return timed(answer, c, 'site_')
        })
      })
    }

    purge(tags: string[]) {
      return observed(
        this.env,
        'Site purge',
        undefined,
        retain,
        () => purging(this.ctx.cache)(tags),
      )
    }
  }

  class Files extends base {
    fetch(req: Request) {
      return observed(this.env, 'Files fetch', req, retain, async () => {
        let at = Date.now()
        let answer = await responding(
          () => cachedFile(req, { ...this.env, FILE_CACHE: openFiles }),
          { request: 'Files fetch' },
        )
        answer.headers.set('x-yak-files-time', String(Date.now() - at))
        return answer
      })
    }
  }

  return { Site, Files }
}
