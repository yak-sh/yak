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
