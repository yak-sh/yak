/**
 * A file kept in a space's bucket, answered to a page that shows it.
 *
 * @module
 */
import type { Bucket } from '@yaks/blob'
import { PICTURES } from '@yaks/session/conversation'
import { attachmentKey } from './attachment-key.ts'
import type { Space } from './directory-types.ts'
import { browserImmutable } from './kept.ts'

/** A file kept in the space, as a page shows it: a picture in place, and
 * anything else saved. One asked for by its bytes (`?sha=`) is kept by the
 * browser for good. */
export let fileAnswer = async (
  bucket: Pick<Bucket, 'get'>,
  space: Pick<Space, 'store'>,
  file: { address: string; media_type: string },
  req?: Request,
): Promise<Response> => {
  let kept = await bucket.get(attachmentKey(space, file.address))
  if (!kept) {
    return new Response('The requested file is missing.', { status: 404 })
  }
  let shows = PICTURES.includes(file.media_type)
  let named = !!req && new URL(req.url).searchParams.get('sha') == file.address
  return new Response(kept.body, {
    headers: {
      'content-type': shows ? file.media_type : 'application/octet-stream',
      'content-disposition': shows ? 'inline' : 'attachment',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': named ? browserImmutable : 'private, no-store',
    },
  })
}
