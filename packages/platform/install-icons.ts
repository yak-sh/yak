import { holding, type Size, sizeOf } from '@yaks/blob'
import { esc } from './escape.ts'
import { MANIFEST } from './routes.ts'
import { releaseId } from './versions.ts'

const ROOT = '_web/install/'
const marks = {
  'favicon.png': { size: 32, maskable: false },
  'apple-touch-icon.png': { size: 180, maskable: false },
  'icon-192.png': { size: 192, maskable: false },
  'icon-512.png': { size: 512, maskable: false },
  'icon-maskable.png': { size: 512, maskable: true },
} as const
type Mark = keyof typeof marks

export let installFile = (path: string): typeof MANIFEST | Mark | null => {
  let name = path.startsWith('/' + ROOT) ? path.slice(ROOT.length + 1) : ''
  return name == MANIFEST
    ? name
    : Object.hasOwn(marks, name)
    ? name as Mark
    : null
}

export let isInstallPath = (path: string): boolean =>
  installFile(path.slice(path.lastIndexOf('/' + ROOT))) != null

let address = (at: string, file: string) => `${at}${ROOT}${file}`
let iconAddress = (at: string, file: Mark, version: string) =>
  `${address(at, file)}?v=${encodeURIComponent(version)}`

/** The install artwork tracks the release and the generated icon. */
export let installVersion = (app: {
  source?: string | null
  version?: number | null
  generatedIcon?: string | null
}): string =>
  `2.${releaseId(app.source) ?? app.version ?? ''}.${app.generatedIcon ?? ''}`

export let installTags = (
  at: string,
  version: string,
  cookies: boolean,
): string =>
  `<link rel="icon" type="image/png" sizes="32x32" href="${
    esc(iconAddress(at, 'favicon.png', version))
  }">` +
  `<link rel="apple-touch-icon" sizes="180x180" href="${
    esc(iconAddress(at, 'apple-touch-icon.png', version))
  }">` +
  `<link rel="manifest" href="${esc(address(at, MANIFEST))}"${
    cookies ? ' crossorigin="use-credentials"' : ''
  } data-yak-manifest>`

let roles = new Set([
  'icon',
  'apple-touch-icon',
  'apple-touch-icon-precomposed',
  'manifest',
])
let words = (rel: string) => rel.toLowerCase().trim().split(/\s+/)
export let installRel = (rel: string): boolean =>
  words(rel).some((word) => roles.has(word))

// Skip comments and raw text when reading or replacing a release's links.
const tags =
  /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>|<(?:base|link)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
let attr = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
    .exec(tag)?.slice(1).find((value) => value != null)?.replaceAll(
      '&amp;',
      '&',
    ) ?? ''

export let rewriteInstallLinks = (
  html: string,
  replace: (rel: string[]) => string,
): string =>
  html.replace(
    tags,
    (tag) => {
      if (!/^<link\b/i.test(tag)) return tag
      let rel = words(attr(tag, 'rel'))
      return rel.some((word) => roles.has(word)) ? replace(rel) : tag
    },
  )

export let withoutInstallLinks = (html: string): string =>
  rewriteInstallLinks(html, () => '')

const TYPES = new Set([
  'image/png',
  'image/svg+xml',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
])
export const ICON_NAMES = [
  'icon.png',
  'icon.svg',
  'icon.webp',
  'icon.jpg',
  'icon.jpeg',
  'icon.gif',
  'icon.avif',
]
/** Release paths reserved for app artwork, including browser icon aliases. */
export let iconPath = (path: string): boolean => {
  let name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  return ICON_NAMES.includes(name) ||
    /^(?:favicon|apple-touch-icon)(?:[-.].*)?$/.test(name)
}

const ART_LIMIT = 20_000_000
const PAGE_LIMIT = 256 * 1024
const MANIFEST_LIMIT = 64 * 1024
export type IconArt = { type: string; bytes: Uint8Array<ArrayBuffer> }
type Read = (path: string) => Promise<Response>

let bounded = async (response: Response, limit: number) => {
  if (!response.body) return null
  let body = await holding({ stream: response.body }, limit)
  if (body instanceof Uint8Array) return body
  await body.stream.cancel()
  return null
}

let releaseText = async (read: Read, path: string, limit: number) => {
  let file = await read(path)
  if (!file.ok) {
    await file.body?.cancel()
    return null
  }
  let bytes = await bounded(file, limit)
  return bytes && new TextDecoder().decode(bytes)
}

let artOf = (
  type: string,
  bytes: Uint8Array<ArrayBuffer> | null,
): IconArt | null => {
  if (!bytes?.length) return null
  if (type == 'image/svg+xml' || type == 'image/avif' || sizeOf(bytes)) {
    return { type, bytes }
  }
  return null
}

let image = async (file: Response): Promise<IconArt | null> => {
  let type = file.headers.get('content-type')?.split(';')[0] ?? ''
  if (!file.ok || !TYPES.has(type)) {
    await file.body?.cancel()
    return null
  }
  return artOf(type, await bounded(file, ART_LIMIT))
}

let inline = (href: string): IconArt | null => {
  let parts = /^data:([^;,]+)(;base64)?,([\s\S]*)$/i.exec(href)
  if (!parts || !TYPES.has(parts[1]) || parts[3].length > ART_LIMIT) return null
  try {
    let bytes = parts[2]
      ? Uint8Array.fromBase64(parts[3])
      : new TextEncoder().encode(decodeURIComponent(parts[3]))
    return artOf(parts[1], bytes)
  } catch {
    return null
  }
}

let sameRelease = (href: string, at: URL, base = at) => {
  let url = href && URL.parse(href, base)
  if (
    !url || url.origin != at.origin || !url.pathname.startsWith(at.pathname)
  ) return null
  let path = url.pathname.slice(at.pathname.length)
  return path && !/^(?:api|_web)\//.test(path) ? '/' + path : null
}

let declarations = async (read: Read, at: URL) => {
  let html = await releaseText(read, '/index.html', PAGE_LIMIT) ?? ''
  let links = [...html.matchAll(tags)].map(([tag]) => tag)
  let headBase = links.find((tag) => /^<base\b/i.test(tag) && attr(tag, 'href'))
  let base = headBase ? URL.parse(attr(headBase, 'href'), at) ?? at : at
  let refs = links.filter((tag) => /^<link\b/i.test(tag)).flatMap((tag) => {
    let rel = attr(tag, 'rel'), href = attr(tag, 'href')
    return href && installRel(rel) ? [{ rel: words(rel), href }] : []
  })
  let declared = refs.find(({ rel }) => rel.includes('manifest'))?.href
  let path = (declared && sameRelease(declared, at, base)) || '/' + MANIFEST
  let manifestBase = new URL(path.slice(1), at)
  let manifest = manifestOf(await releaseText(read, path, MANIFEST_LIMIT))
  let icons = Array.isArray(manifest.icons) ? manifest.icons : []
  return {
    manifest,
    manifestBase,
    refs: [
      ...refs.filter(({ rel }) =>
        rel.some((word) => word != 'manifest' && roles.has(word))
      )
        .map(({ href }) => ({ href, base })),
      ...icons.flatMap((icon) =>
        typeof icon?.src == 'string'
          ? [{ href: icon.src as string, base: manifestBase }]
          : []
      ),
    ],
  }
}

let manifestOf = (text: string | null): Record<string, unknown> => {
  try {
    let value = text && JSON.parse(text)
    return value && typeof value == 'object' && !Array.isArray(value)
      ? value
      : {}
  } catch {
    return {}
  }
}

export type IconRead = {
  read: Read
  at: URL
  conventional: string[]
  generated: () => Promise<Response | null>
}

/** Only assets designated by the release itself may cross the public door. */
let artwork = async function* (
  io: Omit<IconRead, 'generated'>,
): AsyncGenerator<IconArt> {
  for (let path of io.conventional) {
    let art = await image(await io.read(path))
    if (art) yield art
  }
  let { refs } = await declarations(io.read, io.at)
  let seen = new Set(io.conventional)
  for (let { href, base } of refs) {
    let path = sameRelease(href, io.at, base)
    let key = path ?? href
    if (seen.has(key)) continue
    seen.add(key)
    let art = path ? await image(await io.read(path)) : inline(href)
    if (art) yield art
  }
}

/** Whether the release supplies artwork of its own. */
export let hasArtwork = async (
  io: Omit<IconRead, 'generated'>,
): Promise<boolean> => {
  for await (let _ of artwork(io)) return true
  return false
}

export type IconRender = (
  art: IconArt,
  size: number,
  maskable: boolean,
) => Promise<Uint8Array<ArrayBuffer> | null>

type IconDrawing = {
  accepts: (art: IconArt) => boolean
  measure: (art: IconArt) => Promise<Size | undefined>
  render: IconRender
}

let largest = async (io: IconRead & IconDrawing) => {
  let best: IconArt | undefined
  let area = -1
  for await (let art of artwork(io)) {
    if (!io.accepts(art)) continue
    if (art.type == 'image/svg+xml') return art
    let size = sizeOf(art.bytes) ?? await io.measure(art)
    let score = size ? size.w * size.h : 0
    if (score <= area) continue
    best = art
    area = score
  }
  return best
}

export let installIcon = async (
  file: Mark,
  io: IconRead & IconDrawing,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  let { size, maskable } = marks[file]
  let art = await largest(io)
  if (art) {
    let png = await io.render(art, size, maskable)
    if (png) return png
  }
  let generated = await io.generated()
  let fallback = generated && await image(generated)
  return fallback && io.accepts(fallback)
    ? await io.render(fallback, size, maskable)
    : null
}

let URLs = new Set(['id', 'start_url', 'scope', 'url', 'src', 'action'])
let privateManifest = new Set([
  'display',
  'display_override',
  'orientation',
  'background_color',
  'theme_color',
])
let rebased = (value: unknown, base: URL): unknown => {
  if (Array.isArray(value)) return value.map((item) => rebased(item, base))
  if (!value || typeof value != 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      let url = URLs.has(key) && typeof item == 'string' &&
        URL.parse(item, base)
      return [
        key,
        url
          ? url.origin == base.origin
            ? url.pathname + url.search + url.hash
            : url.href
          : rebased(item, base),
      ]
    }),
  )
}

export let installManifest = async (
  read: Read,
  at: URL,
  defaults: Record<string, unknown>,
  version: string,
  publicApp: boolean,
) => {
  let { manifest, manifestBase } = await declarations(read, at)
  let fields = publicApp ? manifest : Object.fromEntries(
    Object.entries(manifest).filter(([key]) => privateManifest.has(key)),
  )
  return {
    ...defaults,
    ...rebased(fields, manifestBase) as Record<string, unknown>,
    icons: manifestIcons(at.pathname, version),
  }
}

export let manifestIcons = (at: string, version: string) =>
  (['icon-192.png', 'icon-512.png', 'icon-maskable.png'] as const).map(
    (file) => {
      let { size, maskable } = marks[file]
      return {
        src: iconAddress(at, file, version),
        type: 'image/png',
        sizes: `${size}x${size}`,
        purpose: maskable ? 'maskable' : 'any',
      }
    },
  )

/** An opaque square with the mark contained, including within Android's
 * safe circle for a maskable icon. The embedded image never loads a URL. */
export let framedIcon = (
  { type, bytes }: IconArt,
  size: number,
  maskable: boolean,
): string => {
  let inset = maskable ? Math.ceil(size * .22) : 0
  let width = size - 2 * inset
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
    `<rect width="100%" height="100%" fill="white"/>` +
    `<image x="${inset}" y="${inset}" width="${width}" height="${width}" ` +
    `href="data:${type};base64,${bytes.toBase64()}"/></svg>`
}
