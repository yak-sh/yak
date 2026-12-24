import { heldIn, moduleHref } from '@yaks/esbuild/file'
import { type Asset, type Assets, IMPORTS } from '@yaks/platform/fingerprint'
import { otherThanAsset } from './asset-response.ts'
import { type appFile, fileTiming, media } from './app-file.ts'
import { assetUrl } from './asset-url.ts'
import { cssUrls } from '@yaks/platform/css-urls'
import { releaseId } from '@yaks/platform/versions'
import * as fileRules from '@yaks/platform/file-rules'
import { decodedPath } from '@yaks/platform/routes'
import { json } from '@yaks/platform/refused'
import { platformPath } from './home-router.ts'
import { loadsAsset, staticCaching } from './kept.ts'
import type { Objects } from '@yaks/blob'

type Opened = NonNullable<Awaited<ReturnType<Objects['open']>>>

export let releaseAsset = (assets: Assets, path: string): Asset | null => {
  let name = fileRules.decoded(path)?.slice(1)
  return name && Object.hasOwn(assets, name) ? assets[name] : null
}

/** Where a release keeps the file at `path` in `assets` for good: a script
 * where its compiled module loads (@yaks/esbuild/file `moduleHref`), whose
 * imports a page's map resolves as every page's reference to it does, and any
 * other file under its bytes' address.
 * Readable by any origin: a module script follows a redirect under CORS, and
 * a walled page's opaque origin makes every load at its host cross-origin,
 * so the move is refused without the mark (`moduleServed`). It names only
 * where public bytes are kept. */
export let assetRedirect = (
  req: Request,
  mount: string,
  path: string,
  asset: Asset,
  assets: Assets,
): Response =>
  new Response(null, {
    status: 307,
    headers: {
      location: asset.module
        ? moduleHref(
          mount + path.slice(1),
          heldIn(assets[IMPORTS]?.batches, asset.module),
        )
        : `${mount}api/assets/${asset.sha}${path}${new URL(req.url).search}`,
      'access-control-allow-origin': '*',
    },
  })

// A subresource requested at a bare address can follow it to the release
// when the files door or the worker served those bytes to this caller.
export let releasedAlias = async (
  req: Request,
  assets: () => Promise<Assets>,
  open: (sha: string) => Promise<Opened | null>,
  mount: string,
  path: string,
  page: Response,
): Promise<Response> => {
  if (
    req.method != 'GET' || page.status != 200 || !loadsAsset(req) ||
    page.headers.get('content-type')?.startsWith('text/html') ||
    path == '/icon.png' || new URL(req.url).search
  ) return page
  let all = await assets()
  let asset = releaseAsset(all, path)
  if (!asset) return page
  let other = await otherThanAsset(
    page,
    asset,
    () => open(asset.original),
  )
  if (other) return other
  let moved = assetRedirect(req, mount, path, asset, all)
  moved.headers.set('cache-control', staticCaching(false))
  return moved
}

export let versionedAsset = async (
  req: Request,
  source: string,
  path: string,
  c: {
    time<T>(
      stage: string,
      run: () => Promise<T>,
      said?: (value: T) => string | null,
    ): Promise<T>
    include(timing: string | null): void
  },
  // The app's address as the browser asked it, its release's below it.
  mount: string,
  read: Parameters<typeof appFile>[4]['read'],
  cache: string,
): Promise<Response> => {
  let decoded = decodedPath(path)
  if (decoded == null || fileRules.inside(decoded)) {
    return json(404, 'no_such_file')
  }
  let range = req.method == 'GET' ? req.headers.get('range') : null
  let got = await c.time(
    'bytes',
    () => read(path, range, req.method),
    (r) => r.headers.get('cf-cache-status'),
  )
  fileTiming(got, c)
  if (![200, 206, 416].includes(got.status)) {
    await got.body?.cancel()
    return json(404, 'no_such_file')
  }
  let type = got.headers.get('content-type') ?? ''
  if (type.startsWith('text/html')) {
    await got.body?.cancel()
    return json(404, 'no_such_file')
  }
  // A stylesheet's relative addresses already resolve inside its release;
  // one naming a file by the app's own address is moved there too, so the
  // fonts and pictures it loads are kept as it is. Its bytes still answer to
  // their file's version: the same file at the same address moves the same.
  let id = releaseId(source)
  if (type.startsWith('text/css') && got.status == 200 && id) {
    let base = mount + path.slice(1, path.lastIndexOf('/') + 1)
    let sheet = cssUrls(
      await got.text(),
      (ref) => assetUrl(ref, mount, mount, id, platformPath, base),
    )
    let headers = new Headers(got.headers)
    headers.delete('content-length')
    got = new Response(sheet, { status: 200, headers })
  }
  return await media(
    req,
    got,
    cache,
    () => read(path),
  ) ?? json(404, 'no_such_file')
}
