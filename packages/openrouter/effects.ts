import type { Handlers } from '@yaks/effects'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { type Clock, system } from '@yaks/fp'
import { line } from '@yaks/query'
import { listing } from './list.ts'
import { prices } from './prices.ts'
import { refreshed } from './refresh.ts'

let schedule = derivedEid('@yaks/openrouter daily model prices')

/** Seed a graph-owned daily wake, and apply that day's public prices. */
export let effects = (
  host: { fetch?: typeof fetch },
  { clock = system }: { clock?: Clock } = {},
): Handlers => ({
  model_prices_seed: async (_event, tx, write, attempt) => {
    if (!(await tx.read(line`.model .limit=1 .fields=model.name`)).length) {
      return
    }
    let now = clock.now()
    if ((await tx.get([schedule], ['wake']))[0]?.wake) return
    // A worker's `write` waits for its answer, past this catch; `land` does not.
    let land = attempt?.land ?? write
    try {
      await land([{
        entity: { eid: schedule },
        $was: { entity: { eid: null } },
        price_refresh: {},
        wake: { at: new Date(now).toISOString(), every: '1d' },
      }])
    } catch (error) {
      // Another run seeded it first, and its wake stands.
      if (!(error instanceof Stale) || error.eid != schedule) throw error
    }
  },
  model_prices_refresh: async (_event, tx, write) => {
    let imported = prices(await listing(host.fetch))
    if (!Object.keys(imported).length) {
      throw new Error('OpenRouter listed no model prices')
    }
    let at = new Date(clock.now()).toISOString()
    await write(refreshed(
      await tx.read(line`.model ?price ?listed_price`),
      imported,
      at,
    ))
  },
})
