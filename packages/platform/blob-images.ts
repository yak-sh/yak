import type { Options } from '@yaks/blob/routes'
import type { Opened } from '@yaks/blob'
import type { Objects } from '@yaks/blob/object'
import { holding } from '@yaks/blob/stream'
import { decode } from 'fast-png'
import { json } from './refused.ts'
import { matches } from '@yaks/blob/serve'
import { opened, signed } from '@yaks/secrets/signed'
import { overloaded } from '@yaks/durable-object/resets'
import type { Poster } from './blob-posters.ts'
import { UploadReadTimeout } from './uploads.ts'

let widths = new Set([240, 360, 480, 640, 960, 1280, 1600, 2048])
let raster = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
])
let sourceTypes = new Set([...raster, 'image/heic', 'image/heif', 'image/tiff'])
export let isImageSource = (mime: string) => sourceTypes.has(mime)
let label = 'blob-image-source'
let hour = 60 * 60 * 1000

/** Pixels cut from a picture before it is resized, as Cloudflare's `trim`. */
export type Trim = { left: number; top: number; width: number; height: number }

export type Images = {
  input(stream: ReadableStream<Uint8Array>): {
    transform(
      options: {
        width: number
        height: number
        fit: 'scale-down'
        trim?: Trim
      },
    ): {
      output(
        options: { format: string; quality: number; anim: boolean },
      ): Promise<{
        response(): Response
      }>
    }
  }
  info?(stream: ReadableStream<Uint8Array>): Promise<
    { width: number; height: number } | { format: 'image/svg+xml' }
  >
}

type Source = { app: string; sha: string; mime: string; until: number }

export let sourceParam = 'image-source'

export let sourceToken = (
  app: string,
  sha: string,
  mime: string,
  secret: string,
  now = Date.now(),
): Promise<string> =>
  signed(
    label,
    { app, sha, mime, until: (Math.floor(now / hour) + 2) * hour },
    secret,
  )

export let sourceMime = async (
  token: string,
  app: string,
  sha: string,
  secret: string,
  now = Date.now(),
): Promise<string | null> => {
  let data = await opened<Source>(label, token, secret)
  return data?.app == app && data.sha == sha && data.until > now &&
      isImageSource(data.mime)
    ? data.mime
    : null
}

export let imageWidth = (request: Request): number | false | null => {
  let value = new URL(request.url).searchParams.get('width')
  if (value == null) return null
  let width = Number(value)
  return widths.has(width) && String(width) == value ? width : false
}

/** A region of a picture, as fractions of its width and height. */
export type Crop = Trim

/// imageCrop(new Request('https://a.b/?crop=0.5,0,0.50,1')) -> { left: 0.5, top: 0, width: 0.5, height: 1 }
/// imageCrop(new Request('https://a.b/?crop=0.6,0,0.5,1')) -> false
/// imageCrop(new Request('https://a.b/?crop=0,0,0,1')) -> false
/// imageCrop(new Request('https://a.b/')) -> null
/** The region `?crop=left,top,width,height` asks for, within the picture. */
export let imageCrop = (request: Request): Crop | false | null => {
  let value = new URL(request.url).searchParams.get('crop')
  if (value == null) return null
  let parts = value.split(',')
  if (parts.length != 4 || !parts.every((part) => /^[\d.]+$/.test(part))) {
    return false
  }
  let [left, top, width, height] = parts.map(Number)
  return width > 0 && height > 0 && left + width <= 1 && top + height <= 1
    ? { left, top, width, height }
    : false
}

/// trim({ left: 0.5, top: 0.1, width: 0.5, height: 0.8 }, { width: 101, height: 50 }) -> { left: 51, top: 5, width: 50, height: 40 }
/** The pixels `crop` covers in a picture of `size`. */
export let trim = (
  crop: Crop,
  size: { width: number; height: number },
): Trim => {
  let left = Math.round(crop.left * size.width)
  let top = Math.round(crop.top * size.height)
  return {
    left,
    top,
    width: Math.max(
      1,
      Math.round((crop.left + crop.width) * size.width) - left,
    ),
    height: Math.max(
      1,
      Math.round((crop.top + crop.height) * size.height) - top,
    ),
  }
}

// How a crop is named in a size's key and tag.
let cropped = (crop?: Crop | null) =>
  crop ? `-c${[crop.left, crop.top, crop.width, crop.height].join(',')}` : ''

/** A crop asked of a picture the image binding cannot measure: none is
 * bound, or the picture is past its input limit. */
export class Uncroppable extends Error {}

export let isRaster = (mime: string) => raster.has(mime)

let quality = 82
let format = 'image/webp'
export const IMAGE_INPUT_LIMIT: number = 20_000_000

let placeholder =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
  '<title>Image unavailable</title>' +
  '<rect width="64" height="64" fill="#e7e7e7"/>' +
  '<path d="M14 46l12-14 7 8 7-11 10 17z" fill="#9c9c9c"/>' +
  '<circle cx="23" cy="23" r="4" fill="#9c9c9c"/></svg>'

/** A missing image can recover at its original address on the next load. */
export let imagePlaceholder = (request: Request, mime?: string | null) =>
  mime?.startsWith('image/') &&
    request.headers.get('sec-fetch-dest') == 'image' &&
    !new URL(request.url).searchParams.has('download')
    ? new Response(request.method == 'HEAD' ? null : placeholder, {
      headers: {
        'content-type': 'image/svg+xml',
        'content-security-policy': "sandbox; script-src 'none'",
        'x-content-type-options': 'nosniff',
      },
    })
    : null

/** Image elements can display a temporary placeholder while permissions
 * recover. Other clients receive the retryable error with the same bound. */
export let busyImage: NonNullable<Options['unavailable']> = (
  request,
  error,
  answer,
) => {
  if (!(error instanceof UploadReadTimeout) && !overloaded(error)) return answer
  let reply = imagePlaceholder(request, 'image/svg+xml') ?? answer
  reply.headers.set('cache-control', 'private, no-store')
  reply.headers.set('retry-after', '1')
  reply.headers.set('vary', 'sec-fetch-dest')
  return reply
}

export let transformImage = async (
  source: ReadableStream<Uint8Array>,
  width: number,
  images: Images,
  output = format,
  trim?: Trim,
): Promise<Response> =>
  (await images.input(source).transform({
    width,
    height: width,
    fit: 'scale-down',
    ...trim && { trim },
  }).output({ format: output, quality, anim: false })).response()

/** Read an oriented, bounded raster through the platform's image decoder. */
export let photoThumbnail = async (
  opened: Opened | null,
  images: Images | undefined,
): Promise<
  {
    width: number
    height: number
    channels: number
    data: Uint8Array
  } | null
> => {
  if (!opened || !images || opened.size > IMAGE_INPUT_LIMIT) return null
  let response
  try {
    response = await transformImage(
      await opened.read(),
      80,
      images,
      'image/png',
    )
  } catch (error) {
    if (invalidImage(error)) return null
    throw error
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Photo comparison thumbnail returned ${response.status}`)
  }
  let { width, height, channels, data } = decode(
    new Uint8Array(await response.arrayBuffer()),
  )
  return {
    width,
    height,
    channels,
    data: data instanceof Uint8Array
      ? data
      : Uint8Array.from(data, (value) => value >> 8),
  }
}

let invalidImage = (error: unknown) =>
  [9413, 9520, 9523].includes(Number((error as { code?: number } | null)?.code))

/** Where derived pictures are kept: beside the uploads they come from. */
export type ImageStore = Pick<Objects, 'open' | 'put'>

let image = async (answer: Response, mime: string) => {
  let type = answer.headers.get('content-type')?.split(';')[0]
  if (!answer.ok || !answer.body || type != mime) {
    await answer.body?.cancel()
    throw new Error(
      `Expected a ${mime} image, received ${answer.status} ${type ?? ''}`,
    )
  }
  return answer.body
}

/** The picture kept at `key`, made by `make` and kept there the first time
 * it is asked for. */
export let kept = async (
  store: ImageStore,
  key: string,
  mime: string,
  make: () => Promise<Response>,
) => {
  let old = await store.open(key)
  if (old) return old
  let stream = await image(await make(), mime)
  let bytes = await holding({ stream }, IMAGE_INPUT_LIMIT)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    throw new Error('A derived image exceeded the image input limit')
  }
  await store.put(key, bytes)
  let saved = await store.open(key)
  if (!saved) throw new Error(`Missing stored image ${key}`)
  return saved
}

/** Where every size of one picture is kept, under the uploads' `prefix` so
 * erasing them erases it too. */
export let sizesPrefix = (prefix: string, sha: string) =>
  `${prefix}.sizes/v1/${sha}/`

/** Where a picture's size is kept ({@link sizesPrefix}). */
export let sizeKey = (
  prefix: string,
  sha: string,
  width: number,
  crop?: Crop | null,
) => `${sizesPrefix(prefix, sha)}${width}${cropped(crop)}-q${quality}.webp`

/** `source` at `width`, cropped first to `crop`: by the binding when it can
 * take the picture, else by Cloudflare's resizer at `remote`, which cannot
 * measure a picture to crop it. */
export let resizeImage = async (
  source: Response,
  width: number,
  images: Images | undefined,
  remote: () => Promise<Response>,
  crop?: Crop | null,
): Promise<Response> => {
  if (!source.body) return source
  let size = Number(source.headers.get('content-length'))
  if (!images || !size || size > IMAGE_INPUT_LIMIT || crop && !images.info) {
    await source.body.cancel()
    if (crop) {
      throw new Uncroppable(
        images?.info
          ? 'This picture is too large to crop.'
          : 'Pictures cannot be cropped here.',
      )
    }
    return await remote()
  }
  if (!crop) return await transformImage(source.body, width, images)
  let [probe, body] = source.body.tee()
  let measured = await images.info!(probe)
  if (!('width' in measured)) {
    await body.cancel()
    throw new Uncroppable('A vector picture has no pixels to crop.')
  }
  return await transformImage(body, width, images, format, trim(crop, measured))
}

type ImageFetch = (
  url: URL,
  init: { redirect: 'manual'; cf: { image: Record<string, unknown> } },
) => Promise<Response>

export let remoteImage = (url: URL, width: number, send: ImageFetch = fetch) =>
  send(url, {
    redirect: 'manual',
    cf: {
      image: {
        width,
        height: width,
        fit: 'scale-down',
        quality,
        format: 'webp',
        anim: false,
        metadata: 'none',
      },
    },
  })

export let signedBlobImage = async (
  url: URL,
  app: string,
  sha: string,
  mime: string,
  secret: string,
) => {
  url.searchParams.set(sourceParam, await sourceToken(app, sha, mime, secret))
  return url
}

export let remoteBlobImage = async (
  url: URL,
  app: string,
  sha: string,
  mime: string,
  secret: string,
  width: number,
  send?: ImageFetch,
) => {
  return await remoteImage(
    await signedBlobImage(url, app, sha, mime, secret),
    width,
    send,
  )
}

export let imageReply = async (
  request: Request,
  width: number,
  tag: string | null | undefined,
  transform: () => Promise<Response>,
  cache = 'private, max-age=31536000, immutable',
  crop?: Crop | null,
): Promise<Response> => {
  let etag = tag
    ? `W/"${tag.replaceAll('"', '')}-webp-${width}${cropped(crop)}-${quality}"`
    : null
  let headers = new Headers({
    'cache-control': cache,
    'vary': 'Cookie, Authorization',
    'content-type': format,
    'content-security-policy': "sandbox; script-src 'none'",
    'x-content-type-options': 'nosniff',
  })
  if (etag) headers.set('etag', etag)
  if (matches(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers })
  }
  let photo = await transform()
  if (!photo.ok || photo.headers.get('content-type')?.split(';')[0] != format) {
    await photo.body?.cancel()
    throw new Error(`Image transformation returned ${photo.status}`)
  }
  let length = photo.headers.get('content-length')
  if (length) headers.set('content-length', length)
  if (request.method == 'HEAD') await photo.body?.cancel()
  return new Response(request.method == 'HEAD' ? null : photo.body, { headers })
}

export let imageSource = async (
  request: Request,
  path: string,
  token: string,
  app: string,
  secret: string | undefined,
  read: (sha: string) => Promise<Response>,
) => {
  let sha = /^\/blob\/([0-9a-f]{64})$/.exec(path)?.[1]
  let mime = request.method == 'GET' && sha && secret &&
    await sourceMime(token, app, sha, secret)
  if (!sha || !mime) return json(404, 'no_such_file')
  let result = await read(sha)
  let headers = new Headers({
    'cache-control': 'private, no-store',
    'content-type': mime,
    'content-security-policy': "sandbox; script-src 'none'",
    'x-content-type-options': 'nosniff',
  })
  let length = result.headers.get('content-length')
  if (length) headers.set('content-length', length)
  return new Response(result.body, { status: result.status, headers })
}

/** A picture's sizes, asked for at `?width=` and cropped first to any
 * `?crop=` (`imageCrop`): each made once and kept in
 * `sizes` (its uploads' store and prefix) where one is given, so it is served
 * from there after; else made on every request. */
export let imageVariant = (
  app: string,
  at: string,
  images: Images | undefined,
  secret: string | undefined,
  send?: ImageFetch,
  poster?: Poster,
  sizes?: { store: ImageStore; prefix: string },
): NonNullable<Options['variant']> =>
async (request, sha, meta, read) => {
  if (meta.download) return null
  let width = imageWidth(request)
  if (width == null) return null
  if (width === false) {
    return json(400, 'image_width', 'Choose a supported image width.')
  }
  let crop = imageCrop(request)
  if (crop === false) {
    return json(
      400,
      'image_crop',
      'Give a crop as left,top,width,height fractions of the image.',
    )
  }
  let mime = meta.mime
  if (poster && !crop && mime?.startsWith('video/')) {
    return await poster(request, sha, width, mime)
  }
  if (!mime || !isRaster(mime)) {
    return json(415, 'image_type', 'This file has no image sizes.')
  }
  let make = async () => {
    let source = await read(new Request(request.url))
    if (!source) throw new Error(`Missing image ${sha}`)
    return await resizeImage(source, width, images, async () => {
      if (!secret) throw new Error('No signing key for image transformations')
      let url = new URL(at + sha, request.url)
      return await remoteBlobImage(url, app, sha, mime, secret, width, send)
    }, crop)
  }
  try {
    return await imageReply(
      request,
      width,
      meta.etag,
      sizes
        ? async () => {
          let size = await kept(
            sizes.store,
            sizeKey(sizes.prefix, sha, width, crop),
            format,
            make,
          )
          return new Response(await size.read(), {
            headers: {
              'content-type': format,
              'content-length': String(size.size),
            },
          })
        }
        : make,
      undefined,
      crop,
    )
  } catch (error) {
    if (error instanceof Uncroppable) {
      return json(413, 'image_crop', error.message)
    }
    throw error
  }
}
