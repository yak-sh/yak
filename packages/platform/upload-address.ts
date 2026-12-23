import { addressed } from '@yaks/blob'

/// shaOf('/cookbook/api/blob/' + 'a'.repeat(64) + '/' + 'b'.repeat(64)) -> 'a'.repeat(64)
/// shaOf('./api/blob/' + 'c'.repeat(64)) -> 'c'.repeat(64)
/// shaOf('d'.repeat(64)) -> 'd'.repeat(64)
/// shaOf('./api/blob/nope') -> null
/** The upload an address names: what `POST ./api/blob` answered as its `url`,
 * relative or whole, or as its `eid`, the bare SHA-256. */
export let shaOf = (address: unknown): string | null => {
  if (typeof address != 'string') return null
  let path = address.split(/[?#]/)[0]
  let at = path.lastIndexOf('/api/blob/')
  return addressed(at < 0 ? path : path.slice(at + '/api/blob/'.length))?.sha ??
    null
}
