/** `items` in runs of at most `size`, in order.
 *
 * ```ts
 * import { bites } from '@yaks/fp'
 * import { equal } from '@yaks/testing'
 *
 * equal(bites([1, 2, 3], 2), [[1, 2], [3]])
 * equal(bites([], 2), [])
 * ```
 */
export let bites = <T>(items: readonly T[], size: number): T[][] =>
  Array.from(
    { length: Math.ceil(items.length / size) },
    (_, i) => items.slice(i * size, (i + 1) * size),
  )
