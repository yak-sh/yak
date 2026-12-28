// What a transcript cost, in dollars. Each request's `cost` (@yaks/model) is
// stored on its entry, beside its `usage`: the dollars the provider reported
// wherever it reports them (OpenRouter's usage, Claude Code's closing line),
// and otherwise the usage weighed at the `price` on the row of the model that
// answered it, in the transaction that writes the usage: the price that
// transaction gives it, as a model's first request does, or else the one it
// has (@yaks/model `requesting`). A model with no price
// leaves its requests unweighed, since absent beats zero.
//
// A session's `cost` is the sum of its entries' and is never stored: a second
// copy would drift from the entries it sums, and a transcript whose entries
// record no cost has none, not zero.

import type { Bundle, Comp, Hook } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { after } from '@yaks/fp'
import type { Reply } from '@yaks/model'
import { planPrice } from '@yaks/model/plan-price'
import {
  COST,
  MODEL,
  PRICE,
  type Price,
  PROVIDER,
  USAGE,
  type Usage,
  weigh,
} from '@yaks/model/vocab'
import type { DerivedProp } from '@yaks/sql'
import { col, eq, fn, join, select, sub, table } from '@yaks/sql/core'
import { ASK, USING } from './native.ts'

// The models whose price weighs an entry, first that has one: the model that
// answered (`ask.served`), then the one it asked (`ask.to`) or its `using`
// names.
let served = (b: Bundle | undefined): string[] => {
  let ask = b?.[ASK] as Comp | undefined
  let to = ask?.to ?? (b?.[USING] as Comp | undefined)?.model
  return [ask?.served, to].filter((m) => m != null).map(String)
}

/**
 * What a reply says of the model that answered `ask`, where it names another
 * than the one asked: an alias is answered by a release, and the release is
 * what has a price. `ask` is the component to write on the request, and `rows`
 * names the release's row, which @yaks/model `requesting` prices. Every path
 * that completes a request writes both, or the request goes unweighed.
 */
export let answeredBy = (
  ask: Bundle,
  reply: Pick<Reply, 'model'>,
): { ask: { [ASK]?: Comp }; rows: Bundle[] } => {
  let was = ask[ASK] as Comp | undefined
  let eid = reply.model ? identityEid(MODEL, [reply.model]) : undefined
  return !eid || eid == was?.to ? { ask: {}, rows: [] } : {
    ask: { [ASK]: { ...was, served: eid } },
    rows: [{ entity: { eid }, [MODEL]: { name: reply.model } }],
  }
}

/**
 * The precondition that weighs a request its provider named no price for: a
 * bundle carrying `usage` and no `cost` gains `cost{dollars, reported: false}`
 * when the model that answered it has a `price`, the batch's or else the
 * stored one. The model and the counts are the bundle's over the entry as
 * stored, so a patch that only adds the usage is weighed whole; a cost the
 * entry already records stands.
 */
export let weighing: Hook = (bundles, tx) => {
  let owed = bundles.filter((b) => b[USAGE] && !(COST in b))
  if (!owed.length) return bundles
  let eids = owed.map((b) => b.entity.eid)
  return after(tx.get(eids, [ASK, USING, USAGE, COST]), (held) => {
    let stored = new Map(held.map((b) => [b.entity.eid, b]))
    let was = (b: Bundle) => stored.get(b.entity.eid)
    let fresh = owed.filter((b) => !was(b)?.[COST])
    let model = (b: Bundle) => {
      let w = was(b)
      let over = (c: string) => ({ ...w?.[c] as Comp, ...b[c] as Comp })
      return served({ ...b, [ASK]: over(ASK), [USING]: over(USING) })
    }
    let provider = (b: Bundle) =>
      ((b[USING] as Comp)?.provider ?? (was(b)?.[USING] as Comp)?.provider) as
        | string
        | undefined
    let ids = [
      ...new Set(
        fresh.flatMap((
          b,
        ) => [...model(b), ...(provider(b) ? [provider(b)!] : [])]),
      ),
    ]
    return after(
      ids.length ? tx.get(ids, [PRICE, MODEL, PROVIDER]) : [],
      (rows) => {
        let byId = new Map(rows.map((r) => [r.entity.eid, r]))
        let price = new Map(
          [...rows, ...bundles].filter((r) => r[PRICE]).map((
            r,
          ) => [r.entity.eid, r[PRICE] as Price]),
        )
        let names = new Map(
          [...rows, ...bundles].filter((r) => (r[MODEL] as Comp)?.name).map((
            r,
          ) => [r.entity.eid, String((r[MODEL] as Comp).name)]),
        )
        return bundles.map((b) => {
          let id = fresh.includes(b) && model(b).find((m) => price.has(m))
          if (!id) return b
          let plan = (byId.get(provider(b) ?? '')?.[PROVIDER] as Comp)?.name
          let at = planPrice(price.get(id), names.get(id) ?? '', plan)
          if (!at) return b
          let usage = { ...was(b)?.[USAGE] as Usage, ...b[USAGE] as Usage }
          return {
            ...b,
            [COST]: { dollars: weigh(at, usage), reported: false },
          }
        })
      },
    )
  })
}

/** `session.cost` as SQL, for @yaks/sqlite's derived-property registry: the
 * dollars its entries record, or nothing where none records any. */
export let sessionCost: DerivedProp = {
  stable: true,
  tag: 'number',
  expr: (owner) =>
    sub(select({
      cols: [fn('sum', col('dollars', 'k'))],
      from: table('entry', 'e'),
      joins: [
        join(table(COST, 'k'), eq(col('entity', 'k'), col('entity', 'e'))),
      ],
      where: eq(col('session', 'e'), owner),
    })),
}
