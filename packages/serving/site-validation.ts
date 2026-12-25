import { matches } from '@yaks/blob/serve'
import {
  cardTag,
  COPIED,
  KEEP,
  SEEN,
  SITE_TAG,
  siteLifetime,
  TAGS,
  UNKEPT,
} from './kept.ts'

export let checksum = async (body: string): Promise<string> =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(body),
      ),
    ),
  ].map((byte) => byte.toString(16).padStart(2, '0')).join('')

// `body` under `headers`, or a 304 where `req` already holds what their etag
// names.
let conditional = (
  req: Request,
  headers: Headers,
  body: BodyInit | null,
  status = 200,
): Response =>
  matches(req.headers.get('if-none-match'), headers.get('etag') ?? '')
    ? new Response(null, { status: 304, headers })
    : new Response(body, { status, headers })

/** An answer as Site sends it when it may not be kept: what it said only to
 * Site taken off, and told not to be shared. */
export let unshared = (page: Response): Response => {
  let headers = new Headers(page.headers)
  for (let name of [KEEP, SEEN, COPIED]) headers.delete(name)
  headers.set('cache-control', UNKEPT)
  return new Response(page.body, { status: page.status, headers })
}

/** `body` sent under `headers`, validated by its own bytes. A HEAD has no
 * bytes to name, so it carries no etag, and `body` is not read. */
export let etagged = async (
  req: Request,
  body: string,
  headers: Headers,
): Promise<Response> => {
  headers.delete('content-length')
  headers.delete('etag')
  if (req.method == 'HEAD') return new Response(null, { headers })
  headers.set('etag', `W/"${await checksum(body)}"`)
  return conditional(req, headers, body)
}

/** A listing's picture as Site keeps it: its etag is the one it came with, and
 * it is purged with the listing that shows it. A card's redirect (`card`, the
 * app's eid) is purged by a release of its app too, since its files say where
 * it points. */
export let pictured = (
  req: Request,
  page: Response,
  card?: string,
): Response => {
  let headers = new Headers(page.headers)
  headers.set('cache-control', siteLifetime('app'))
  headers.set(
    TAGS,
    [SITE_TAG, ...card ? [cardTag(card)] : []].join(','),
  )
  return conditional(req, headers, page.body, page.status)
}

/** A platform page as Site keeps it. `tags` are what purges it: the site's
 * listings for a page drawn from the directory, none for one drawn from the
 * deploy's own files alone, which only its background revalidation changes. */
export let validateListing = async (
  req: Request,
  page: Response,
  version?: string,
  tags: string[] = [SITE_TAG],
): Promise<Response> => {
  let body = await page.text()
  let headers = new Headers(page.headers)
  headers.delete('content-length')
  // The home app's page (`fromHome`) carries its app's tags, which its
  // releases purge; listing changes and deploys purge both kinds.
  headers.set(
    'cache-control',
    siteLifetime(headers.has(KEEP) ? 'apex' : 'platform'),
  )
  let purged = [...tags, ...headers.get(KEEP)?.split(',') ?? []]
  if (purged.length) headers.set(TAGS, purged.join(','))
  headers.delete(KEEP)
  if (version) headers.set('x-yak-version', version)
  // A revalidation must replace deployment metadata even when the page's
  // rendered bytes are identical across deployments.
  headers.set(
    'etag',
    `W/"${await checksum(
      JSON.stringify([headers.get('x-yak-version'), body]),
    )}"`,
  )
  return conditional(req, headers, body)
}
