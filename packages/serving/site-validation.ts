import { matches } from '@yaks/blob/serve'
import { KEEP, SITE_TAG, siteLifetime, TAGS } from './kept.ts'

export let checksum = async (body: string): Promise<string> =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(body),
      ),
    ),
  ].map((byte) => byte.toString(16).padStart(2, '0')).join('')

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
  return matches(req.headers.get('if-none-match'), headers.get('etag') ?? '')
    ? new Response(null, { status: 304, headers })
    : new Response(body, { headers })
}
