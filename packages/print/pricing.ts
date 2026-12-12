// What a book sells for, from what Lulu charges to print it.
import { catalogued } from './layout.ts'

/** The seller's terms, in cents. `margin` is added to an order's print
 * cost, and the `hardcover` floor (a casewrap or linen book) or the `paperback` one
 * (any other) is its first copy's least price. `extra` prices each further copy of the same book: at least
 * its binding's floor, and never below Lulu's cost for that copy plus
 * `extra.margin` after Stripe's fee. Without `extra` the floors are per
 * copy. An extra copy priced above its floor also holds back `extra.reserve`
of what it adds for refunds; at the floor the margin carries it. The sum is rounded up to .99 by default, truncated to dollars with
 * `wholeDollars`, or kept to the cent with `exact`; an extra copy's price
 * is rounded up, never down. */
export type Pricing = {
  margin: number
  hardcover?: number
  paperback?: number
  extra?: {
    margin: number
    reserve?: number
    hardcover?: number
    paperback?: number
  }
  wholeDollars?: boolean
  exact?: boolean
}

/** The least price ending in .99 that is at least `cents`. */
let ninetyNine = (cents: number) => Math.ceil((cents - 99) / 100) * 100 + 99

let hardcovers = new Set(['casewrap', 'linen'])

let floor = (
  terms: { hardcover?: number; paperback?: number },
  product: string,
) =>
  (hardcovers.has(catalogued(product)?.binding ?? '')
    ? terms.hardcover
    : terms.paperback) ?? 0

/** One more copy of a book that costs `unit` to print: the least whole
 * price, in the seller's rounding, that leaves `extra.margin` once Lulu and
 * Stripe are paid and `extra.reserve` is held on what it adds above its
 * binding's floor, and at least that floor. */
export let each = (terms: Pricing, unit: number, product: string): number => {
  let extra = terms.extra
  if (!extra) return price(terms, unit, product, 1)
  // Stripe keeps 2.9% of what the copy adds to a payment; its 30¢ and
  // Lulu's fulfillment fee come once a payment, out of the first copy or,
  // when every copy is an extra one, out of the margin. What the floor
  // leaves short is grossed up by the fee and the reserve both.
  let least = floor(extra, product)
  let short = unit + extra.margin - least * (1 - 0.029)
  if (short > 0) {
    least += Math.ceil(short / (1 - 0.029 - (extra.reserve ?? 0)))
  }
  return terms.exact
    ? least
    : terms.wholeDollars
    ? Math.ceil(least / 100) * 100
    : ninetyNine(least)
}

/** What Lulu charges to print one copy, from its `cost` for `quantity`
 * copies, `fee` of it charged once an order. */
export let unit = (cost: number, fee: number, quantity: number): number =>
  Math.ceil((cost - fee) / quantity)

/** An order's price before shipping and tax: its first copy, at `first`
 * when the seller fixed it (a shared link, a custom book) or else from
 * Lulu's cost for it and the order's `fee` plus the margin above the floor,
 * and each further copy at `each`. `cost` is Lulu's charge for all
 * `quantity` copies, the fee included. */
/// let terms = { margin: 0, hardcover: 4900, paperback: 2300, wholeDollars: true }
/// price(terms, 1000, '0600X0900.BW.STD.LW.060UC444.MNG', 1) -> 4900
/// price(terms, 1000, '0850X1100.FC.STD.CO.080CW444.GXX', 1) -> 2300
/// price(terms, 6150, '0850X1100.FC.STD.CO.080CW444.GXX', 1) -> 6100
export let price = (
  terms: Pricing,
  cost: number,
  product: string,
  quantity: number,
  first?: number,
  fee = 0,
): number => {
  if (!terms.extra && first === undefined) {
    let sum = cost + terms.margin
    let rounded = terms.exact
      ? sum
      : terms.wholeDollars
      ? Math.floor(sum / 100) * 100
      : ninetyNine(sum)
    return Math.max(rounded, floor(terms, product) * quantity)
  }
  let one = unit(cost, fee, quantity)
  return (first ??
    price({ ...terms, extra: undefined }, one + fee, product, 1)) +
    (quantity - 1) * each(terms, one, product)
}
