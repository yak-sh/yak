/**
 * A long-running process can sleep until the next wake instead of polling at a
 * fixed rate. The cap lets newly written wakes be noticed without a
 * subscription, sleeping ones a write made hold among them, and keeps an empty
 * graph and a far-off date within `setTimeout`'s range. Stopping aborts only
 * the wait: a graph write already underway finishes its phases.
 * @module
 */

import { type Clock, sleep, system } from '@yaks/fp'
import { soonest } from './due.ts'
import { rouse } from './while.ts'
import { type Driver, tick, type Ticked } from './tick.ts'

/** The loop's lifetime, its maximum sleep, and a callback run after each
 * tick. */
export type LoopOpts = {
  /** abort to stop the loop and release its timer */
  signal?: AbortSignal
  /** maximum sleep in milliseconds (default one minute); also the retry
   * interval for wakes whose transaction was rejected, and the delay while the
   * graph has nothing scheduled */
  cap?: number
  /** called after each tick with the fired and rejected wakes, a wake its
   * `while` could not arm among the rejected */
  onTick?: (result: Ticked) => void | Promise<void>
  /** called once as the loop starts, with what ends its present sleep early;
   * returns what stops listening */
  listen?: (nudge: () => void) => () => void
  /** the time each tick is at, and the timer the loop sleeps on (default the
   * runtime's) */
  clock?: Clock
}

/**
 * Rouse and tick immediately, then sleep until the next due instant or the
 * cap, whichever is sooner. A wake whose transaction was rejected on one pass
 * stays due for the next; effects run through the graph. Uses only web timers
 * and `AbortSignal`, available in Deno and Node alike.
 *
 * The first tick happens whatever the signal's state, so one that has already
 * aborted produces exactly one pass — which is how a short-lived process fires
 * what is overdue as it starts up.
 *
 * ```ts
 * import { loop } from '@yaks/wake/deno'
 *
 * let stop = new AbortController()
 * // let running = loop(graph, { signal: stop.signal })
 * // stop.abort()
 * // await running
 * ```
 */
export let loop = async (
  graph: Driver,
  opts: LoopOpts = {},
): Promise<void> => {
  let cap = opts.cap ?? 60_000
  let clock = opts.clock ?? system
  if (!Number.isFinite(cap) || cap <= 0 || cap > 2_147_483_647) {
    throw new RangeError('wake loop cap must be within setTimeout range')
  }
  let nap = new AbortController()
  let deaf = opts.listen?.(() => nap.abort())
  // One pass first, always: a signal that is already aborted means a
  // short-lived process — a one-off command run to fire whatever is overdue —
  // and it still owes the graph the tick it was started for.
  try {
    do {
      // A nudge during this pass cuts the sleep after it.
      nap = new AbortController()
      let now = clock.now()
      let { refused } = await rouse(graph, now)
      let result = await tick(graph, now)
      await opts.onTick?.({
        ...result,
        refused: [...refused, ...result.refused],
      })
      if (opts.signal?.aborted) break
      // Keep the read at the tick's instant: a wake that became due while an
      // effect ran needs a zero-delay pass, not a whole cap's extra wait.
      let at = await soonest(graph, now)
      await sleep(
        Math.min(cap, Math.max(0, (at ?? Infinity) - clock.now())),
        opts.signal ? AbortSignal.any([opts.signal, nap.signal]) : nap.signal,
        clock,
      )
    } while (!opts.signal?.aborted)
  } finally {
    deaf?.()
  }
}
