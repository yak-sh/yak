// A worker's own side of its bell (./workers.ts): it looks for work as it
// starts, again at each ring, and ends once it has been idle long enough. What
// the work is, and whose door it is taken through, is the caller's.
import { type Clock, resolvers, system } from '@yaks/fp'

/** How a worker waits for rings. */
export type Options = {
  /** how long it goes without a ring before it ends, in milliseconds (default
   * one minute) */
  idle?: number
  /** look again after `idle` instead of ending: a worker a person waits on
   * is kept ready, and the look fails once its store's door is gone */
  stays?: boolean
  signal?: AbortSignal
  clock?: Clock
}

/** A worker at work. */
export type Rung = {
  /** there are ready runs: false once it is ending, so whoever rang starts
   * another */
  ring: () => boolean
  /** settles once it is idle or told to stop, with nothing left in hand */
  done: Promise<void>
}

/** Work until idle. `work` takes ready runs until there are none, and is
 * handed what to call with the ring it is to hear meanwhile. */
export let rung = (
  work: (hear: (ring: () => void) => void) => Promise<unknown>,
  { idle = 60_000, stays = false, signal, clock = system }: Options = {},
): Rung => {
  let again = false, over = false
  let heard = () => {}
  let stirred = () => {}
  signal?.addEventListener('abort', () => stirred(), { once: true })

  // Whether to look again: at a ring, or after `idle` for one that stays.
  let rest = async (): Promise<boolean> => {
    if (again) return true
    let { promise, resolve } = resolvers<boolean>()
    let cancel = clock.after(idle, () => resolve(stays))
    stirred = () => resolve(again)
    try {
      return await promise
    } finally {
      cancel()
      stirred = () => {}
    }
  }

  let run = async () => {
    try {
      while (!signal?.aborted) {
        again = false
        await work((ring) => heard = ring)
        heard = () => {}
        if (signal?.aborted || !await rest()) return
      }
    } finally {
      over = true
    }
  }

  return {
    ring: () => {
      if (over || signal?.aborted) return false
      again = true
      heard()
      stirred()
      return true
    },
    done: run(),
  }
}
