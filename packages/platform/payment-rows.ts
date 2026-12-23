/**
 * What a space's Selling and Billing pages (./payment-view.ts) are drawn
 * from, as the tab's page graph holds it (D-475 step 5), and what they write
 * there:
 *
 * - `planCard{space, tier, …}`, `selling{space, state, …}` and
 *   `billedTo{space, email, name}`: the space's plan, where it stands with
 *   selling, and whom the payment provider bills. No store holds them: the
 *   page graph's door answers each line as a server read of the space and
 *   its provider, and reads it again as the space's directory row moves
 *   (yaks.app's payment-reads.ts).
 * - `allowances{space, limits, budget, read}`: the space's month against its
 *   allowances, which the directory answers from the space's row as a read of
 *   the person, live (./person-lines.ts).
 * - `overageCap{space, cap}`, `filesExtra{space, gb}`,
 *   `invoiceAsk{space, email, name}`,
 *   `sellStop{space}` and `leave{space, door, tier, per}`: acts the door
 *   does as the space's owner. `leave` is answered with the provider's page
 *   to go to, as `leave{url}`.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import type { Progress } from '@yaks/effects/progress'
import type { Client } from '@yaks/client'
import { derivedEid } from '@yaks/graph/identity'
import { mint } from '@yaks/graph'
import type { Costs, Per } from '@yaks/host/payments'
import type { VocabDoc } from '@yaks/vocab'
import type { Budget } from './meter.ts'
import type { Tier } from './plans.ts'
import type { Ceiling, Gauge } from './standing.ts'
import type { Donations } from './donation-loans.ts'
import paymentJson from './vocab/payment.vocab.json' with { type: 'json' }

/** A plan a person can buy, and how often it is paid for. */
export type Want = { tier: 'plus' | 'pro'; per: Per }

/** What the plan card shows: the space's tier, the day it lapses if it is
 * leaving, whether the provider has ever known it (which is what makes
 * Manage billing worth offering), how each paid plan is sold here, and the
 * provider's name. */
export type PlanCard = {
  tier: Tier
  ends: string
  /** the day a plan given for a period, with no subscription, runs through */
  through?: string
  known: boolean
  /** the day the Plus plan given free runs through, while it does */
  free?: string
  /** a trial grant, possibly alongside a subscription to a lower tier */
  trial?: boolean
  subscribed?: boolean
  sold: Record<Want['tier'], Per[]>
  /** the days an invoice gives to pay, where the yearly plan may be paid by
   * invoice */
  invoice?: number
  /** whether its subscription is made and waits on its first payment */
  awaiting?: boolean
  /** The saved request until its provider confirms the subscription. */
  invoicing?: Progress
  /** its use past the plan, where its plan spends past its budget or it
   * has a cap: the hard monthly cap its owner set, what this month's use
   * past the budget is billed so far, what it will likely come to, and whether its
   * subscription can be billed for it now */
  overage?: { cap: number; drawn: number; likely: number; billable: boolean }
  /** where its plan holds photos and files past its allowance: the GB more
   * its owner chose, and the plan's allowance in bytes */
  files?: { extra: number; allowance: number }
  /** the payment provider that bills it, as the card names it */
  provider?: string
}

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

/** Whom a space is billed to, as the provider holds its payer. */
export type Payer = { email: string; name: string }

/** The space's month: each allowance it answers to and how much of it is
 * used, its model budget, and when the hourly sweep last read them. */
export type Allowances = {
  limits: Partial<Record<Ceiling, Gauge>>
  /** `spent` is measured; holds draw on the limit beside it, and estimates
   * draw nothing */
  budget: Budget & { held: number; estimated: number }
  read: string | null
}

/** A button that leaves for the provider's page: a plan bought, its billing
 * managed, or a seller's account opened or connected. */
export type Door = 'checkout' | 'portal' | 'start' | 'link'

/** What a page of a space's payments draws from each line. */
export type Part = 'planCard' | 'selling' | 'billedTo' | 'allowances'

let PARTS: Part[] = ['planCard', 'selling', 'billedTo', 'allowances']

let lineOf = (part: Part, space: string) => `.${part}.space=${space}`

/** The space's plan card. */
export let planLine = (space: string): string => lineOf('planCard', space)

/** Where the space stands with selling; none where the provider takes no
 * sellers. */
export let sellingLine = (space: string): string => lineOf('selling', space)

/** Whom the space is billed to, or the reason it could not be read. */
export let billedLine = (space: string): string => lineOf('billedTo', space)

/** The space's month against its allowances. */
export let allowancesLine = (space: string): string =>
  lineOf('allowances', space)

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

let row = (part: Part, space: string, value: object): Bundle => ({
  entity: { eid: derivedEid(`${part}|${space}`) },
  [part]: { ...value, space },
})

/** A failed read stays on its own line until a successful refresh. */
export let missingRow = (
  part: 'allowances' | 'billedTo',
  space: string,
  missing: string,
): Bundle => row(part, space, { missing })

export let missingParts = (rows: Bundle[]): string[] =>
  PARTS.flatMap((part) => {
    let missing = (rows.find((r) => r[part])?.[part] as { missing?: string })
      ?.missing
    return missing ? [missing] : []
  })

/** The space's plan card, as a row. */
export let planRow = (space: string, plan: PlanCard): Bundle =>
  row('planCard', space, plan)

/** Where the space stands with selling, as a row. */
export let sellingRow = (space: string, selling: Selling): Bundle =>
  row('selling', space, selling)

/** Whom the space is billed to, as rows: none for nobody. */
export let billedRows = (space: string, payer: Payer | null): Bundle[] =>
  payer ? [row('billedTo', space, payer)] : []

/** The space's month, as a row. */
export let allowancesRow = (space: string, month: Allowances): Bundle =>
  row('allowances', space, month)

let of = <T>(rows: Bundle[], part: Part): T | undefined => {
  let found = rows.find((r) => r[part])?.[part] as
    | (T & { space: string })
    | undefined
  if (!found || part != 'selling' && 'missing' in found) return undefined
  let { space: _, ...rest } = found
  return rest as T
}

/** The plan card `rows` hold, if any. */
export let planOf = (rows: Bundle[]): PlanCard | undefined =>
  of<PlanCard>(rows, 'planCard')

/** Where selling stands in `rows`, if they say. */
export let sellingOf = (rows: Bundle[]): Selling | undefined =>
  of<Selling>(rows, 'selling')

/** Whom `rows` say the space is billed to, if anybody. */
export let payerOf = (rows: Bundle[]): Payer | undefined =>
  of<Payer>(rows, 'billedTo')

/** The month `rows` hold, if any. */
export let allowancesOf = (rows: Bundle[]): Allowances | undefined =>
  of<Allowances>(rows, 'allowances')

/** One act on a space's payments, as a write of it is. */
export type PaymentAct = Bundle & {
  overageCap?: { space: string; cap: number }
  filesExtra?: { space: string; gb: number }
  invoiceAsk?: { space: string; email: string; name: string }
  sellStop?: { space: string }
  donationLoan?: {
    space: string
    borrower: string
    withdraw: boolean
    designation?: string
  }
  leave?: { space: string; door: Door; tier?: string; per?: string }
}

let ACTS = [
  'overageCap',
  'filesExtra',
  'invoiceAsk',
  'sellStop',
  'donationLoan',
  'leave',
]

/** Where the provider's page a button leaves for is, as `space`'s owner
 * writes its `leave` through `graph`: the button says its `door`, and the
 * plan it buys in `plan` and `per`. Undefined where nothing said. */
export let leaveTo = async (
  graph: Pick<Client, 'mutate'>,
  space: string,
  button: HTMLElement,
): Promise<string | undefined> => {
  let { door, plan, per } = button.dataset
  let [answer] = await graph.mutate([{
    entity: { eid: mint() },
    leave: { space, door: door as Door, ...plan ? { tier: plan, per } : {} },
  }], { optimistic: false })
  return (answer?.leave as { url?: string } | undefined)?.url
}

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
