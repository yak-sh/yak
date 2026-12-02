import { generatedIconKey } from '@yaks/platform/app-icon'
import { spaceHost } from '@yaks/platform/host'
import {
  framedIcon,
  hasArtwork,
  ICON_NAMES,
  type IconRender,
  installFile,
  installIcon,
  installManifest,
  manifestIcons,
} from '@yaks/platform/install-icons'
import { ADDRESS, MANIFEST } from '@yaks/platform/routes'
import { manifesting, paintedColors } from '@yaks/platform/woven'
import { releaseId } from '@yaks/platform/versions'
import { mode, reads } from '@yaks/member'
import { immutable } from '@yaks/platform/kept'
import { caught } from './defects.ts'
import type { App, Space } from './directory.ts'
import type { Env } from './env.ts'
import { fileBytes, prefixOf } from './files.ts'
import { r2RawObjects, releaseIndex } from './lib/objects.ts'
import { pictured } from './raster.ts'
import { assetsIn } from './release.ts'

export let installVersion = (app: App) =>
  `1.${releaseId(app.source) ?? app.version ?? ''}.${app.generatedIcon ?? ''}`

let installRead = async (env: Env, space: Space, app: App, at: URL) => {
  let source = app.source
  let assets = source && releaseId(source)
    ? await assetsIn(
      r2RawObjects(env.BLOBS),
      source,
      releaseIndex(env),
      env.RELEASE_VIEWS?.get(source),
    )
    : null
  let conventional = assets
    ? ICON_NAMES.filter((path) => assets[path])
    : ICON_NAMES
  return {
    at,
    conventional: conventional.map((path) => '/' + path),
    read: async (path: string) => {
      let file = await fileBytes(
        env,
        app.eid,
        prefixOf(space, app),
        path,
        app.source ?? '',
        undefined,
        'GET',
        true,
      )
      if (file.status < 500) return file
      await file.body?.cancel()
      throw new Error(`Install asset read failed (${file.status})`)
    },
    generated: async () => {
      if (!app.generatedIcon) return null
      let file = await r2RawObjects(env.BLOBS).open(
        generatedIconKey(space, app),
      )
      return file && new Response(await file.read(), {
        headers: { 'content-type': 'image/png' },
      })
    },
  }
}

export let hasInstallArtwork = async (env: Env, space: Space, app: App) => {
  let at = new URL(`https://${spaceHost(env, space.slug)}/${app.slug}/`)
  return hasArtwork(await installRead(env, space, app, at))
}

export let installWarning = async (env: Env, space: Space, app: App) => {
  try {
    if (app.version && !await hasInstallArtwork(env, space, app)) {
      return 'Add an app icon as icon.svg, icon.png, icon.jpg or icon.webp. ' +
        'The platform makes the favicon and home screen sizes from that one image.'
    }
  } catch (error) {
    caught(error, { request: 'check install artwork', app: app.eid })
  }
}

let renderInstall = (env: Env): IconRender => async (art, size, maskable) => {
  if (art.type != 'image/svg+xml' && env.IMAGES) {
    let width = maskable ? Math.floor(size * .56) : size
    let picture = await env.IMAGES.input(new Blob([art.bytes]).stream())
      .transform({ width, height: width, fit: 'pad', background: '#ffffff' })
      .output({ format: 'image/png', anim: false })
    let response = picture.response()
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`Image conversion failed (${response.status})`)
    }
    let png = new Uint8Array(await response.arrayBuffer())
    if (!maskable) return png
    art = { type: 'image/png', bytes: png }
  }
  if (!env.RASTER || ['image/webp', 'image/avif'].includes(art.type)) {
    return null
  }
  return pictured(env, framedIcon(art, size, maskable), size, size)
}

export let installOut = async (
  req: Request,
  env: Env,
  space: Space,
  app: App,
  mount: string,
  file: NonNullable<ReturnType<typeof installFile>>,
  mayRead = false,
): Promise<Response> => {
  let head = req.method == 'HEAD'
  let url = new URL(req.url)
  let at = new URL(mount, req.headers.get(ADDRESS) ?? url)
  let version = installVersion(app)
  let cache =
    file != MANIFEST && url.searchParams.get('v') == version && app.source
      ? immutable['cache-control']
      : 'public, no-cache'
  try {
    if (file == MANIFEST) {
      let publicApp = reads(mode(app.access), null)
      let details = publicApp || mayRead
      let shown = details ? app : { slug: app.slug }
      let { icons: _, ...defaults } = manifesting(
        shown,
        mount,
        undefined,
        paintedColors(url),
      )
      let manifest = head ? null : JSON.stringify(
        await installManifest(
          (await installRead(env, space, app, at)).read,
          at,
          defaults,
          version,
          details,
        ),
      )
      return new Response(manifest, {
        headers: {
          'content-type': 'application/manifest+json',
          'cache-control': !publicApp && mayRead ? 'private, no-store' : cache,
        },
      })
    }
    let png = head || !env.RASTER && !env.IMAGES
      ? null
      : await installIcon(file, {
        ...await installRead(env, space, app, at),
        render: renderInstall(env),
      })
    if (png) {
      return new Response(png, {
        headers: { 'content-type': 'image/png', 'cache-control': cache },
      })
    }
  } catch (error) {
    caught(error, { request: 'install assets', app: app.eid })
    cache = 'no-store'
  }
  if (file == MANIFEST) {
    let { icons: _, ...defaults } = manifesting({ slug: app.slug }, mount)
    let value = { ...defaults, icons: manifestIcons(mount, version) }
    return new Response(head ? null : JSON.stringify(value), {
      headers: {
        'content-type': 'application/manifest+json',
        'cache-control': cache,
      },
    })
  }
  let path = file == 'icon-512.png'
    ? '/connector-512.png'
    : `/install-icons/${file}`
  let tile = await env.ASSETS.fetch(
    new Request(new URL(path, url), { method: req.method }),
  )
  return new Response(tile.body, {
    status: tile.status,
    headers: {
      'content-type': 'image/png',
      'cache-control': tile.ok ? cache : 'no-store',
    },
  })
}
