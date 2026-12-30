// What a book sells for, from what Lulu charges to print it.
import { book } from './catalog.ts'
import { catalogued } from './layout.ts'

/** The seller's terms, in cents. `margin` is added to an order's print
 * cost, and the `hardcover` floor (a casewrap or linen book) or the `paperback` one
 * (any other) is its first copy's least price unless a color perfect-bound
 * book sets a `softcover` floor. Optional `coverage` also makes stock prices
 * cover printing, fees and refunds. `extra` prices each further copy of the same book: at least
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
  softcover?: number
  coverage?: { rate: number; fixed: number; reserve: number }
  extra?: {
    margin: number
    reserve?: number
    hardcover?: number
    paperback?: number
    paperbackMargin?: number
  }
  wholeDollars?: boolean
  /** Charge the stated binding prices regardless of print cost. */
  fixed?: boolean
  exact?: boolean
}

/** The least price ending in .99 that is at least `cents`. */
let ninetyNine = (cents: number) => Math.ceil((cents - 99) / 100) * 100 + 99

let hardcovers = new Set(['casewrap', 'linen'])

let floor = (
  terms: Pick<Pricing, 'hardcover' | 'paperback' | 'softcover'>,
  product: string,
) => {
  let spec = catalogued(product)
  if (hardcovers.has(spec?.binding ?? '')) return terms.hardcover ?? 0
  if (spec?.binding === 'perfect' && book(spec.sku)?.ink === 'FC') {
    return terms.softcover ?? terms.paperback ?? 0
  }
  return terms.paperback ?? 0
}

/** The least book subtotal covering printing, card fees on the whole
 * payment, and the refund reserve. Shipping and sales tax pass through. */
export let minimum = (
  terms: Pricing,
  cost: number,
  shipping: number,
  taxRate = 0,
): number => {
  if (!terms.coverage) return 0
  let { rate, fixed, reserve } = terms.coverage
  // Allow for rounding the card fee and reserve to cents, and sales tax
  // to the next half cent on the card payment.
  let cents = Math.ceil(
    (cost + fixed + rate * (shipping + (taxRate ? 0.5 : 0)) + 1) /
      (1 - rate * (1 + taxRate) - reserve),
  )
  return terms.exact
    ? cents
    : terms.wholeDollars
    ? Math.ceil(cents / 100) * 100
    : ninetyNine(cents)
}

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
  if (terms.fixed) return least
  let margin = hardcovers.has(catalogued(product)?.binding ?? '')
    ? extra.margin
    : extra.paperbackMargin ?? extra.margin
  let short = unit + margin - least * (1 - 0.029)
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
  shipping = 0,
  taxRate = 0,
): number => {
  if (terms.fixed) {
    return (first ?? floor(terms, product)) +
      (quantity - 1) * floor(terms.extra ?? terms, product)
  }
  let least = minimum(terms, cost, shipping, taxRate)
  if (!terms.extra && first === undefined) {
    let sum = cost + terms.margin
    let rounded = terms.exact
      ? sum
      : terms.wholeDollars
      ? Math.floor(sum / 100) * 100
      : ninetyNine(sum)
    return Math.max(least, rounded, floor(terms, product) * quantity)
  }
  let one = unit(cost, fee, quantity)
  let subtotal = (first ??
    price(
      { ...terms, extra: undefined, coverage: undefined },
      one + fee,
      product,
      1,
    )) +
    (quantity - 1) * each(terms, one, product)
  return first === undefined ? Math.max(least, subtotal) : subtotal
}
