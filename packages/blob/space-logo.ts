// A space keeps the original and its display sizes under the same digest.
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
  let res = await fetcher(at, { headers: { accept: LOGO_TYPES } }).catch(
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
