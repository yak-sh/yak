// The graph plugins this package contributes: the module a server imports at
// `@yaks/wake/graph` to get the behaviour a write to the graph gets. It calls
// no handler — `tick` writes `fired` and advances the wake, and the graph's
// other rules do the rest. Once a write commits, the sleeping wakes it made
// hold are roused (./rousing.ts), on every host that composes this.

import type { Graph, Plugin } from '@yaks/graph'
import { wakes } from './plugin.ts'
import { type Rousing, rousing } from './rousing.ts'

/** What a host lends this plugin. */
export type Options = {
  /** the host's own rousing, where it writes a wake through a door of its own
   * or rouses for more than its commits; made over the host's graph where it
   * lends none */
  rousing?: Rousing
  /** no other process writes this store (./rousing.ts) */
  singleOwner?: boolean
}

/** What this reads of its host, each when a write commits. */
type Host = {
  graph: Graph
  report?: (
    error: unknown,
    context?: { during?: { entity?: string } },
  ) => void | Promise<void>
}

/** `wake{at, every, while, target, note}`, the recurrence that moves one on,
 * and the rousing of those a commit made hold. */
export let plugins = (host: Host, options: Options = {}): Plugin[] => {
  let sleeping = options.rousing ?? rousing({
    read: (q, o) => host.graph.read(q, o),
    apply: (b, o) => host.graph.apply(b, o),
  }, {
    singleOwner: options.singleOwner,
    refused: (wake, error) =>
      void host.report?.(error, { during: { entity: wake.entity.eid } }),
  })
  let plugin = wakes()
  return [{
    ...plugin,
    hooks: {
      ...plugin.hooks,
      effect: async (bundles) => {
        await sleeping.wrote(bundles)
        return bundles
      },
    },
  }]
}
