// What a committed write does for the wakes that sleep: each is asked whether
// the write made its `while` hold, and armed when it did (./while.ts `rouse`).
//
// The conditions are read at every commit. The list of wakes holding any may
// be kept between commits, but only by a store's single owner: another
// process's edit or deletion of a wake is never heard here, and arming from a
// list that missed one would write to a wake that is gone.

import type { Bundle } from '@yaks/graph'
import { comps, dead } from '@yaks/graph/bundle'
import { line } from '@yaks/query'
import { WAKE } from './comp.ts'
import type { Driver } from './tick.ts'
import { rouse, type Roused } from './while.ts'

/** What a host tells {@link rousing} about itself. */
export type RousingOpts = {
  /** the time a pass is at (default `Date.now`) */
  now?: () => number
  /** told of each wake whose condition could not be read, or whose write was
   * refused */
  refused?: (wake: Bundle, error: unknown) => void
  /** no other process writes this store, so its wakes are read once and kept
   * until a commit here writes or deletes one */
  singleOwner?: boolean
}

/** A store's sleeping wakes, roused by what it commits. */
export type Rousing = {
  /** rouse the wakes these committed bundles made hold */
  wrote: (bundles: Bundle[]) => Promise<Roused>
}

/**
 * Rouse `graph`'s sleeping wakes after each commit it is told of.
 *
 * ```ts
 * import { rousing } from '@yaks/wake'
 *
 * // let sleeping = rousing(graph)
 * // after a write commits: await sleeping.wrote(applied)
 * ```
 */
export let rousing = (graph: Driver, opts: RousingOpts = {}): Rousing => {
  let kept: Promise<Bundle[]> | undefined
  let catalog = (now: number) => {
    if (kept) return kept
    let loading = Promise.resolve(
      graph.read(line`.${WAKE}.while`, { now, durable: true }),
    ).then((rows) => structuredClone(rows))
    if (!opts.singleOwner) return loading
    kept = loading
    loading.catch(() => {
      if (kept === loading) kept = undefined
    })
    return loading
  }
  return {
    wrote: async (bundles) => {
      if (
        bundles.some((b) => dead(b) || comps(b).some(([name]) => name == WAKE))
      ) kept = undefined
      let now = (opts.now ?? Date.now)()
      let result = await rouse(graph, now, await catalog(now))
      for (let { wake, error } of result.refused) opts.refused?.(wake, error)
      return result
    },
  }
}
