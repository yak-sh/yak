/**
 * What a space's Selling page (./payment-view.ts) is drawn from beside its
 * plan card (@yaks/billing/plan-rows), as the tab's page graph holds it, and
 * what it writes there:
 *
 * - `selling{space, state, …}`: where the space stands with selling. No store
 *   holds it: the page graph's door answers its line as a server read of the
 *   space and its provider, and reads it again as the space's directory row
 *   moves.
 * - `sellStop{space}` and `donationLoan{space, borrower, withdraw}`: acts the
 *   door does as the space's owner.
 *
 * `paymentPart` and `paymentWrite` read any line or act of a space's
 * payments, its plan's among them, for the door that answers them all.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Costs } from '@yaks/host/payments'
import type { VocabDoc } from '@yaks/vocab'
import {
  PLAN_ACTS,
  PLAN_PARTS,
  type PlanAct,
  type PlanPart,
} from '@yaks/billing/plan-rows'
import type { Donations } from './donation-loans.ts'
import paymentJson from './vocab/payment.vocab.json' with { type: 'json' }

/** Where a space stands with selling, where the provider takes sellers: its
 * account's state, whether it sells as the house, whether its owner may
 * connect an account they already have, what the provider is waiting for,
 * and what selling costs. */
export type Selling = {
  state: 'none' | 'setup' | 'ready'
  house: boolean
  linkable: boolean
  /** what the provider is waiting for before the account takes payments,
   * in plain words, while it is being set up */
  due?: string[]
  provider: string
  costs?: Costs
  /** what the platform takes from each sale, in basis points */
  fee?: number
  missing?: string
  donations?: Donations
}

/** What a page of a space's payments draws from each line. */
export type Part = PlanPart | 'selling'

let PARTS: Part[] = [...PLAN_PARTS, 'selling']

/** Where the space stands with selling; none where the provider takes no
 * sellers. */
export let sellingLine = (space: string): string => `.selling.space=${space}`

/** The part and the space a payment line asks about, or undefined for
 * another line. */
export let paymentPart = (
  line: string,
): { part: Part; space: string } | undefined => {
  let m = /^\.(\w+)\.space=(.+)$/.exec(line)
  let part = m?.[1] as Part | undefined
  return part && PARTS.includes(part) ? { part, space: m![2] } : undefined
}

/** Whether the directory answers `line` as a read of the person: every
 * payment line, the allowances as the page's rows and the rest as what the
 * door reads them again on. */
export let paymentLine = (line: string): boolean => !!paymentPart(line)

export let paymentWords: VocabDoc = paymentJson as VocabDoc

/** Where the space stands with selling, as a row. */
export let sellingRow = (space: string, selling: Selling): Bundle => ({
  entity: { eid: derivedEid(`selling|${space}`) },
  selling: { ...selling, space },
})

/** Where selling stands in `rows`, if they say. */
export let sellingOf = (rows: Bundle[]): Selling | undefined => {
  let found = rows.find((r) => r.selling)?.selling as
    | (Selling & { space: string })
    | undefined
  if (!found) return undefined
  let { space: _, ...rest } = found
  return rest
}

/** One act on a space's payments, as a write of it is. */
export type PaymentAct = PlanAct & {
  sellStop?: { space: string }
  donationLoan?: {
    space: string
    borrower: string
    withdraw: boolean
    designation?: string
  }
}

let ACTS = [...PLAN_ACTS, 'sellStop', 'donationLoan']

/** The space a write of `bundles` acts on and the act, when it is one act on
 * a space's payments, else undefined. */
export let paymentWrite = (
  bundles: Bundle[],
): { space: string; act: PaymentAct } | undefined => {
  let [b, ...rest] = bundles
  let name = b && ACTS.find((a) => a in b)
  let space = name && (b[name] as { space?: string }).space
  return !rest.length && space ? { space, act: b as PaymentAct } : undefined
}
