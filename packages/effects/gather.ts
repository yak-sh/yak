// Runs that arrive together, handled in one call. The pool still selects,
// claims and ends each run by itself: this gathers only what their handlers
// do, so a handler that folds a backlog into one rollup writes it once.

import { type Clock, system } from '@yaks/fp'
import type { Handler } from './registry.ts'
import type { Event } from './trace.ts'

type Waiting = {
  event: Event
  done: () => void
  fail: (error: unknown) => void
}

/**
 * A handler given the events of the pooled runs that started together, up to
 * `most` in a call (default 32). How many arrive is the pool's to say (its
 * `max` and `page`), so `run` must do the same work however they are split.
 *
 * Each run keeps its own claim, attempts and ending. When a call for several
 * fails, each is handled again alone within the same attempt, so one bad
 * event spends only its own tries: `run` must be safe to repeat, as any
 * pooled handler is. Where all of them then succeed, no run is left to tell of
 * the failure, so `report` is. Outside a pool an event is handled at once,
 * alone, and so is one a worker took through its store's door: a write there
 * lands under one run's claim, so no call may write for several.
 *
 * ```ts
 * import { gathered } from '@yaks/effects/gather'
 * import { equal } from '@yaks/testing'
 *
 * let calls: string[][] = []
 * let run = gathered((events) => calls.push(events.map((e) => e.entity.eid)))
 * let start = (eid: string) =>
 *   run({ kind: 'created', name: 'post', entity: { eid } }, null!, null!, {
 *     last: () => false,
 *     progressed: () => Promise.resolve(),
 *   })
 * await Promise.all(['a', 'b', 'c'].map(start))
 * equal(calls, [['a', 'b', 'c']])
 * ```
 */
export let gathered = (
  run: (events: Event[]) => unknown,
  { most = 32, clock = system, report }: {
    most?: number
    clock?: Clock
    report?: (error: unknown) => void
  } = {},
): Handler => {
  let waiting: Waiting[] = []
  // Whether every run of the batch succeeded.
  let handle = async (batch: Waiting[]): Promise<boolean> => {
    try {
      await run(batch.map((w) => w.event))
      for (let w of batch) w.done()
      return true
    } catch (error) {
      if (batch.length == 1) {
        batch[0].fail(error)
        return false
      }
      let recovered = true
      for (let w of batch) recovered = await handle([w]) && recovered
      if (recovered) report?.(error)
      return recovered
    }
  }
  let flush = async () => {
    let all = waiting
    waiting = []
    for (let i = 0; i < all.length; i += most) {
      await handle(all.slice(i, i + most))
    }
  }
  return (event, _tx, _write, attempt) => {
    if (!attempt || attempt.claim) return run([event])
    return new Promise<void>((done, fail) => {
      waiting.push({ event, done, fail })
      if (waiting.length == 1) clock.after(0, () => void flush())
    })
  }
}
