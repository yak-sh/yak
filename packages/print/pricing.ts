// What a book sells for, from what Lulu charges to print it.
import { products } from './layout.ts'

/** The seller's terms, in cents: `margin` is added to every order's print
 * cost, and a hardcover never sells for less than `hardcover` a copy. The
 * sum is rounded up to .99 unless it is `exact`. */
export type Pricing = { margin: number; hardcover?: number; exact?: boolean }

/** The least price ending in .99 that is at least `cents`. */
let ninetyNine = (cents: number) => Math.ceil((cents - 99) / 100) * 100 + 99

/** An order's price before shipping and tax: Lulu's print cost plus the
 * margin, rounded up to the next .99 unless exact, and never under a
 * hardcover's least price for each copy. */
export let price = (
  terms: Pricing,
  cost: number,
  product: string,
  quantity: number,
): number => {
  let least = products[product]?.binding === 'casewrap'
    ? (terms.hardcover ?? 0) * quantity
    : 0
  let sum = cost + terms.margin
  return Math.max(terms.exact ? sum : ninetyNine(sum), least)
}
