import {
  addressOf,
  type Bucket,
  holding,
  mediaTypeOf,
  patient,
} from '@yaks/blob'
import { initialLogo, isSvg } from './mod.ts'
import { CallError } from '@yaks/tools/errors'
import { sentOnce } from '@yaks/outside/http'
import { ICON_LIMIT, STORED_LOGOS } from '@yaks/platform/routes'

export { ICON_LIMIT }
let ICON_KEY = 'integrations/icons/'
let ID = /^[a-f0-9]{64}$/

let https = (value: string, base?: URL) => {
  let at = URL.parse(value, base)
  let host = at?.hostname.replace(/\.$/, '') ?? ''
  return at?.protocol == 'https:' && !at.username && !at.password &&
      !at.port && /\.[a-z][a-z0-9-]*$/i.test(host) &&
      !/\.(localhost|local|internal|home|lan|test|invalid|example)$/i.test(host)
    ? at
    : undefined
}

let kindOf = (bytes: Uint8Array) =>
  mediaTypeOf(bytes) ??
    (bytes.length >= 22 && bytes[0] == 0 && bytes[1] == 0 &&
        bytes[2] == 1 && bytes[3] == 0 && (bytes[4] || bytes[5])
      ? 'image/x-icon'
      : isSvg(new TextDecoder().decode(bytes))
      ? 'image/svg+xml'
      : undefined)

let bytesOf = async (response: Response, limit: number) => {
  if (!response.body) return
  let body = await holding({ stream: response.body }, limit)
  if (body instanceof Uint8Array) return body
  await body.stream.cancel()
}

let responseAt = async (
  fetcher: typeof fetch,
  at: URL,
  signal: AbortSignal,
) => {
  for (let hop = 0; hop <= 3; hop++) {
    let response = await sentOnce('site icon', fetcher)(at, {
      redirect: 'manual',
      signal,
    }).catch(
      (error) => {
        if (error instanceof TypeError || error instanceof DOMException) return
        throw error
      },
    )
    if (!response) return
    if (response.status == 200) return { response, at }
    await response.body?.cancel()
    let location = response.headers.get('location')
    let next = location && response.status >= 300 && response.status < 400
      ? https(location, at)
      : undefined
    if (!next) return
    at = next
  }
}

let readIcon = async (
  fetcher: typeof fetch,
  at: URL,
  signal: AbortSignal,
) => {
  let got = await responseAt(fetcher, at, signal)
  let bytes = got && await bytesOf(got.response, ICON_LIMIT)
  if (bytes && kindOf(bytes)) return bytes
}

/** Find a site's icon, trying touch icons and the largest declared icons first. */
export let siteIcon = async (
  site: string,
  fetcher: typeof fetch = fetch,
): Promise<Uint8Array | undefined> => {
  let at = https(site)
  if (!at) return
  let signal = AbortSignal.timeout(5_000)
  let got = await responseAt(fetcher, at, signal)
  let html = got && await bytesOf(got.response, ICON_LIMIT)
  at = got?.at ?? at
  let choices: URL[] = []
  if (html) {
    let { elements, parseDocument } = await import('@yaks/html/parse')
    let doc = parseDocument(new TextDecoder().decode(html))
    let declared = elements(
      doc.children,
      (tag) =>
        Object.hasOwn(tag.attribs, 'href') &&
        (tag.name == 'base' ||
          tag.name == 'link' && Object.hasOwn(tag.attribs, 'rel')),
    )
    let base = https(
      declared.find((tag) => tag.name == 'base')?.attribs.href ?? '',
      at,
    ) ?? at
    let links = declared.filter((tag) => tag.name == 'link').flatMap((link) => {
      let rel = link.attribs.rel.toLowerCase().split(/\s+/)
      let touch = rel.includes('apple-touch-icon') ||
        rel.includes('apple-touch-icon-precomposed')
      if (!touch && !rel.includes('icon')) return []
      let url = https(link.attribs.href, base)
      if (!url) return []
      let sizes = link.attribs.sizes?.toLowerCase() ?? ''
      let size = 0
      for (let [, w, h] of sizes.matchAll(/(\d+)x(\d+)/g)) {
        size = Math.max(size, Math.min(Number(w), Number(h)))
      }
      return [{
        url,
        touch,
        size: sizes.split(/\s+/).includes('any') ? Infinity : size,
      }]
    })
    choices = links.sort((a, b) =>
      Number(b.touch) - Number(a.touch) || b.size - a.size
    )
      .map(({ url }) => url)
  }
  let candidates = new Set([
    ...choices.slice(0, 5).map((url) => url.href),
    new URL('/favicon.ico', at).href,
  ])
  for (let href of candidates) {
    if (signal.aborted) return
    let bytes = await readIcon(fetcher, new URL(href), signal)
    if (bytes) return bytes
  }
}

/** Download an image the integration owner explicitly provides. */
export let remoteIcon = async (
  value: string,
  fetcher: typeof fetch = fetch,
): Promise<Uint8Array> => {
  let at = https(value.trim())
  if (!at) throw new CallError('image', 'Give the icon a public HTTPS address.')
  let bytes = await readIcon(fetcher, at, AbortSignal.timeout(5_000))
  if (bytes) return bytes
  throw new CallError(
    'image',
    'That address did not return a supported icon under 1 MB.',
  )
}

/** Store an icon under its content address, returning only its content address. */
export let keepIcon = async (
  bucket: Pick<Bucket, 'put'>,
  bytes: Uint8Array,
): Promise<string> => {
  if (bytes.length > ICON_LIMIT || !kindOf(bytes)) {
    throw new CallError(
      'image',
      'Choose a PNG, JPEG, WebP, GIF, ICO, or SVG icon under 1 MB.',
    )
  }
  let id = await addressOf(bytes)
  await patient(() => bucket.put(ICON_KEY + id, bytes))
  return id
}

/** Serve an integration SVG or a short-lived initial while its artwork is missing. */
export let catalogIcon = (title: string, svg?: string): Response =>
  new Response(svg ?? initialLogo(title), {
    headers: {
      'content-type': 'image/svg+xml',
      'cache-control': `public, max-age=${svg ? 604800 : 3600}`,
      'content-security-policy':
        "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
    },
  })

/** Serve stored icons as inert images from their immutable addresses. */
export let storedIcon = async (
  bucket: Pick<Bucket, 'get'>,
  path: string,
): Promise<Response | null> => {
  if (!path.startsWith(STORED_LOGOS)) return null
  let id = path.slice(STORED_LOGOS.length)
  if (!ID.test(id)) return new Response(null, { status: 404 })
  let object = await patient(() => bucket.get(ICON_KEY + id))
  if (!object) return catalogIcon('')
  let bytes = new Uint8Array(await object.arrayBuffer())
  let mime = kindOf(bytes)
  if (!mime) {
    throw new Error('A stored integration icon has an unsupported format.')
  }
  return new Response(bytes, {
    headers: {
      'content-type': mime,
      'cache-control': 'public, max-age=31536000, immutable',
      'content-security-policy':
        "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
    },
  })
}
