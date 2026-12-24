// When a thing in the trash is erased: the one rule every stack reads.
//
// A person's delete writes the date its thing goes on the mark itself
// (`trashed.until`). A mark with no date never expires, so what a sweep put in
// the trash, and a mark whose date was lost or cannot be read, is kept.

/** How long the trash keeps what a person deleted. */
export let GRACE: number = 30 * 24 * 60 * 60_000

/** The part of a trash mark that says when its thing is erased, and whether
 * that has begun. */
export type Expiring = { until?: string | null; erasing?: string | null }

/** The date a thing deleted at `now` is erased.
 *
 * ```ts
 * import { goes } from '@yaks/platform/trash-expiry'
 * import { equal } from 'node:assert/strict'
 *
 * equal(goes(Date.parse('2026-12-01T00:00:00Z')), '2026-12-31T00:00:00.000Z')
 * ```
 */
export let goes = (now: number): string => new Date(now + GRACE).toISOString()

let dated = (mark: Expiring | null | undefined): number | null => {
  let at = Date.parse(mark?.until ?? '')
  return Number.isFinite(at) ? at : null
}

/** Whether a thing is to be erased now: its date has come, or an erasure of it
 * began and has yet to finish. One with no readable date is never due.
 *
 * ```ts
 * import { due } from '@yaks/platform/trash-expiry'
 * import { equal } from 'node:assert/strict'
 *
 * let now = Date.parse('2026-12-31T00:00:00Z')
 * equal(due({ until: '2026-12-31T00:00:00Z' }, now), true)
 * equal(due({ until: '2026-12-31T00:00:01Z' }, now), false)
 * equal(due({}, now), false)
 * equal(due({ erasing: '2026-12-30T00:00:00Z' }, now), true)
 * ```
 */
export let due = (
  mark: Expiring | null | undefined,
  now: number,
): boolean => {
  if (mark?.erasing) return true
  let at = dated(mark)
  return at != null && at <= now
}

/** Whole days left before a thing is erased, a part of a day counting as one,
 * or null where it has no date and is kept. */
export let daysLeft = (
  mark: Expiring | null | undefined,
  now: number = Date.now(),
): number | null => {
  let at = dated(mark)
  return at == null ? null : Math.max(0, Math.ceil((at - now) / 86_400_000))
}

/** The date a thing goes, as a person reads it, or null where it is kept. */
export let goesOn = (mark: Expiring | null | undefined): string | null => {
  let at = dated(mark)
  return at == null ? null : new Date(at).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
}
