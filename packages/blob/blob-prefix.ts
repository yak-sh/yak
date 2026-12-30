// Stable app upload and private model receipt prefixes.
import { sha256 } from '@yaks/graph/sha256'
import { ownedPrefix } from './file-root.ts'

/** Where an app keeps its uploads: the prefix its row was born with
 * (`app.blobs`), which stays with its store, so a store adopted from a visit
 * still finds the bytes its rows name. A row that names none keeps them
 * beneath its own files, even when its served files come from another app.
 *
 * ```ts
 * import { blobPrefix } from './blob-prefix.ts'
 * import { assertEquals } from '@std/assert'
 * let space = { store: 'ada' }
 * assertEquals(blobPrefix(space, { slug: 'notes' }), 'ada/notes/blobs/')
 * assertEquals(
 *   blobPrefix(space, { slug: 'notes', blobs: 'bo/.apps/b/blobs/' }),
 *   'bo/.apps/b/blobs/',
 * )
 * ```
 */
export let blobPrefix = (
  space: { store: string },
  app: { slug: string; files?: string | null; blobs?: string | null },
): string => app.blobs ?? `${ownedPrefix(space, app)}/blobs/`

/** Where the app keeps private order photos. Draft uploads never share the
 * released app's originals, even if their rows name the same digest. */
export let referencePrefix = (
  space: Parameters<typeof blobPrefix>[0],
  app: Parameters<typeof blobPrefix>[1] & { branch?: number | null },
): string =>
  blobPrefix(space, app) + (app.branch == null ? '' : `@${app.branch}/`)

/** Internal root namespaces cannot be space names or mirrored app files.
 * An app eid keeps the private receipt prefix stable across space renames. */
export let receiptPrefix = (app: { eid: string }) =>
  `.model-receipts/${app.eid}/`

/** Each immutable blob prefix owns its multipart ledger. A visitor's store
 * has a prefix of its own even while it is served under the source app's eid;
 * adopting that store keeps the prefix and resumes the same uploads. Legacy
 * `.uploads/<app eid>/` ledgers are retained because their owners were
 * mixed. */
export let uploadPrefix = (prefix: string): string =>
  `.uploads/by-prefix/${sha256(prefix)}/`
