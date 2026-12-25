// A space's row as the directory reads it, made into the space its plan and
// meter are asked about (`Metered`): the effective tier, a trial of the Plus
// plan, and the month's meter with every property filled.
import type {
  Compute,
  Meter,
  Metered,
  MeteredLimits,
  Trial,
} from './directory-types.ts'
import { paid, planTier, type Tier, tierOf } from './plans.ts'
import { freeUntil } from './trial-state.ts'

export type MeteredRow = {
  space?: { slug: string; store?: string | null }
  plan?: {
    tier?: Tier | null
    customer?: string | null
    per?: 'month' | 'year' | null
    subscription?: string | null
    status?: string | null
    from?: string | null
    until?: string | null
    ending?: string | null
    method?: 'card' | 'invoice' | null
    at?: string | null
  }
  comped?: { until: string }
  plan_trial?: Partial<Trial>
  comp?: {
    tier: 'plus' | 'pro'
    reason: string
    by: string | { eid: string }
  }
  overage?: {
    cap?: number | null
    spent?: number | null
    billed?: number | null
  }
  budget?: { dollars?: number | null; newcomer?: boolean | null }
  starter?: { dollars?: number | null }
  visitor_share?: { percent?: number | null; calls?: number | null }
  files_extra?: { gb?: number | null }
  compute_allowance?: Compute
  limits_told?: MeteredLimits
  meter?: Partial<Meter>
}

// The meter as a whole number, however little of the row is written: a property
// nobody has filled reads zero, so nothing downstream tests for null twice.
export let meterOf = (r: MeteredRow): Meter | null =>
  r.meter
    ? {
      month: r.meter.month ?? '',
      requests: r.meter.requests ?? 0,
      ws_messages: r.meter.ws_messages ?? 0,
      ws_hibernated: r.meter.ws_hibernated ?? 0,
      rows_read: r.meter.rows_read ?? 0,
      rows_written: r.meter.rows_written ?? 0,
      bytes: r.meter.bytes ?? 0,
      ...r.meter.visits == null ? {} : { visits: r.meter.visits },
      files: r.meter.files ?? 0,
      emails: r.meter.emails ?? 0,
      models: r.meter.models ?? 0,
      realtime: r.meter.realtime ?? 0,
      texts: r.meter.texts ?? 0,
      stored: r.meter.stored ?? 0,
      ...r.meter.stored_at ? { stored_at: r.meter.stored_at } : {},
      seconds: r.meter.seconds ?? 0,
      drawn: r.meter.drawn ?? 0,
      visitors: r.meter.visitors ?? 0,
      refunded: r.meter.refunded ?? 0,
      overage: r.meter.overage ?? 0,
      at: r.meter.at ?? '',
    }
    : null

/** A trial as its row holds it, or none for a row without one whole. */
export let trialRow = (r: Pick<MeteredRow, 'plan_trial'>): Trial | null =>
  r.plan_trial?.at && r.plan_trial.through ? r.plan_trial as Trial : null

/** A space's row as its meter reads it. A trial gives the Plus plan as
 * a comped month does, and while nothing else gives it, the space is
 * `trialing`. */
export let meteredOf = (r: MeteredRow, now: number = Date.now()): Metered => {
  let space = r.space!
  let tier = planTier(r.plan, now)
  let trial = trialRow(r)
  let comped = r.comped?.until ?? null
  let without = tierOf(space, tier, comped, now, r.comp)
  let until = freeUntil(trial, now)
  let given = until && (!comped || Date.parse(until) > Date.parse(comped))
    ? until
    : comped
  return {
    ...metered(r),
    slug: space.slug,
    ...(space.store ? { store: space.store } : {}),
    tier: tierOf(space, tier, given, now, r.comp),
    trial,
    trialing: !paid(without) && !!until,
  }
}

/** Whether a plan's subscription can be billed for use past the plan now:
 * there is one, and the provider last said it is paid up (`active`, or
 * `trialing` while given time free), never `past_due` or worse.
 *
 * ```ts
 * import { billable } from '@yaks/platform/space-row'
 * import { equal } from '@yaks/testing'
 *
 * equal(billable({ subscription: 'sub_1', status: 'active' }), true)
 * equal(billable({ subscription: 'sub_1', status: 'past_due' }), false)
 * equal(billable({ status: 'active' }), false)
 * ```
 */
export let billable = (plan: MeteredRow['plan']): boolean =>
  !!plan?.subscription &&
  (plan.status == 'active' || plan.status == 'trialing')

let metered = (r: MeteredRow) => ({
  overage: r.overage
    ? {
      cap: r.overage.cap ?? 0,
      spent: r.overage.spent ?? 0,
      billed: r.overage.billed ?? 0,
    }
    : null,
  billable: billable(r.plan),
  budget: r.budget?.dollars ?? null,
  newcomer: !!r.budget?.newcomer,
  starter: r.starter?.dollars ?? null,
  visitors: r.visitor_share?.percent ?? null,
  visitorCalls: r.visitor_share?.calls ?? null,
  extraFiles: r.files_extra?.gb ?? null,
  compute: r.compute_allowance ?? null,
  limitsTold: r.limits_told ?? null,
  meter: meterOf(r),
})
