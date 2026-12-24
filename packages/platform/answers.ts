// What a response says of itself, to a cache and to a reader of it.
import { YEAR } from './space-file.ts'

/** What Files says of bytes that cannot change under their key: source-named
 * files and content-addressed blobs. Metadata and access are decided by the
 * gateway, outside this cache. */
export let immutable: { 'cache-control': string } = {
  'cache-control': `public, max-age=${YEAR}, immutable`,
}

/** Whether a browser goes on to run this answer, so that its scripts ask the
 * app's store next: an HTML page, sent whole or revalidated. */
export let opens = (res: Response): boolean =>
  (res.status == 200 || res.status == 304) &&
  (res.headers.get('content-type') ?? '').startsWith('text/html')
