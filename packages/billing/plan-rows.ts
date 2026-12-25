/**
 * What a space's Billing page (./plan-view.ts) is drawn from, as the tab's
 * page graph holds it, and what it writes there:
 *
 * - `planCard{space, tier, …}` and `billedTo{space, email, name}`: the
 *   space's plan, and whom the payment provider bills. No store holds them:
 *   the page graph's door answers each line as a server read of the space and
 *   its provider, and reads it again as the space's directory row moves.
 * - `allowances{space, limits, budget, read}`: the space's month against its
 *   allowances, which the directory answers from the space's row as a read of
 *   the person, live.
 * - `overageCap{space, cap}`, `filesExtra{space, gb}`,
 *   `invoiceAsk{space, email, name}` and `leave{space, door, tier, per}`: acts
 *   the door does as the space's owner. `leave` is answered with the
 *   provider's page to go to, as `leave{url}` (@yaks/connections/leave).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { VocabDoc } from '@yaks/vocab'
import type { Door } from '@yaks/connections/leave'
import type { Payer, PlanCard } from './billing.ts'
import type { Budget } from './meter.ts'
import type { Ceiling, Gauge } from './standing.ts'
import planJson from './vocab/plan.vocab.json' with { type: 'json' }

/** The space's month: each allowance it answers to and how much of it is
 * used, its model budget, and when the hourly sweep last read them. */
export type Allowances = {
  limits: Partial<Record<Ceiling, Gauge>>
  /** `spent` is measured; holds draw on the limit beside it, and estimates
   * draw nothing */
  budget: Budget & { held: number; estimated: number }
  read: string | null
}

/** What the Billing page draws from each line. */
export type PlanPart = 'planCard' | 'billedTo' | 'allowances'

export let PLAN_PARTS: PlanPart[] = ['planCard', 'billedTo', 'allowances']

let lineOf = (part: PlanPart, space: string) => `.${part}.space=${space}`

/** The space's plan card. */
export let planLine = (space: string): string => lineOf('planCard', space)

/** Whom the space is billed to, or the reason it could not be read. */
export let billedLine = (space: string): string => lineOf('billedTo', space)

/** The space's month against its allowances. */
export let allowancesLine = (space: string): string =>
  lineOf('allowances', space)

export let planWords: VocabDoc = planJson as VocabDoc

let row = (part: PlanPart, space: string, value: object): Bundle => ({
  entity: { eid: derivedEid(`${part}|${space}`) },
  [part]: { ...value, space },
})

/** A failed read stays on its own line until a successful refresh. */
export let missingRow = (
  part: 'allowances' | 'billedTo',
  space: string,
  missing: string,
): Bundle => row(part, space, { missing })

/** What each read that failed says. */
export let missingParts = (rows: Bundle[]): string[] =>
  PLAN_PARTS.flatMap((part) => {
    let missing = (rows.find((r) => r[part])?.[part] as { missing?: string })
      ?.missing
    return missing ? [missing] : []
  })

/** The space's plan card, as a row. */
export let planRow = (space: string, plan: PlanCard): Bundle =>
  row('planCard', space, plan)

/** Whom the space is billed to, as rows: none for nobody. */
export let billedRows = (space: string, payer: Payer | null): Bundle[] =>
  payer ? [row('billedTo', space, payer)] : []

/** The space's month, as a row. */
export let allowancesRow = (space: string, month: Allowances): Bundle =>
  row('allowances', space, month)

let of = <T>(rows: Bundle[], part: PlanPart): T | undefined => {
  let found = rows.find((r) => r[part])?.[part] as
    | (T & { space: string })
    | undefined
  if (!found || 'missing' in found) return undefined
  let { space: _, ...rest } = found
  return rest as T
}

/** The plan card `rows` hold, if any. */
export let planOf = (rows: Bundle[]): PlanCard | undefined =>
  of<PlanCard>(rows, 'planCard')

/** Whom `rows` say the space is billed to, if anybody. */
export let payerOf = (rows: Bundle[]): Payer | undefined =>
  of<Payer>(rows, 'billedTo')

/** The month `rows` hold, if any. */
export let allowancesOf = (rows: Bundle[]): Allowances | undefined =>
  of<Allowances>(rows, 'allowances')

/** One act on a space's plan, as a write of it is. */
export type PlanAct = Bundle & {
  overageCap?: { space: string; cap: number }
  filesExtra?: { space: string; gb: number }
  invoiceAsk?: { space: string; email: string; name: string }
  leave?: { space: string; door: Door; tier?: string; per?: string }
}

export let PLAN_ACTS: string[] = [
  'overageCap',
  'filesExtra',
  'invoiceAsk',
  'leave',
]
