/**
 * A space's plan as its Billing page draws it (./plan-rows.ts): its plan
 * card, whom it is billed to and its month against its allowances, read of
 * the space's directory row and its payment provider; and what the page
 * writes, done as the space's owner: the cap on its use past the plan, its
 * extra file storage, an invoice asked for, and a button that leaves for the
 * provider's checkout or billing portal.
 *
 * @module
 */
import { part as readPart, type Progress } from '@yaks/effects/progress'
import type { Bundle } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import type { Payments } from '@yaks/host/payments'
import { sentence } from '@yaks/dashboard/page-parts'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { walkTo } from '@yaks/platform/platform-helpers'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import type { Billing } from './billing-host.ts'
import { billedTo, planCard, type Reward } from './billing.ts'
import { split } from './budget.ts'
import { budget, monthOf, spent } from './meter.ts'
import {
  checkout,
  invoice,
  portal,
  setCap,
  setFilesExtra,
} from './plan-billing.ts'
import { invoicing } from './plan-invoice.ts'
import {
  allowancesRow,
  billedRows,
  missingRow,
  type PlanAct,
  planRow,
} from './plan-rows.ts'
import { gauges } from './standing.ts'

/** A space, with where its asked-for invoice stands and the free months its
 * invites earned, when those were read. */
export type PlanSpace = Space & {
  invoicing?: Progress | null
  rewards?: Reward[]
}

/** What a host lends the page's reads and writes. */
export type PlanHost = {
  payments: () => Promise<Pick<Payments, 'name' | 'plans'>>
  billing: () => Billing
}

/** The space `eid` as `person`, its owner, holds it; none for anybody else,
 * or a space in the trash. */
export let ownedSpace = async (
  dir: Pick<Directory, 'seated'>,
  person: string,
  eid: string,
): Promise<Space | undefined> =>
  (await dir.seated(person)).find((s) =>
    s.space.eid == eid && !s.space.trashed && s.role == 'owner'
  )?.space

let report =
  (space: Pick<Space, 'slug'>, request: string) => (error: unknown) =>
    caught(error, { request, space: space.slug })

/** Where the invoice `space` asked for stands; a read that fails says so. */
export let invoiceProgress = async (
  dir: Pick<Directory, 'read'>,
  space: Pick<Space, 'slug'> & Partial<Pick<Space, 'eid'>>,
): Promise<Progress | null> => {
  let read = await readPart(
    () => invoicing(dir, space.eid ?? space),
    report(space, 'read invoice request'),
  )
  return read.ok ? read.value : {
    state: 'failed',
    message:
      'We couldn’t check for a pending invoice. Reload Billing before making another purchase.',
  }
}

/** The free months invites earned `space`; none where they can't be read,
 * since the rest of its Billing page stands without them. */
export let rewardsOf = async (
  dir: Pick<Directory, 'read'>,
  space: Pick<Space, 'slug'> & Partial<Pick<Space, 'eid'>>,
): Promise<Reward[]> => {
  let at = space.eid ? line`=${space.eid}` : line`.space.slug=${space.slug}`
  let read = await readPart(
    () => dir.read(line`.rewarded.space${sub(at)}&.fields=rewarded`),
    report(space, 'read earned months'),
  )
  return read.ok ? read.value.map((r) => r.rewarded as Reward) : []
}

/** The rows of `space` its plan card or its payer's line holds. */
export let planRead = async (
  host: Pick<PlanHost, 'payments'>,
  dir: Directory,
  space: PlanSpace,
  part: 'planCard' | 'billedTo',
): Promise<Bundle[]> => {
  let pay = await host.payments()
  if (part == 'planCard') {
    let [pending, rewards] = await Promise.all([
      space.invoicing === undefined
        ? invoiceProgress(dir, space)
        : space.invoicing,
      space.rewards ?? rewardsOf(dir, space),
    ])
    return [planRow(space.eid, {
      ...pending ? { invoicing: pending } : {},
      ...planCard(pay.plans, space, new Date(), rewards),
      provider: pay.name,
    })]
  }
  let payer = await readPart(
    () => billedTo(pay.plans, space),
    report(space, 'read billing customer'),
  )
  return payer.ok ? billedRows(space.eid, payer.value) : [
    missingRow(
      'billedTo',
      space.eid,
      `We couldn’t read your billing contact from ${pay.name}. Manage billing shows your receipts.`,
    ),
  ]
}

/** The month of `space` against its allowances, as rows; `apps` counts the
 * apps its owner sees. */
export let allowancesRead = async (
  dir: Pick<Directory, 'withBudget' | 'unmeasured'>,
  space: Space,
  apps: () => Promise<number>,
): Promise<Bundle[]> => {
  let month = await readPart(
    async () => {
      let count = await apps()
      let now = new Date()
      let [paying, unsure] = await Promise.all([
        dir.withBudget(space),
        dir.unmeasured(walkTo(space.slug, space.eid), monthOf(now)),
      ])
      let draw = budget(paying, now)
      return allowancesRow(space.eid, {
        limits: gauges(space, count),
        budget: {
          ...split(draw.spent, unsure.get(space.eid)),
          limit: draw.limit,
        },
        read: spent(space).at || null,
      })
    },
    report(space, 'read billing usage'),
  )
  return [
    month.ok ? month.value : missingRow(
      'allowances',
      space.eid,
      'We couldn’t load this month’s usage. Reload Billing to check your allowances.',
    ),
  ]
}

// What a refusal the billing doors answered says.
let refusing = (no: string | null) => {
  if (no) throw new CallError('arguments', sentence(no))
}

// Where a billing door's answer sends the person: its `url`, or its refusal.
let followed = async (answer: Response) => {
  let out = await answer.json() as {
    url?: string
    error?: { message: string }
  }
  if (!out.url) refusing(out.error?.message ?? 'That did not go through')
  return out.url!
}

/** Do `act` on the plan of `space` as its owner, signed in with `req`'s
 * session, and answer the rows it moved; undefined for an act that is not
 * the plan's. */
export let planApply = async (
  act: PlanAct,
  host: PlanHost,
  req: Request,
  dir: Directory,
  space: Space,
): Promise<Bundle[] | undefined> => {
  if (act.overageCap) {
    let { cap } = act.overageCap
    refusing(await setCap(host.billing(), req, space, cap))
    let overage = { spent: 0, billed: 0, ...space.overage, cap }
    return [
      act,
      ...await planRead(host, dir, { ...space, overage }, 'planCard'),
    ]
  }
  if (act.filesExtra) {
    let { gb } = act.filesExtra
    refusing(await setFilesExtra(host.billing(), req, space, gb))
    return [
      act,
      ...await planRead(host, dir, { ...space, extraFiles: gb }, 'planCard'),
    ]
  }
  if (act.invoiceAsk) {
    let { email, name } = act.invoiceAsk
    refusing(await invoice(host.billing(), req, space, { email, name }))
    return [act]
  }
  let { door, tier, per } = act.leave ?? {}
  if (door != 'checkout' && door != 'portal') return undefined
  let url = await followed(
    door == 'portal'
      ? await portal(host.billing(), req, space)
      : await checkout(host.billing(), req, space, {
        tier: tier == 'pro' ? 'pro' : 'plus',
        per: per == 'year' ? 'year' : 'month',
      }),
  )
  return [{ ...act, leave: { ...act.leave, url } }]
}
