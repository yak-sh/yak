// The effects this package contributes: `speech_hear`, which hears an upload
// whole once asked, where the host lends a way to listen.
import type { Graph } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import type { Listen } from './hearing.ts'

/** What a host lends a store whose recordings are heard. */
export type Lent = { store?: { graph?: Graph }; listen?: Listen }

export let effects = (
  host: { graph: Graph },
  { store, listen }: Lent = {},
): Handlers =>
  listen
    ? {
      // Loaded as a store first hears, not as every store wakes.
      speech_hear: async (event, _tx, _write, attempt) =>
        await (await import('./hearing.ts')).hearWhole(
          store?.graph ?? host.graph,
          listen,
          event.entity.eid,
          attempt,
        ),
    }
    : {}
