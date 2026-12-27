// The picture an app is shown by, wherever it is listed: the screenshot its
// owner chose, else the og:image its own page names.
import { mediaTypeOf, type Objects } from '@yaks/blob'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import { prefixOf } from '@yaks/blob/file-root'
import { type Directory, url } from '@yaks/directory/directory'
import { r2Objects } from '@yaks/platform/bucket'
import type { App, Space } from '@yaks/platform/directory-types'
import { rootOf } from '@yaks/platform/file-rules'
import { type Host, url as siteUrl } from '@yaks/platform/host'
import { PICTURES } from '@yaks/platform/routes'
import { configOf } from '@yaks/serving/file-reads'
import { keyed } from '@yaks/serving/release-file'
import type { Shown } from './gallery-listings.ts'

export let IMAGE: string = PICTURES

// Whether the platform features an app: its own `featured` mark, or its
// space's (T-160642). Gallery approval and listing recency do not decide it.
export let featured = (space: Space, app: App): boolean =>
  !!app.featured || !!space.featured

// A chosen screenshot is an app upload, addressed by its bytes. The site serves
// it from the bucket by the app's eid and the sha, so a card's picture waits on
// no app's store and Site keeps it at the edge beside the listing (site.ts).
export let screenshot = (
  _space: Space,
  app: App,
  env: Host = {},
): string =>
  app.screenshot ? siteUrl(env, `${IMAGE}${app.eid}/${app.screenshot}`) : ''

// Where a card without a chosen screenshot finds its picture: the app's own
// og:image (`cardOf`), which only reading its files can tell. A listing names
// this address rather than reading them as it renders, and Site answers it with
// a redirect it keeps like a screenshot. A release of a published app purges
// it alone (@yaks/directory/pages-graph), so it follows the app's card.
export let CARD: string = 'card'

/** The address of the picture a listing shows for an app, from its row
 * alone. */
export let shotOf = (
  space: Space,
  app: App,
  env: Host = {},
): string =>
  screenshot(space, app, env) || siteUrl(env, `${IMAGE}${app.eid}/${CARD}`)

/** The listings, each with its picture's address. */
export let pictures = (all: Shown[], env: Host = {}): Shown[] =>
  all.map((a) => ({ ...a, shot: shotOf(a.space, a.app, env) }))

// Whom an offered app's picture is for: anyone, for a public app; a private
// one's only while it is listed or the home page features it.
let showing = ({ space, app }: { space: Space; app: App }) =>
  app.access != 'friends' &&
  (app.access != 'private' || !!app.gallery?.listedAt || featured(space, app))

/** An offered app's selected image: a public app's whenever it is offered, as
 * its own `/api/blob` serves it to anyone; a private app's with its listing, or
 * while the home page features it. Every render checks the current offer and
 * selection before reaching the bucket. Its `CARD` redirects to its picture,
 * or to the platform's yak when it has none. */
export let image = async (
  dir: Directory,
  objects: Pick<Objects, 'read'>,
  path: string,
  env: Host = {},
): Promise<Response> => {
  let [eid, sha, extra] = path.slice(IMAGE.length).split('/')
  let offer = extra ? null : await dir.offer(eid)
  let chosen = offer && (sha == CARD || offer.app.screenshot == sha ||
    (await dir.deploys(offer.app)).some((v) => v.screenshot == sha))
  let at = offer && chosen && showing(offer) ? offer : null
  if (at && sha == CARD) {
    let shot = screenshot(at.space, at.app, env) ||
      await cardOf(objects, at.space, at.app, env)
    return new Response(null, {
      status: 302,
      headers: { location: shot || siteUrl(env, '/yak.webp') },
    })
  }
  let bytes = at ? await objects.read(blobPrefix(at.space, at.app) + sha) : null
  let mime = bytes && mediaTypeOf(bytes)
  if (!bytes || !mime) {
    return new Response(null, {
      status: 404,
      headers: { 'cache-control': 'no-store' },
    })
  }
  return new Response(bytes, {
    headers: {
      'content-type': mime,
      'etag': `"${sha}"`,
      'x-content-type-options': 'nosniff',
    },
  })
}

// The app's own share card, read out of the bytes we already hold rather than
// fetched from its address: the platform stores every file an app serves
// (files.ts), so the picture costs a bucket read and no subrequest at all — and
// an app that is served by its own worker, or has no card, simply has none.
//
// Only the head is scanned. A page is somebody else's HTML and may be
// megabytes of it; what we are looking for is in the first few kilobytes or it
// is nowhere.
let HEAD = 8192

export let pictured = (html: string, at: string): string => {
  let flat = html.slice(0, HEAD).replace(/\s+/g, ' ')
  let og = /<meta property="og:image" content="([^"]*)"/.exec(flat) ??
    /<meta content="([^"]*)" property="og:image"/.exec(flat)
  let src = og?.[1]?.trim()
  if (!src) return ''
  try {
    // An app writes its card relative to its own page as often as not, and a
    // relative address on our page would point at our files.
    return new URL(src, at).href
  } catch {
    return ''
  }
}

let cardOf = async (
  blobs: Pick<Objects, 'read'>,
  space: Space,
  app: App,
  env: Host,
) => {
  let prefix = prefixOf(space, app)
  let root = rootOf(prefix, await configOf(blobs, prefix))
  let bytes = await blobs.read(keyed(root, '/'))
  return bytes
    ? pictured(new TextDecoder().decode(bytes), url(space, app, env))
    : ''
}

/** The picture an app's card shows: its chosen screenshot, else the og:image
 * its files name. Older apps use that card until their owner chooses one. */
export let pictureOf = async (
  env: Host & { BLOBS: Parameters<typeof r2Objects>[0] },
  space: Space,
  app: App,
): Promise<string> =>
  screenshot(space, app, env) ||
  await cardOf(r2Objects(env.BLOBS), space, app, env)
