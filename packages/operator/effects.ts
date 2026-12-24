// The effects an app's store owes its space's Operator: `decision_ask`, where
// the host lends the way to the space's Updates.
import type { Graph } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import type { Updates } from './app-decision-ask.ts'

/** What a host lends a store whose decisions are asked in Updates. */
export type Lent = {
  store?: { graph?: Graph }
  /** the way to Updates now, or null for a store with none */
  updates?: () => Promise<Updates | null>
}

export let effects = (
  host: { graph: Graph },
  { store, updates }: Lent = {},
): Handlers =>
  updates
    ? {
      // Loaded as a store first asks, not as every store wakes.
      decision_ask: async (event) =>
        await (await import('./app-decision-ask.ts')).syncing(
          store?.graph ?? host.graph,
          updates,
          event.entity.eid,
        ),
    }
    : {}
