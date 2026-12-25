import { generatedIconKey } from '@yaks/model/app-icon'
import { holding, sizeOf } from '@yaks/blob'
import { type Host, spaceHost } from '@yaks/platform/host'
import {
  hasArtwork,
  ICON_NAMES,
  type IconRender,
  installFile,
  installIcon,
  installManifest,
  installVersion,
  manifestIcons,
} from './install-icons.ts'
import { framedIcon, type IconArt } from '@yaks/model/app-icon'
import { MANIFEST, shownRoot } from '@yaks/platform/routes'
import { manifesting, paintedColors } from './woven.ts'
import { releaseId } from '@yaks/platform/versions'
import { mode, reads } from '@yaks/member'
import { immutable } from '@yaks/platform/answers'
import { imaged } from '@yaks/blob/transform'
import { caught, outside } from '@yaks/workerd/defects'
import type { Bound } from '@yaks/workerd/fetch'
import type { App, Space } from '@yaks/platform/directory-types'
import { prefixOf } from '@yaks/blob/file-root'
import { fileBytes, type FileEnv } from './file-reads.ts'
import { r2RawObjects, releaseIndex } from '@yaks/platform/bucket'
import { pictured } from '@yaks/model/raster'
import { assetsIn } from '@yaks/platform/release-objects'

/** The host's picture codec, as far as an icon needs it: a picture's size, and
 * a smaller copy of it. */
export type IconImages = {
  input(stream: ReadableStream<Uint8Array>): {
    transform(
      o: { width: number; height: number; fit: 'contain'; background: string },
    ): {
      output(
        o: { format: string; anim: boolean },
      ): Promise<{ response(): Response }>
    }
  }
  info?(stream: ReadableStream<Uint8Array>): Promise<
    { width: number; height: number } | { format: 'image/svg+xml' }
  >
}

/** What an installed app's icons take of the host: its files, its codec and
 * the built assets that hold the platform's own icons. */
export type IconEnv = Host & FileEnv & { IMAGES?: IconImages; ASSETS: Bound }

let installRead = async (env: IconEnv, space: Space, app: App, at: URL) => {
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

/** Whether an app has artwork of its own for its icons. */
export let hasInstallArtwork = async (
  env: IconEnv,
  space: Space,
  app: App,
): Promise<boolean> => {
  let at = new URL(`https://${spaceHost(env, space.slug)}/${app.slug}/`)
  return hasArtwork(await installRead(env, space, app, at))
}

/** What to tell the maker of an app with no icon, or nothing. */
export let installWarning = async (
  env: IconEnv,
  space: Space,
  app: App,
): Promise<string | undefined> => {
  try {
    if (app.version && !await hasInstallArtwork(env, space, app)) {
      return 'Add an app icon as icon.svg, icon.png, icon.jpg or icon.webp. ' +
        'The platform makes the favicon and home screen sizes from that one image.'
    }
  } catch (error) {
    caught(error, { request: 'check install artwork', app: app.eid })
  }
}

let streamOf = (art: IconArt) => new Blob([art.bytes]).stream()

let accepts = (env: IconEnv, { type }: IconArt): boolean =>
  type == 'image/svg+xml' ? !!env.RASTER : !!env.IMAGES ||
    !!env.RASTER && !['image/webp', 'image/avif'].includes(type)

let measure = async (env: IconEnv, art: IconArt) => {
  let images = env.IMAGES
  if (!images?.info) return
  let info = await imaged(
    'info',
    () => streamOf(art),
    (picture) => images.info!(picture),
    outside(env.CLOCK),
  )
  if ('width' in info) return { w: info.width, h: info.height }
}

let resize = async (
  images: NonNullable<IconEnv['IMAGES']>,
  clock: IconEnv['CLOCK'],
  art: IconArt,
  width: number,
) => {
  let response = await imaged(
    'transform',
    () => streamOf(art),
    async (picture) =>
      (await images.input(picture).transform({
        width,
        height: width,
        fit: 'contain',
        background: '#ffffff',
      })
        // An explicit quality enables lossy PNG palette reduction.
        .output({ format: 'image/png', anim: false })).response(),
    outside(clock),
  )
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`Image conversion failed (${response.status})`)
  }
  let png = await holding({ stream: response.body }, width * width * 8 + 65536)
  if (png instanceof Uint8Array) return png
  await png.stream.cancel()
  throw new Error(`Resized install icon exceeds its byte limit (${width}px)`)
}

let renderInstall =
  (env: IconEnv): IconRender => async (art, size, maskable) => {
    if (art.type != 'image/svg+xml' && env.IMAGES) {
      let width = maskable ? Math.floor(size * .56) : size
      let png = await resize(env.IMAGES, env.CLOCK, art, width)
      let shape = sizeOf(png)
      // Raster pads to a square and encodes RGB channels for every PNG color type.
      if (
        !maskable && shape?.w == size && shape.h == size &&
        (png[25] == 2 || png[25] == 6)
      ) return png
      art = { type: 'image/png', bytes: png }
    }
    if (!env.RASTER) return null
    return pictured(env, framedIcon(art, size, maskable), size, size)
  }

/** An installed app's manifest or one of its icons. */
export let installOut = async (
  req: Request,
  env: IconEnv,
  space: Space,
  app: App,
  mount: string,
  file: NonNullable<ReturnType<typeof installFile>>,
  mayRead = false,
): Promise<Response> => {
  let head = req.method == 'HEAD'
  let url = new URL(req.url)
  let at = shownRoot(req, mount)
  let version = installVersion(app)
  let publicApp = reads(mode(app.access), null)
  let cache = !publicApp && mayRead
    ? 'private, no-store'
    : file != MANIFEST && url.searchParams.get('v') == version && app.source
    ? immutable['cache-control']
    : 'public, no-cache'
  try {
    if (file == MANIFEST) {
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
    let png = !publicApp && !mayRead || head || !env.RASTER && !env.IMAGES
      ? null
      : await installIcon(file, {
        ...await installRead(env, space, app, at),
        accepts: (art) => accepts(env, art),
        measure: (art) => measure(env, art),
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
