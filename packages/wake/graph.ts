// The graph plugins this package contributes: the module a server imports at
// `@yaks/wake/graph` to get the behaviour a write to the graph gets. It calls
// no handler — `tick` writes `fired` and advances the wake, and the graph's
// other rules do the rest. Once a write commits, the sleeping wakes it made
// hold are roused (./rousing.ts), on every host that composes this.

import type { Bundle, Graph, Plugin } from '@yaks/graph'
import { asking } from '@yaks/graph/asker'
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
  /** runs what it is given before the graph closes (@yaks/host `Host.defer`) */
  defer?: (release: () => void | Promise<void>) => void
}

// Rouses behind the commits it hears, one pass at a time: those that land
// during a pass share the next. A pass reads whole queries, which can queue
// behind slow ones, and a commit that waited for it held its writer after the
// write had landed: a shell command's start waited on it (bug 5dc62b1c).
// Once settled it rouses in the commit again, since nothing is left to wait
// for a pass begun later.
let behind = (
  rouse: (bundles: Bundle[]) => Promise<unknown>,
  failed: (error: unknown) => void,
) => {
  let owed: Bundle[] | undefined, going: Promise<void> | undefined
  let settled = false
  let passes = async () => {
    while (owed) {
      let bundles = owed
      owed = undefined
      try {
        await rouse(bundles)
      } catch (error) {
        failed(error)
      }
    }
    going = undefined
  }
  return {
    wrote: async (bundles: Bundle[]) => {
      if (settled) return void await rouse(bundles)
      owed = [...owed ?? [], ...bundles]
      // It answers no one commit, so none's caller, abort or timing is its.
      going ??= asking({
        door: '@yaks/wake',
        session: undefined,
        page: undefined,
        signal: undefined,
        locked: undefined,
      }, () => Promise.resolve().then(passes))
    },
    settle: async () => {
      settled = true
      await going
    },
  }
}

/** `wake{at, every, while, target, note}`, the recurrence that moves one on,
 * and the rousing of those a commit made hold: behind the commit on a host that
 * can wait for it before closing, else before the write answers. A lent rousing
 * and a single owner's are always awaited: such a host (a Durable Object) can
 * be evicted without closing. */
export let plugins = (host: Host, options: Options = {}): Plugin[] => {
  let sleeping = options.rousing ?? rousing({
    read: (q, o) => host.graph.read(q, o),
    apply: (b, o) => host.graph.apply(b, o),
  }, {
    singleOwner: options.singleOwner,
    refused: (wake, error) =>
      void host.report?.(error, { during: { entity: wake.entity.eid } }),
  })
  let after = !options.rousing && !options.singleOwner && host.defer
    ? behind(sleeping.wrote, (error) => void host.report?.(error))
    : undefined
  if (after) host.defer!(after.settle)
  let plugin = wakes()
  return [{
    ...plugin,
    hooks: {
      ...plugin.hooks,
      effect: async (bundles) => {
        await (after ?? sleeping).wrote(bundles)
        return bundles
      },
    },
  }]
}
