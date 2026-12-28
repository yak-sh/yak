import type { Handlers } from '@yaks/effects'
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
  model_prices_seed: async (_event, tx, write) => {
    if (!(await tx.read(line`.model .limit=1 .fields=model.name`)).length) {
      return
    }
    let now = clock.now()
    await write(
      [],
      async (tx) =>
        (await tx.get([schedule], ['wake']))[0]?.wake ? [] : [{
          entity: { eid: schedule },
          price_refresh: {},
          wake: { at: new Date(now).toISOString(), every: '1d' },
        }],
    )
  },
  model_prices_refresh: async (_event, _tx, write) => {
    let imported = prices(await listing(host.fetch))
    if (!Object.keys(imported).length) {
      throw new Error('OpenRouter listed no model prices')
    }
    let at = new Date(clock.now()).toISOString()
    await write([], async (tx) =>
      refreshed(
        await tx.read(line`.model ?price ?listed_price`),
        imported,
        at,
      ))
  },
})
