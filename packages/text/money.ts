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
