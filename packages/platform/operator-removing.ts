/**
 * Removing rows from a space's Operator: `$delete` written on them through
 * its store's `/apply` (yaks.app's operator-api.ts) by the kernel, which takes
 * what exists only because of them too (./operator-remove.ts).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'

/** The write that removes `ids`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(removeAsked(operatorRemove(['t1', 't2'])), ['t1', 't2'])
 * equal(removeAsked([{ entity: { eid: 't1' }, doc: {} }]), undefined)
 * equal(removeAsked([]), undefined)
 * ```
 */
export let operatorRemove = (ids: string[]): Bundle[] =>
  ids.map((eid) => ({ entity: { eid }, $delete: true }))

/** What `bundles` remove, when that is all they do. */
export let removeAsked = (bundles: Bundle[]): string[] | undefined =>
  bundles.length &&
    bundles.every((b) =>
      b.entity?.eid && b.$delete === true &&
      Object.keys(b).every((k) => k == 'entity' || k == '$delete')
    )
    ? bundles.map((b) => b.entity.eid)
    : undefined
