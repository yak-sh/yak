/** Browser modules are immutable at their content address, including the
 * shared chunks and the entry modules that name them. */
export let releaseScript =
  /^\/_yak\/(?:chunk\.[A-Z0-9]{8}|[\w-]+\.[a-f0-9]{10})\.js$/

/** Any file a release names by its bytes (a module, a sheet, a font): the
 * same bytes from every hop, so asking twice is harmless.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * assert(releaseFile.test('/_yak/_page-client.60932f6dac.js'))
 * assert(releaseFile.test('/_yak/pages.0b790f667e.css'))
 * assert(!releaseFile.test('/_yak/version'))
 * ```
 */
export let releaseFile =
  /^\/_yak\/(?:chunk\.[A-Z0-9]{8}|[\w-]+\.[a-f0-9]{10})\.\w+$/

export let releaseAssetPrefix = '.platform-assets/'

export let releaseAssetKey = (path: string): string =>
  releaseAssetPrefix + path.slice(1)

type Archive = {
  get(key: string): Promise<{ body: ReadableStream; etag: string } | null>
}

/** Answer a module from the current deployment first, then the archive.
 * A missing module answers 404 so the browser can recover onto fresh HTML. */
export let releaseAsset = async (
  req: Request,
  assets: { fetch(req: Request): Promise<Response> },
  archive: Archive,
): Promise<Response> => {
  let page = await assets.fetch(req)
  if (page.status != 404) return page
  await page.body?.cancel()
  return archivedReleaseAsset(req, archive)
}

/** Serve a public module without asking the current deployment's assets. */
export let archivedReleaseAsset = async (
  req: Request,
  archive: Archive,
): Promise<Response> => {
  let path = new URL(req.url).pathname
  let kept = (req.method == 'GET' || req.method == 'HEAD') &&
      releaseScript.test(path)
    ? await archive.get(releaseAssetKey(path))
    : null
  if (!kept) {
    return new Response(null, {
      status: 404,
      headers: { 'cache-control': 'no-store' },
    })
  }
  let etag = '"' + kept.etag + '"'
  let unchanged = req.headers.get('if-none-match')?.split(/\s*,\s*/).some(
    (tag) => tag == '*' || tag.replace(/^W\//, '') == etag,
  )
  let body = req.method != 'HEAD' && !unchanged ? kept.body : null
  if (!body) await kept.body.cancel()
  return new Response(body, {
    status: unchanged ? 304 : 200,
    headers: {
      etag,
      'cache-control': 'public, max-age=31536000, immutable',
      'content-type': 'text/javascript; charset=utf-8',
      'access-control-allow-origin': '*',
    },
  })
}
