// What a book sells for, from what Lulu charges to print it.
import { products } from './layout.ts'

/** The seller's terms, in cents: `margin` is added to every order's print
 * cost. Hardcover and paperback floors are per copy. The sum is rounded
 * up to .99 by default, truncated to dollars with `wholeDollars`, or kept
 * to the cent with `exact`. */
export type Pricing = {
  margin: number
  hardcover?: number
  paperback?: number
  wholeDollars?: boolean
  exact?: boolean
}

/** The least price ending in .99 that is at least `cents`. */
let ninetyNine = (cents: number) => Math.ceil((cents - 99) / 100) * 100 + 99

/** An order's price before shipping and tax, with the seller's rounding
 * and floor applied to Lulu's print cost plus the margin. */
export let price = (
  terms: Pricing,
  cost: number,
  product: string,
  quantity: number,
): number => {
  let floor = products[product]?.binding === 'casewrap'
    ? terms.hardcover
    : product === 'text'
    ? terms.paperback
    : undefined
  let sum = cost + terms.margin
  let rounded = terms.exact
    ? sum
    : terms.wholeDollars
    ? Math.floor(sum / 100) * 100
    : ninetyNine(sum)
  return Math.max(rounded, (floor ?? 0) * quantity)
}
