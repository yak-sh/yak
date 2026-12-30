// Subscription entitlement and billing terms. An event derives the full plan
// from the provider's subscription; stale and replayed events cannot revive it.
import type {
  Per,
  Plans,
  Standing,
  Subscription,
  Tags,
} from '@yaks/host/payments'
import type { Progress } from '@yaks/effects/progress'
import { sendable } from '@yaks/mail'
import type { Plan, Space } from '@yaks/platform/directory-types'
import {
  FILES,
  paid,
  planTier,
  STORES_MORE,
  type Tier,
} from '@yaks/platform/plans'
import { likely, OVERAGE, overages, owedOf } from './meter.ts'
import { freeUntil } from './trial.ts'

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
  /** the day a paying subscription next charges its card */
  charges?: string
  /** free months its invites earned: all of them, and how many of those moved
   * the charge still to come */
  earned?: { months: number; moved: number }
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

/** Whom a space is billed to, as the provider holds its payer. */
export type Payer = { email: string; name: string }

// ---- the plan, derived from one subscription -----------------------------

/** Where a subscription's status stands, as its provider reads it. */
export type Stands = (status: string) => Standing

/** Whether a subscription with this status still holds its plan: paid for,
 * or owing while a failed charge is retried. */
export let holds = (standing: Standing): boolean =>
  standing == 'paying' || standing == 'owing'

export let strength = (plan: Plan, stands: Stands): number =>
  ['ended', 'lapsed', 'awaiting', 'owing', 'paying'].indexOf(
    stands(plan.status),
  )

/** No plan yet: a space the provider has never billed. */
export let none: Plan = {
  tier: 'free',
  customer: '',
  subscription: '',
  status: '',
  from: null,
  until: null,
  ending: null,
  method: null,
  at: '',
}

// One subscription, as the whole plan row. `at` is the moment of the event
// this was derived from — the row's own marker for how new it is.
export let planOf = (sub: Subscription, at: string, stands: Stands): Plan => ({
  tier: holds(stands(sub.status)) ? sub.tier as Tier : 'free',
  ...sub.per ? { per: sub.per } : {},
  customer: sub.payer,
  subscription: sub.id,
  status: sub.status,
  from: sub.from,
  until: sub.until,
  ending: sub.ending,
  method: sub.method,
  at,
})

// An event that must not be applied. The two rules in the header, in order:
// a subscription already ended is never revived, and otherwise an event older
// than the one that wrote the row is dropped.
// A plan held with no subscription, given for a period (D-517), is the
// platform's word and not the provider's: while it gives a paid tier, only a
// subscription that holds a plan of its own replaces it.
export let stale = (
  now: Plan | null,
  next: Plan,
  stands: Stands,
  clock: number = Date.now(),
): boolean => {
  if (!now) return false
  if (!now.subscription && paid(planTier(now, clock))) return !paid(next.tier)
  if (now.subscription && now.subscription != next.subscription) {
    return strength(next, stands) <= strength(now, stands)
  }
  let ended = (plan: Plan) => stands(plan.status) == 'ended'
  if (
    now.subscription && now.subscription == next.subscription &&
    ended(now) && !ended(next)
  ) return true
  return !!now.at && next.at < now.at
}

// What actually moves, property by property. A duplicate delivery derives an
// identical row — the same event carries the same `at` — so this is empty and
// the write below never happens at all: idempotent because there is nothing to
// write, not because a second write happened to be harmless. Over any row of
// properties, because sell.ts derives a seller's row the same way and the rule
// is the rule rather than the plan's own.
// A flag a row never held reads false, and a list it never held reads empty,
// so a row written before either existed has not moved when the next one says
// false or nothing (sell.ts `bankDebit`, `due`). A list moves when an item
// does.
export let moved = <T extends Record<string, unknown>>(
  now: T | null,
  next: T,
): Record<string, unknown> => {
  let out: Record<string, unknown> = {}
  for (let [k, v] of Object.entries(next)) {
    if (!now || (v === false ? !!now[k] : !same(now[k], v))) out[k] = v
  }
  return out
}

let same = (was: unknown, is: unknown) =>
  Array.isArray(is)
    ? JSON.stringify(was ?? []) == JSON.stringify(is)
    : was === is

// Whether this row moves a space onto a paid plan it was not on: the funnel's
// plan bought (./funnel-step.ts). A duplicate or a stale event never gets this
// far, and a change between paid plans or a renewal is no purchase.
export let bought = (now: Plan | null | undefined, next: Plan): boolean =>
  !paid(now?.tier) && paid(next.tier)

// Whether something the provider holds is another deployment's: its tags name
// an apex, and not ours. Tags naming none may be ours (made before the apex
// was stamped, T-38060), and the webhook asks the directory.
export let elsewhere = (tags: Tags, here: string): boolean =>
  !!tags.apex && tags.apex != here

// Whether a subscription no space here holds is still ours to answer for.
// With live money it is: only this deployment holds the live key, so it is
// money we cannot place. In the sandbox it is only when it names our apex: one
// naming none is from before the stamp, and every probe kernel bought in this
// sandbox too, so a subscription none of our spaces holds is a probe's
// leftover.
export let lost = (
  sub: Pick<Subscription, 'tags'>,
  live: boolean,
  here: string,
): boolean => live || sub.tags.apex == here

// A space whose subscription is made and awaits its first payment, such as
// an invoice sent and not yet paid: a second subscription would bill it
// twice, so no door makes one while it waits.
export let awaiting = (lent: Plans, space: Space): boolean =>
  !!space.plan?.subscription && lent.standing(space.plan.status) == 'awaiting'

// ---- what is for sale -----------------------------------------------------

/** What a checkout form asks for: `plan=pro` and `per=year`, each
 * optional. A page kept from before the rename still buys the same plan. */
export let wanted = (form: FormData | null): Want => ({
  tier: ['pro', 'organization'].includes(String(form?.get('plan')))
    ? 'pro'
    : 'plus',
  per: form?.get('per') == 'year' ? 'year' : 'month',
})

/** The day the provider bills a space nothing through, while the platform
 * gives it the Plus plan free and it pays for nothing: a comped month
 * (`comped`, one for each person its owner invited who built an app), and
 * for the Plus plan, its trial's days left (D-476), so subscribing early
 * keeps them. The Pro plan is never a trial, so a trial adds nothing to it.
 * Null when neither is running. */
export let freeThrough = (
  space: Pick<Space, 'plan' | 'comped' | 'trial'>,
  tier: Tier = 'plus',
  now: number = Date.now(),
): string | null => {
  if (paid(planTier(space.plan, now))) return null
  let comped = space.comped && Date.parse(space.comped) > now
    ? space.comped
    : null
  let tried = tier == 'plus' ? freeUntil(space.trial, now) : null
  return [comped, tried].filter((d): d is string => !!d)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null
}

// How often a plan is sold here: by the month, by the year, both or neither.
let sold = (lent: Plans, tier: Want['tier']): Per[] =>
  (['month', 'year'] as const).filter((per) => lent.offers(tier, per))

export let alreadyPaid = (space: Space, free: string | null): boolean =>
  space.comp?.trial
    ? paid(planTier(space.plan))
    : paid(space.tier) && !free && !space.trialing

// The day a plan held with no subscription runs through, while it holds.
let heldThrough = (plan: Plan | null, now: number) =>
  plan && !plan.subscription && plan.until && paid(planTier(plan, now))
    ? { through: plan.until }
    : {}

/** A dated Plus plan can be extended at yearly checkout. A revocable comp
 * with no end has no time to add, and other plans stay on their own terms. */
export let heldPlus = (
  plan: Plan | null,
  now: number = Date.now(),
): string | null =>
  plan?.tier == 'plus' ? heldThrough(plan, now).through ?? null : null

/** A free month an invite gave a space: the day it ran the space's time
 * through, and the subscription whose charge it moved, if one paid. */
export type Reward = { until: string; subscription?: string | null }

let charging = (lent: Plans, { plan }: Space) =>
  plan?.subscription && plan.until && !plan.ending &&
    plan.method != 'invoice' && lent.standing(plan.status) == 'paying'
    ? { charges: plan.until }
    : {}

let earnedOf = (rewards: Reward[], plan: Plan | null, now: number) =>
  rewards.length
    ? {
      earned: {
        months: rewards.length,
        moved: rewards.filter((r) =>
          r.subscription && r.subscription == plan?.subscription &&
          Date.parse(r.until) > now
        ).length,
      },
    }
    : {}

export let planCard = (
  lent: Plans,
  space: Space,
  now: Date = new Date(),
  rewards: Reward[] = [],
): PlanCard => {
  let free = freeThrough(space, 'plus', now.getTime())
  let overs = OVERAGE.includes(space.tier ?? 'free') &&
      lent.metered(space.plan?.per ?? 'month') || !!space.overage
  return {
    tier: space.tier ?? 'free',
    ends: space.plan?.ending ?? '',
    ...heldThrough(space.plan, now.getTime()),
    known: !!space.plan?.customer,
    ...(free ? { free } : {}),
    ...charging(lent, space),
    ...earnedOf(rewards, space.plan, now.getTime()),
    ...(space.comp?.trial
      ? { trial: true, subscribed: alreadyPaid(space, free) }
      : {}),
    sold: { plus: sold(lent, 'plus'), pro: sold(lent, 'pro') },
    ...lent.offers(INVOICED.tier, INVOICED.per) ? { invoice: DUE } : {},
    ...awaiting(lent, space) ? { awaiting: true } : {},
    ...overs
      ? {
        overage: {
          cap: space.overage?.cap ?? 0,
          drawn: owedOf(space, now),
          likely: likely(space, now),
          billable: overages(space),
        },
      }
      : {},
    ...STORES_MORE.includes(space.tier ?? 'free')
      ? {
        files: {
          extra: space.extraFiles ?? 0,
          allowance: FILES[space.tier ?? 'free'],
        },
      }
      : {},
  }
}

/** Whom the provider bills for a space; null for a space it has never met,
 * or whose payer was deleted there. */
export let billedTo = async (
  lent: Plans,
  space: Space,
): Promise<Payer | null> => {
  let customer = space.plan?.customer
  if (!customer || !lent.on()) return null
  return await lent.billed(customer)
}

/** The plan an organization pays for by invoice: the Pro plan by the year,
 * since a body that pays by check approves a payment once, not monthly. */
export let INVOICED: Want = { tier: 'pro', per: 'year' }

/** Days an invoice gives its organization to pay: two meetings of a board
 * that meets monthly, the renewal's as much as the first's. The plan starts
 * when the first is paid; a renewal's plan holds while its invoice is not
 * yet due, and stops once it is past due. */
export let DUE: number = 60

/** Whom an invoice is made out to, as its owner typed it on the plan card. */
export type To = { email: string; name: string }

/** Why an address typed for an invoice is not one, or null where it is. */
export let badTo = (to: To): string | null =>
  sendable(to.email)
    ? to.name.length > 200
      ? 'An organization’s name is 200 characters at most'
      : null
    : 'The invoice needs an email address to go to'

/** Save the request in the directory before the provider is contacted. */
/** The most a cap may be, in dollars a month: a typo of a zero too many is
 * not a budget anybody meant. */
export let CAP: number = 10_000

/** Why a cap typed into the plan card is not one, or null where it is: whole
 * dollars, from none to {@link CAP}. */
export let badCap = (dollars: number): string | null =>
  Number.isInteger(dollars) && dollars >= 0 && dollars <= CAP
    ? null
    : `A cap is whole dollars, from $0 to $${CAP.toLocaleString('en-US')}`
