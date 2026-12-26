/**
 * A file kept in a space's bucket, answered to a page that shows it.
 *
 * @module
 */
import { YEAR } from '@yaks/platform/answers'
import type { Bucket } from '@yaks/blob'
import { PICTURES } from '@yaks/session/conversation-data'
import type { Space } from '@yaks/platform/directory-types'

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
  return fileShown(kept?.body, file, req)
}

/** The answer that shows `body`, the bytes of `file`, wherever its host keeps
 * them, or that says they are missing. */
export let fileShown = (
  body: BodyInit | null | undefined,
  file: { address: string; media_type: string },
  req?: Request,
): Response => {
  if (!body) {
    return new Response('The requested file is missing.', { status: 404 })
  }
  let shows = PICTURES.includes(file.media_type)
  let named = !!req && new URL(req.url).searchParams.get('sha') == file.address
  return new Response(body, {
    headers: {
      'content-type': shows ? file.media_type : 'application/octet-stream',
      'content-disposition': shows ? 'inline' : 'attachment',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': named ? browserImmutable : 'private, no-store',
    },
  })
}

/** Where the space keeps the Operator's attachments in the bucket. */
export let attachmentPrefix = (space: Pick<Space, 'store'>) =>
  `${space.store}/.operator/`

/** Where the attachment with this digest is kept in the space's bucket.
 *
 * ```ts
 * import { attachmentKey } from './space-file.ts'
 * import { assertEquals } from '@std/assert'
 * assertEquals(attachmentKey({ store: 'ada' }, 'c0ffee'), 'ada/.operator/c0ffee')
 * ```
 */
export let attachmentKey = (space: Pick<Space, 'store'>, sha: string): string =>
  attachmentPrefix(space) + sha

/** What the gateway tells a browser of the same bytes: it may keep the exact
 * asset it fetched, while a shared cache must never retain the gateway's
 * answer for a person. */
export let browserImmutable: string = `private, max-age=${YEAR}, immutable`

/** A file as the Operator keeps it in the space's bucket, with the words
 * read from it for a model that cannot read it as it is, once read, and for
 * the picture a page took of itself, the title of the page (@yaks/blob/attachment
 * `Attached`). */
export type KeptFile = {
  name: string
  mime: string
  key: string
  size?: number
  text?: string
  captured?: string
}

/** The id a file attached to the Operator goes by: the digest its key ends
 * in (@yaks/serving/space-attachments). */
export let attachmentId = (file: KeptFile): string =>
  file.key.split('/').at(-1)!
