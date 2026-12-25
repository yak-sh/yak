// What a `uses` link says of the calls made through it: how many this month,
// as @yaks/egress counts them, and the most it may make.
import type { Bundle, Comp } from '@yaks/graph'
import { USES } from './identity.ts'

/** The component a link's month of calls is kept in. */
export let CALLS = 'calls'
/**
 * The UTC month an instant falls in, as YYYY-MM.
 *
 * ```ts
 * import { monthOf } from '@yaks/connections/calls'
 * import { equal } from '@yaks/testing'
 *
 * equal(monthOf(Date.UTC(2026, 9, 31, 23, 59)), '2026-10')
 * ```
 */
export let monthOf = (ms: number): string =>
  new Date(ms).toISOString().slice(0, 7)

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/** How many calls went out through a link in a month: none for a month it
 * holds no count of. */
export let spent = (link: Bundle | undefined, month: string): number => {
  let c = comp(link, CALLS)
  return c.month == month ? Number(c.count ?? 0) : 0
}

/** The most calls a month a link may make, or `null` for no limit. */
export let capOf = (link: Bundle | undefined): number | null => {
  let cap = comp(link, USES).cap
  return typeof cap == 'number' ? cap : null
}
