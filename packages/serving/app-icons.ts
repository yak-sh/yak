// An app's icon and manifest: the release's own, else the art generated for
// it, else its monogram or the platform's tile.
import { releaseAssets } from './app-release.ts'
import { type FileEnv } from './file-reads.ts'
import { monogram } from '@yaks/dashboard/monogram'
import { generatedIconKey } from '@yaks/model/app-icon'
import { immutable } from '@yaks/platform/answers'
import { r2RawObjects } from '@yaks/platform/bucket'
import { type App, type Space } from '@yaks/platform/directory-types'
import { type Assets } from '@yaks/platform/fingerprint'
import {
  iconAt,
  iconVersion,
  MANIFEST,
  markVersion,
} from '@yaks/platform/routes'
import { fileCache, unchanged } from './app-file.ts'
import { etagOf } from './asset-response.ts'
import { browserImmutable } from './kept.ts'
import { manifesting, paintedColors } from './woven.ts'
import { caught } from '@yaks/workerd/defects'

/** The deployment an icon is read from: the release's files, and the
 * platform's own assets for the tile an app without one wears. */
export type IconEnv = FileEnv & {
  ASSETS: { fetch(req: Request): Promise<Response> }
}

/** What an image load of an app's icon names. */
export type IconAsked = {
  named: boolean
  at: (mount: string) => string
  etag: string | null
  cache: string
}

// Icons named by their inputs can stay in the browser across page swaps.
// Unversioned requests and addresses from an earlier release revalidate.
// The release file an icon is drawn from: its icon.png, or else its icon.svg,
// which Files draws at icon.png (files.ts `icon`) and tags with the SVG's own
// version.
let iconFile = async (env: IconEnv, app: App) => {
  let assets: Assets = await releaseAssets(env, app.source)
  return assets['icon.png'] ?? assets['icon.svg']
}

let iconArt = async (env: IconEnv, app: App) => (await iconFile(env, app))?.sha

export let iconAddress = async (
  env: IconEnv,
  space: Space,
  app: App,
  mount: string,
): Promise<string> => iconAt(mount, app, space, await iconArt(env, app))

// The version an icon's address names, so a browser may keep it: the list's
// mark (`display`, @yaks/platform/routes `appMark`) or the home screen's icon
// (`iconAt`). None for a mark the app has nothing to name by yet.
let iconNamed = async (
  env: IconEnv,
  space: Space,
  app: App,
  display: boolean,
) =>
  display
    ? app.version && !app.source ? null : markVersion(app)
    : iconVersion(app, space, await iconArt(env, app))

export let iconCaching = async (
  req: Request,
  env: IconEnv,
  space: Space,
  app: App,
): Promise<string> => {
  let q = new URL(req.url).searchParams
  let display = q.has('display')
  let version = await iconNamed(env, space, app, display)
  return version && q.get('v') == version
    ? display || app.access != 'public'
      ? browserImmutable
      : immutable['cache-control']
    : fileCache(app)
}

// What an image load of the icon names: whether its address names the
// current version (or there is none to name yet), where it is named, and,
// for a worker handing over the release's own icon (its icon.png, or its
// icon.svg drawn), that file's tag and how long it is kept.
export let iconAsked = async (
  req: Request,
  env: IconEnv,
  space: Space,
  app: App,
): Promise<IconAsked> => {
  let q = new URL(req.url).searchParams
  let display = q.has('display')
  let version = await iconNamed(env, space, app, display)
  let own = await iconFile(env, app)
  return {
    named: version == null || q.get('v') == version,
    at: (mount: string) =>
      `${mount}icon.png?${display ? 'display&' : ''}v=${
        encodeURIComponent(version ?? '')
      }`,
    etag: own ? etagOf(own.original.slice(0, 24)) : null,
    cache: await iconCaching(req, env, space, app),
  }
}

// The two addresses the kernel answers for an app that wrote neither file
// (T-34493), so the links @yaks/serving/woven `pinned` wove in are never
// dead. Both are the fallback and nothing more: an app with its own `icon.png`
// or its own `manifest.webmanifest` is served that, and one with an icon.svg
// is served its drawing (files.ts `icon`), because this is only reached where
// the files door had nothing.
//
// Apps without a release icon wear their generated artwork. While it is
// pending, lists wear an app monogram and installers wear the platform tile.
export let unwritten = async (
  req: Request,
  env: IconEnv,
  space: Space,
  app: App,
  path: string,
  at: string,
  retry: boolean = false,
  publicWorker: boolean = false,
): Promise<Response | null> => {
  if (path == '/icon.png') {
    let display = new URL(req.url).searchParams.has('display')
    let cache = await iconCaching(req, env, space, app)
    let drawn = app.generatedIcon && await r2RawObjects(env.BLOBS).open(
      generatedIconKey(space, app),
    )
    if (drawn) {
      let etag = etagOf(drawn.version)
      let headers = {
        'content-type': 'image/png',
        'cache-control': retry ? 'no-store' : cache,
        etag,
      }
      if (unchanged(req, etag)) {
        return new Response(null, { status: 304, headers })
      }
      return new Response(req.method == 'HEAD' ? null : await drawn.read(), {
        headers: {
          ...headers,
          'content-length': String(drawn.size),
        },
      })
    }
    if (app.generatedIcon) {
      caught(new Error('Generated app icon is missing'), {
        request: 'app icon',
        app: app.eid,
      })
    }
    if (display) {
      return new Response(
        req.method == 'HEAD' ? null : monogram(app.title || app.slug, app.eid),
        {
          headers: {
            'content-type': 'image/svg+xml',
            'cache-control': retry || app.generatedIcon ? 'no-store' : cache,
          },
        },
      )
    }
    let tile = await env.ASSETS.fetch(
      new Request(new URL('/connector-512.png', req.url), {
        method: req.method,
      }),
    )
    if (!tile.ok) return null
    return new Response(tile.body, {
      headers: {
        'content-type': 'image/png',
        'cache-control': retry || app.generatedIcon ? 'no-store' : cache,
      },
    })
  }
  if (path != `/${MANIFEST}`) return null
  let icon = await iconAddress(env, space, app, at)
  let painted = paintedColors(new URL(req.url))
  let name = publicWorker
    ? { slug: app.slug, theme: app.theme, splash: app.splash }
    : app
  return new Response(
    req.method == 'HEAD'
      ? null
      : JSON.stringify(manifesting(name, at, icon, painted), null, 2),
    {
      headers: {
        'content-type': 'application/manifest+json',
        'cache-control': fileCache(app),
      },
    },
  )
}
