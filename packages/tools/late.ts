// How late a thread runs its timers while something is going on, so a call that
// took long says whether its thread was busy with other work.
import type { Clock } from '@yaks/fp'

/**
 * Sum how late this thread runs a timer set every `every` ms, from now until
 * the answer is called, which stops it and says the total in ms. A thread held
 * past the last tick counts too.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { lateness } from './late.ts'
 *
 * let at = 0, tick = () => {}
 * let stop = lateness({
 *   now: () => at,
 *   after: (_ms, run) => (tick = run, () => {}),
 * })
 * at = 100
 * tick() // on time
 * at = 700
 * tick() // 500 ms late
 * at = 1000
 * equal(stop(), 700) // and 200 ms past the tick due at 800
 * ```
 */
export let lateness = (clock: Clock, every = 100): () => number => {
  let total = 0, due = clock.now() + every
  let over = () => Math.max(0, clock.now() - due)
  let look = () => {
    total += over()
    due = clock.now() + every
    cancel = clock.after(every, look)
  }
  let cancel = clock.after(every, look)
  return () => {
    cancel()
    return total + over()
  }
}
