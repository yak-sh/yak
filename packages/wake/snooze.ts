/**
 * Snoozing: setting something aside until a time.
 *
 * `snoozed{until, at, by, via}` hides it from ordinary lists. At `until`, `tick`
 * takes the mark off and leaves `resurfaced{at, by, via}`, which lists read as
 * "back from snooze" and put at the top. Both are marks, so a list asks only
 * whether one is there, and a live read changes when the mark does.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { snoozeUntil } from '@yaks/wake'
 *
 * let thursday = Date.parse('2026-01-01T15:00:00Z')
 * let at = (choice: 'later' | 'tomorrow' | 'week') =>
 *   snoozeUntil(choice, thursday, 'America/Detroit')
 * assertEquals(at('later'), '2026-01-01T18:00:00.000Z')
 * assertEquals(at('tomorrow'), '2026-01-02T14:00:00.000Z')
 * assertEquals(at('week'), '2026-01-05T14:00:00.000Z')
 * ```
 *
 * @module
 */

import type { Bundle, Eid } from '@yaks/graph'

/** The component holding until when something is set aside. */
export let SNOOZED = 'snoozed'

/** The component saying it came back when that time passed. */
export let RESURFACED = 'resurfaced'

/** The times offered, in the order a menu lists them; `date` asks for a day. */
export let SNOOZES = {
  later: 'Later today',
  tomorrow: 'Tomorrow',
  week: 'Next week',
  date: 'On a date',
} as const

/** One of the times offered. */
export type Snooze = keyof typeof SNOOZES

/** The hour a day's snooze ends, on the person's own clock. */
let MORNING = 9

let HOUR = 3_600_000

// The clock of `zone` at an instant, as the UTC instant reading the same.
let wall = (at: number, zone: string): number => {
  let parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at)
  let n = (type: string) => Number(parts.find((p) => p.type == type)?.value)
  return Date.UTC(
    n('year'),
    n('month') - 1,
    n('day'),
    n('hour'),
    n('minute'),
    n('second'),
  )
}

// The instant `zone`'s clock reads the morning of a day, given as its UTC
// midnight. The offset is read at the answer, so a clock change between holds.
let morning = (day: number, zone: string): number => {
  let want = day + MORNING * HOUR
  let guess = want - (wall(want, zone) - want)
  return want - (wall(guess, zone) - guess)
}

/**
 * The instant a choice made at `now` ends, on `zone`'s clock: three hours on,
 * or 9:00 tomorrow, next Monday or the `date` given (`YYYY-MM-DD`). `null`
 * for a day that is no date or has already come.
 */
export let snoozeUntil = (
  choice: Snooze,
  now: number = Date.now(),
  zone = 'UTC',
  date = '',
): string | null => {
  let today = Math.floor(wall(now, zone) / (24 * HOUR)) * 24 * HOUR
  let days = (n: number) => today + n * 24 * HOUR
  let at = choice == 'later'
    ? now + 3 * HOUR
    : choice == 'tomorrow'
    ? morning(days(1), zone)
    : choice == 'week'
    ? morning(days((8 - new Date(today).getUTCDay()) % 7 || 7), zone)
    : /^\d{4}-\d\d-\d\d$/.test(date)
    ? morning(Date.parse(`${date}T00:00:00Z`), zone)
    : NaN
  return at > now ? new Date(at).toISOString() : null
}

/** The patch that sets `eid` aside until `until`. */
export let snooze = (eid: Eid, until: string): Bundle => ({
  entity: { eid },
  [SNOOZED]: { until },
  [RESURFACED]: null,
})

/** The patch that brings `eid` back now. */
export let unsnooze = (eid: Eid): Bundle => ({
  entity: { eid },
  [SNOOZED]: null,
})
