// A space keeps the original and its display sizes under the same digest.
import { parts } from './form.ts'
import { sentOnce } from '@yaks/outside/http'
import {
  bodyOf,
  broken,
  fromChunks,
  mediaTypeOf,
  type Objects,
  type Opened,
  prefixed,
  stage,
  type Streamed,
} from './mod.ts'
import { fromBase64 } from '@yaks/fp'
import { refuse } from '@yaks/tools/arguments'
import { faultCode, imaged, type Outside } from './transform.ts'

export let LOGO_TYPES = 'image/png,image/jpeg,image/webp,image/gif'

/** The sizes a logo is shown at, and how each is kept. */
export let logoSizes = {
  avatar: { width: 128, format: 'image/webp', suffix: '.avatar.webp' },
  icon: { width: 512, format: 'image/png', suffix: '.icon.png' },
} as const

export type LogoSize = keyof typeof logoSizes

export type Logo = { sha: string; type: string }
export type LogoInput = Streamed & { sha?: string }
export type LogoSource = {
  size: number
  read: () => Promise<ReadableStream<Uint8Array>>
}
export type ResizeLogo = (
  source: LogoSource,
  size: LogoSize,
) => Promise<Streamed | 'invalid' | undefined>

let prefix = (store: string) => `${store}/.logo/`
let keyOf = (store: string, sha: string, size?: LogoSize) =>
  prefix(store) + sha + (size ? logoSizes[size].suffix : '')

let resized = async (
  objects: Objects,
  key: string,
  source: LogoSource,
  size: LogoSize,
  resize: ResizeLogo,
) => {
  let image = await resize(source, size)
  if (!image || image == 'invalid') return image
  await objects.put(key, image)
  return 'kept'
}

/** Stage, check and resize the upload before publishing its address. */
export let keepLogo = async (
  objects: Objects,
  store: string,
  input: LogoInput,
  resize: ResizeLogo,
  admit: (object: { key: string; bytes: number }) => Promise<void>,
): Promise<Logo | string> => {
  let staged = await stage(prefixed(objects, prefix(store)), input)
  try {
    let { sha, head, size } = staged
    if (input.sha && input.sha != sha) {
      throw new Error(`Attachment bytes do not match ${input.sha}`)
    }
    let type = mediaTypeOf(head)
    if (!type) return 'a logo is a PNG, JPEG, WebP or GIF picture'
    if (head.length == size) {
      let why = await broken(head, type)
      if (why) return `that picture does not open: ${why}`
    }
    await admit({ key: keyOf(store, sha), bytes: size })
    // Each display size is its own round trip to the resizer and the store,
    // so both are made at once.
    let made = await Promise.all(
      (Object.keys(logoSizes) as LogoSize[]).map(async (size) => {
        let key = keyOf(store, sha, size)
        if (await objects.has(key)) return
        return await resized(objects, key, staged, size, resize)
      }),
    )
    if (made.includes('invalid')) return 'that picture does not open'
    await staged.keep()
    return { sha, type }
  } finally {
    await staged.drop()
  }
}

/** Open the original or a display size. Older logos acquire missing sizes on
 * their first read, from the same stored original and through the same resize. */
export let openLogo = async (
  objects: Objects,
  store: string,
  logo: Logo,
  resize: ResizeLogo,
  size?: LogoSize,
): Promise<(Opened & { type: string }) | null> => {
  let original = keyOf(store, logo.sha)
  if (!size) {
    let image = await objects.open(original)
    return image && { ...image, type: logo.type }
  }
  let key = keyOf(store, logo.sha, size)
  let image = await objects.open(key)
  if (!image) {
    let source = await objects.open(original)
    if (
      !source || await resized(objects, key, source, size, resize) != 'kept'
    ) {
      return null
    }
    image = await objects.open(key)
  }
  return image && { ...image, type: logoSizes[size].format }
}

/** The connector carries base64 in JSON. Decode its bytes a block at a time. */
export let logoBase64 = (text: string): LogoInput => ({
  stream: fromChunks((async function* () {
    let tail = ''
    let block = 64 * 1024
    try {
      for (let i = 0; i < text.length; i += block) {
        let piece = tail + text.slice(i, i + block).replace(/[ \t\r\n\f]/g, '')
        let end = piece.indexOf('=')
        let length = end < 0 ? piece.length : end
        let aligned = length - length % 4
        tail = piece.slice(aligned)
        if (tail.length > 4) throw new Error('invalid padding')
        if (aligned) yield fromBase64(piece.slice(0, aligned))
      }
      if (tail) yield fromBase64(tail)
    } catch {
      throw refuse('arguments', 'logo_base64 is not base64')
    }
  })()),
})

/** The body at an HTTPS address, or why it could not be opened. */
export let logoAt = async (
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<LogoInput | string> => {
  let at: URL
  try {
    at = new URL(url)
  } catch {
    return `${url} is not an address`
  }
  if (at.protocol != 'https:') return 'a logo is read from an https address'
  let res = await sentOnce('logo', fetcher)(at, {
    headers: { accept: LOGO_TYPES },
  }).catch(
    (e) => e instanceof Error ? e : new Error(String(e)),
  )
  if (res instanceof Error) {
    return `${at.host} could not be reached: ${res.message}`
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel()
    return `${at.host} answered ${res.status} for that picture`
  }
  return res.headers.has('content-encoding')
    ? { stream: res.body }
    : bodyOf(res)
}

// The Images binding accepts at most 20 MB. This is a limit on the display
// conversion only. Originals are still kept and can be opened at full size.
let IMAGES_INPUT = 20_000_000

/** The slice of an image service a logo is resized by: Cloudflare's Images. */
export type LogoImages = {
  input(stream: ReadableStream<Uint8Array>): {
    transform(o: {
      width: number
      height: number
      fit: 'pad' | 'scale-down'
      background?: string
    }): {
      output(o: { format: string; quality?: number; anim?: boolean }): Promise<
        { response(): Response }
      >
    }
  }
}

/** A logo's sizes drawn by `images`; without one, only the original is kept. */
export let resizing = (
  images: LogoImages | undefined,
  failed: (error: unknown, tags: Record<string, string>) => unknown,
  options?: Outside,
): ResizeLogo =>
async (source, size) => {
  if (!images || source.size > IMAGES_INPUT) return
  let { width, format } = logoSizes[size]
  try {
    let response = await imaged('transform', () => source.read(), async (
      stream,
    ) =>
      (await images.input(stream).transform({
        width,
        height: width,
        ...(size == 'icon'
          ? { fit: 'pad', background: '#ffffff' }
          : { fit: 'scale-down' }),
      }).output({
        format,
        anim: false,
        ...(size == 'avatar' ? { quality: 85 } : {}),
      })).response(), options)
    if (response.ok && response.body) return bodyOf(response)
    await response.body?.cancel()
    throw new Error(`Images answered ${response.status} for a space logo`)
  } catch (error) {
    let code = faultCode(error)
    if (code == 9412 || code == 9520) return 'invalid'
    if (code == 9402 || code == 9413) return
    failed(error, { request: 'resize space logo', size })
  }
}

/** The browser's file part, consumed in place while the form streams. */
export let logoPosted = async (
  req: Request,
  save: (input: LogoInput | null) => Promise<string | undefined>,
): Promise<string | undefined> => {
  let form = parts(req)
  let remove = false
  for await (let part of form) {
    if (part.name == 'unlogo') remove = true
    if (part.name == 'logo' && part.filename) {
      let file = (async function* () {
        yield* part.body
        while (!(await form.next()).done) continue
      })()
      return await save({ stream: fromChunks(file) })
    }
  }
  return remove ? await save(null) : 'choose a picture for the logo'
}
