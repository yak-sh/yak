// What a child stack holds, told to the kernel that runs it. Nothing outside a
// store can see its size, so it tells on its first write, then only after a MiB
// of movement: 0.1% of the free space's 1 GiB allowance (at most 0.5% across
// its five apps), and 0.01% of the Plus plan's 10 GiB. An idle store owes no
// timer or alarm. One report is in flight at a time, with no catch-up loop:
// writes arriving meanwhile are folded into the next. A failed report likewise
// waits for a write, never retries on its own.
import { type Bundle, comps, dead } from '@yaks/graph/bundle'
import type { Kernel } from '@yaks/platform/lent'

/** The movement a kernel is told of. */
export let STEP: number = 1024 ** 2

/** Reports a store's size, where it moved, each time it is called. */
export let weighing = (
  kernel: Pick<Kernel, 'known' | 'held' | 'mark' | 'wait' | 'failed'>,
  size: () => number,
): () => void => {
  let pending: Promise<void> | null = null
  let report = async () => {
    try {
      if (!kernel.known()) return
      let bytes = size(), told = kernel.mark.get()
      if (told != null && Math.abs(bytes - Number(told)) < STEP) return
      await kernel.held(bytes)
      kernel.mark.put(String(bytes))
    } catch (error) {
      kernel.failed(error, 'meter bytes')
    }
  }
  return () => {
    if (pending) return
    pending = report().finally(() => pending = null)
    kernel.wait(pending)
  }
}

/** Whether a write changed someone's data: a `_` component is the store's own
 * bookkeeping. */
/// touched([{ entity: { eid: 'a' }, doc: { title: 'Soup' } }]) -> true
/// touched([{ entity: { eid: 'a' }, _seen: {} }]) -> false
export let touched = (bundles: Bundle[]): boolean =>
  bundles.some((b) =>
    dead(b) || comps(b).some(([name]) => !name.startsWith('_'))
  )
