// How much of a window has gone by a time. A plan's limit window (./route.ts)
// and a billing month (@yaks/billing/pace) both ask it. Pure arithmetic.

const MINUTE = 60_000

/**
 * The percent of a window `minutes` long that has gone by `now`, for a window
 * that ends at `ends` (epoch ms). Before it starts that is 0; from its end, 100.
 *
 * ```ts
 * import { elapsed } from './elapsed.ts'
 * import { equal } from '@yaks/testing'
 *
 * let ends = Date.parse('2026-11-18T00:00:00Z')
 * let day = 24 * 60 * 60_000
 * equal(elapsed(10080, ends, ends - 7 * day), 0)
 * equal(elapsed(10080, ends, ends - 3.5 * day), 50)
 * equal(elapsed(10080, ends, ends + 1), 100)
 * ```
 */
export let elapsed = (minutes: number, ends: number, now: number): number =>
  100 * Math.min(1, Math.max(0, 1 - (ends - now) / (minutes * MINUTE)))
