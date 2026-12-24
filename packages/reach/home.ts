// Where a merged bundle came from, read off the bundle alone: what draws one
// asks this and routes nothing (./mod.ts).
import type { Bundle } from '@yaks/graph'

/** Where a bundle's `entity`, and so its `num`, lives when that is a remote
 * member rather than the caller's own graph (`_stores.entity`). A `num` is
 * its store's own, so one from elsewhere is shown with its home.
 *
 * ```ts
 * import { homeOf } from '@yaks/reach/home'
 * import { assertEquals } from '@std/assert'
 *
 * let eid = 'a3f19c02-4b00-4000-8000-000000000001'
 * assertEquals(
 *   homeOf({ entity: { eid, num: 12 }, _stores: { entity: 'yaks.app' } }),
 *   'yaks.app',
 * )
 * assertEquals(homeOf({ entity: { eid, num: 5 } }), undefined)
 * ```
 */
export let homeOf = (b: Bundle): string | undefined => {
  let at = (b._stores as Record<string, unknown> | undefined)?.entity
  return typeof at == 'string' ? at : undefined
}
