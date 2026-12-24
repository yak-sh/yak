import { addressed } from '@yaks/blob'
import type { App, Space } from './directory-types.ts'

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

// Where app_set's screenshot comes from: an image among the app's uploads,
// named as the call that kept it answered. An upload also answers an
// attachment, the row naming the image, which is 64 hex characters too.
export let shotFrom = (app: string): string =>
  `the eid POST /${app}/api/blob answered for it (64 hex characters, not ` +
  'the attachment it answered beside it; the url it answered works too), ' +
  'or the screenshot from a released, kept preview'

// What app_set says when its screenshot names no image among the app's
// uploads.
export let unshot = (v: string, space: Space, app: App): string =>
  `no image ${v} among ${space.slug}/${app.slug}'s uploads: screenshot is ` +
  shotFrom(app.slug)
