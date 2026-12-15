// Poll committed revisions, not computed session status. A file can be written
// by another process, which an in-process subscription would never hear; the
// store's own commits, where the waiter can hear them, end a beat early.
import { type Clock, sleep, system } from '@yaks/fp'
import type { Graph } from '@yaks/graph'

// The first beat. Each beat doubles it up to `every`, so a wait answers within
// about the time it has already waited, and a long one costs a read a beat.
let start = 25

/** Tells `stirred` of each commit a store makes in this process, until the
 * function it answers is called. */
export type Heard = (stirred: () => void) => () => void

/** Read initially and after committed changes, on a beat that starts at 25 ms
 * and doubles until it is `every` (a second by default). Always yield once
 * more on timeout or abort. Stores without revision support are read on each
 * beat. The revision is sampled before the caller's read, so a write during
 * that read cannot be missed. A waiter in the store's own process, given
 * `heard`, reads again as each of its commits lands rather than on the next
 * beat, which then only finds writes made elsewhere. */
export async function* changes(
  graph: { storage: Pick<Graph['storage'], 'revision'> },
  options: {
    every?: number
    timeout?: number
    signal?: AbortSignal
    clock?: Clock
    heard?: Heard
  } = {},
): AsyncGenerator<boolean> {
  let clock = options.clock ?? system
  let every = options.every ?? 1000
  let end = clock.now() + (options.timeout ?? Infinity)
  let beat = Math.min(start, every)
  let first = true, prior: unknown
  // A commit heard since the revision was last sampled, and how it ends a
  // beat under way.
  let stirred = false, wake = () => {}
  let unheard = options.heard?.(() => {
    stirred = true
    wake()
  })
  try {
    for (;;) {
      let done = !!options.signal?.aborted || clock.now() >= end
      stirred = false
      let revision = await graph.storage.revision?.()
      if (first || done || revision === undefined || revision !== prior) {
        prior = revision
        first = false
        yield done
      }
      if (done) return
      if (stirred) continue
      let cut = new AbortController()
      wake = () => cut.abort()
      await sleep(
        Math.min(beat, Math.max(0, end - clock.now())),
        options.signal
          ? AbortSignal.any([options.signal, cut.signal])
          : cut.signal,
        clock,
      )
      wake = () => {}
      beat = Math.min(beat * 2, every)
    }
  } finally {
    unheard?.()
  }
}
