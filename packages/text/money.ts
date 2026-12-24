/** Counts and dollars as a person reads them. @module */

/** A count with its thousands grouped. A whole one never loads locale data. */
export let count = (n: number): string =>
  Number.isSafeInteger(n) && !Object.is(n, -0)
    ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : n.toLocaleString('en-US')

/** Dollars as a person reads them: cents, and two figures of a cent where a
 * month has spent less than one.
 *
 * ```ts
 * import { dollars } from '@yaks/text/money'
 * import { equal } from '@yaks/testing'
 * equal(dollars(-52.02), '−$52.02')
 * ```
 */
export let dollars = (n: number): string =>
  n < 0
    ? `−${dollars(-n)}`
    : n >= 0.01 || n == 0
    ? `$${n.toFixed(2)}`
    : `$${n.toFixed(1 - Math.floor(Math.log10(n))).replace(/0+$/, '')}`

/** Cents as dollars, saying the cents only when there are some.
 *
 * ```ts
 * import { amount } from '@yaks/text/money'
 * import { equal } from '@yaks/testing'
 * equal(amount(4000), '$40')
 * equal(amount(499), '$4.99')
 * equal(amount(4050), '$40.50')
 * equal(amount(120000), '$1,200')
 * ```
 */
export let amount = (cents: number): string =>
  `$${count(Math.floor(cents / 100))}${
    cents % 100 ? `.${String(cents % 100).padStart(2, '0')}` : ''
  }`

/** A formatted amount and the unit it is charged per. */
export let perUnit = (value: string, unit: string): string =>
  `${value} per ${unit}`

/** A price in words, as a buyer reads it.
 *
 * ```ts
 * import { priceTag } from '@yaks/text/money'
 * import { equal } from '@yaks/testing'
 * equal(priceTag({ cents: 4000, interval: null }), '$40 once')
 * equal(priceTag({ cents: 500, interval: 'month' }), '$5 per month')
 * equal(priceTag({ cents: 5000, interval: 'year' }), '$50 per year')
 * ```
 */
export let priceTag = (
  { cents, interval }: { cents: number; interval: string | null },
): string =>
  interval ? perUnit(amount(cents), interval) : `${amount(cents)} once`
