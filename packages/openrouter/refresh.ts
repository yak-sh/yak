import type { Bundle, Comp, Graph } from '@yaks/graph'
import { guarded, token } from '@yaks/graph/guard'
import { listPrice, type Price } from '@yaks/model'

let fields = (p: object | undefined) =>
  Object.entries(p ?? {}).filter(([, v]) => v != null).sort(([a], [b]) =>
    a.localeCompare(b)
  )

let fingerprint = (p: object | undefined) =>
  token(fields(p).map(([k, v]) => [k, k == 'long' ? fields(v) : v]))

// Before provenance, some stores copied only the rates then available.
// A rate that differs from the shipped list is not ours to overwrite.
let legacy = (held: Price, baseline: Price | undefined) =>
  !!baseline && fields(held).length > 0 &&
  fields(held).every(([k, v]) =>
    k == 'long'
      ? fingerprint(v) == fingerprint(baseline.long)
      : v === baseline[k as keyof Price]
  )

let patch = (row: Bundle, next: Price, at: string): Bundle | undefined => {
  let held = row.price as Price | undefined
  let prior = row.listed_price as Comp | undefined
  let baseline = listPrice(String((row.model as Comp).name))
  let hash = fingerprint(held)
  if (held && (prior ? prior.hash !== hash : !legacy(held, baseline))) return
  let price = { ...held, ...next }
  let changed = fingerprint(price) !== hash
  if (!changed && prior) return
  return {
    entity: { eid: row.entity.eid },
    $was: { price: { '': token(held) }, listed_price: { '': token(prior) } },
    ...changed ? { price } : {},
    listed_price: { hash: fingerprint(price), at },
  }
}

/** The model-row changes owed by a successful listing, never request costs. */
export let refreshed = (
  rows: Bundle[],
  prices: Record<string, Price>,
  at: string,
): Bundle[] =>
  rows.flatMap((row) => {
    let name = String((row.model as Comp).name)
    let next = prices[name] ?? prices[name.replace(/\[[^\]]*\]$/, '')]
    let update = next && patch(row, next, at)
    return update ? [update] : []
  })

/** Bring one store's copy of a model row to its catalogue's `price`. A price
 * set on the copy itself stays, as in {@link refreshed}; a row another writer
 * moved first is left for the next turn. */
export let repriced = async (
  g: Pick<Graph, 'apply'>,
  row: Bundle,
  price: Price | undefined,
  now: number,
): Promise<void> => {
  let name = (row.model as Comp | undefined)?.name
  if (!name || !price) return
  let owed = refreshed(
    [row],
    { [String(name)]: price },
    new Date(now).toISOString(),
  )
  if (owed.length) await guarded(g, owed, { trusted: true })
}
