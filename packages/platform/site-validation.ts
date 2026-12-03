import { matches } from '@yaks/blob/serve'
import { KEEP, SITE_TAG, siteLifetime, TAGS } from './kept.ts'

export let checksum = async (body: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(body),
      ),
    ),
  ].map((byte) => byte.toString(16).padStart(2, '0')).join('')

export let validateListing = async (
  req: Request,
  page: Response,
  version?: string,
): Promise<Response> => {
  let body = await page.text()
  let headers = new Headers(page.headers)
  headers.delete('content-length')
  // App provenance follows the page from `fromHome`, even at the apex.
  // Listing changes purge both kinds through the directory's usual hook.
  headers.set(
    'cache-control',
    siteLifetime(headers.has(KEEP) ? 'app' : 'platform'),
  )
  headers.set(
    TAGS,
    [SITE_TAG, ...headers.get(KEEP)?.split(',') ?? []].join(','),
  )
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
