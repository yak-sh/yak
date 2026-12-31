// One clock for the light and for what the village does through its day.
/** A day in seconds. */
export let DAY = 20 * 60
/** Where the sun is in its day, from 0 to 1. */
let start = 0.36
let mod = (n: number, by: number) => ((n % by) + by) % by
export let day = (seconds: number) => mod(seconds / DAY + start, 1)

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const
export type Season = typeof SEASONS[number]
export const SEASON_DAYS = 8

/** Seasons turn at the same midnight as the sun, on the shared clock. */
export let seasonAt = (seconds: number) => {
  let cycle = mod((seconds / DAY + start) / SEASON_DAYS, SEASONS.length)
  let index = Math.floor(cycle)
  return { season: SEASONS[index], index, within: cycle - index }
}

/** A spell is a quarter of a day, in seconds: how long a herd keeps to one
 * errand (herd.ts). Spells turn with the same midnight as the seasons. */
export const SPELL = DAY / 4

/** Which spell it is, counted from the clock's start; which quarter of its
 * day, 1 from first light; and how many seconds of it have gone. */
export let spellAt = (seconds: number) => {
  let n = (seconds / DAY + start) * 4, index = Math.floor(n)
  return { index, quarter: mod(index, 4), into: (n - index) * SPELL }
}

/** When a spell begins, on the shared clock. */
export let spellStart = (index: number) => (index / 4 - start) * DAY

/** How much daylight there is, from 0 at night to 1 by day, for what is drawn
 * without the scene's own light. */
export let sunAt = (seconds: number) =>
  Math.max(0, Math.min(1, (0.29 - Math.abs(day(seconds) - 0.5)) / 0.08))
