import type { Costs } from '@yaks/host/payments'

/** The most one gift may be, in cents: a typo past it is refused, not
 * charged. */
export let MOST = 10_000_00

/** Prefer bank debit for larger gifts. */
export let BANK_FIRST = 250_00

export type GiftRates = Pick<Costs, 'card' | 'bankDebit'>

/** Estimated processing savings in cents when replacing a domestic card
 * payment with a bank debit. Gifts have zero platform fees.
 *
 * ```ts
 * import { bankSavings } from '@yaks/selling/giving'
 * import { equal } from '@yaks/testing'
 * let rates = { card: { bps: 290, cents: 30 }, bankDebit: { bps: 80, cap: 500 } }
 * equal([24999, 25000, 100000].map(cents => bankSavings(cents, rates)), [0, 555, 2430])
 * ```
 */
export let bankSavings = (
  cents: number,
  { card, bankDebit }: GiftRates,
): number => {
  if (
    !bankDebit || !Number.isInteger(cents) || cents < BANK_FIRST || cents > MOST
  ) return 0
  let fee = Math.round(cents * card.bps / 10000) + card.cents
  let bank = Math.min(Math.round(cents * bankDebit.bps / 10000), bankDebit.cap)
  return Math.max(0, fee - bank)
}
