// The daily price wake an Operator's store seeded for itself before the
// directory alone refreshed model prices (T-11874), taken out so it stops
// starting an idle store each day.
import type { Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import type { Meta } from '@yaks/sqlite'

/** Where a store says its price wake is gone. */
export let PRICE_WAKE = 'operator:price-wake'

/** The pass, once a store. Answers whether another alarm has work. */
export let priceWakeBackfill = async (
  { g, marks }: { g: Graph; marks?: Pick<Meta, 'get' | 'set'> },
): Promise<boolean> => {
  if (!marks || marks.get(PRICE_WAKE) == 'done') return false
  let rows = await g.read(line`.price_refresh&.fields=entity.eid`)
  if (rows.length) {
    await g.apply(
      rows.map(({ entity }) => ({
        entity: { eid: entity.eid },
        tombstone: {},
      })),
      { trusted: true },
    )
  }
  marks.set(PRICE_WAKE, 'done')
  return false
}
