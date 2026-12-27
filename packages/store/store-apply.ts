// The writes of a store's composed graph, held to what the store keeps true
// around them: a trusted write runs as the kernel's own, a failed one forgets
// what memory held of it, and each commits under the serving copy's fence.
import { elapsed } from '@yaks/workerd/hops'
import { isPromise } from '@yaks/fp'
import { applyOptions, type ApplyOpts, type Graph } from '@yaks/graph'
import type { Settled } from '@yaks/sql'
import { type FencedGraph, type FenceScope, NONE } from './fenced-graph.ts'

/** What a store lends its graph's writes. */
export type StoreApplyHost = {
  /** the fence its writes commit under, where the store has one */
  fence?: FencedGraph
  scope: FenceScope
  /** runs a write as the kernel's own */
  trusted: <T>(body: () => T) => T
  /** runs a write whose failure forgets memory's copy of the store's marks */
  forgetting: <T>(body: () => T) => T
  /** the graph's own `apply`, or one that follows the graph that stands */
  standing?: (apply: Graph['apply']) => Graph['apply']
  /** runs the store's bookkeeping under a fence, where a copy needs one */
  booking?: <T extends Settled>(body: () => T) => Promise<T> | T
}

/** Hold `g`'s writes to the store's boundaries, in place. */
export let storeApply = (g: Graph, host: StoreApplyHost): Graph => {
  let { fence, scope, booking } = host
  let trusted = <T>(opts: ApplyOpts | undefined, body: () => T): T =>
    opts?.trusted ? host.trusted(body) : body()
  let { admit, book } = g
  let apply = host.standing?.(g.apply) ?? g.apply
  if (booking) {
    g.book = (...args) =>
      booking(() => {
        let written = book(...args)
        if (isPromise(written)) {
          throw new Error('App bookkeeping must be synchronous')
        }
        return written
      })
  }
  g.apply = (bundles, opts) => {
    applyOptions(opts)
    let run = () =>
      host.forgetting(() => trusted(opts, () => apply(bundles, opts)))
    return fence ? fence.apply(g, bundles, opts, run) : run()
  }
  g.admit = (bundles, opts) => {
    let run = () => trusted(opts, () => admit(bundles, opts))
    return fence ? scope.write.run(NONE, run) : run()
  }
  return g
}

/** A write's answer waits on the effects it runs before answering (@yaks/graph
 * `observing`), so their time is summed on its request as
 * `apply_effects_wait`, apart from the commit before them. */
export let effectsTimed = <T>(run: () => T): T => {
  let out = run()
  return (isPromise(out) ? elapsed('apply_effects_wait', () => out) : out) as T
}
