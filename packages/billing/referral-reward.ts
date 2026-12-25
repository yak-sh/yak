// The month an invite gives (D-136811 'Invites', T-138778). Each person who
// signs up through someone's invite, or by their invitation to a space
// (referral.ts `credit`), and builds their first app gives the person who
// invited them one more free month of the Plus plan, on the space that is
// theirs (directory.ts `own`), months stacking. Jeff: "free month of paid *per* invitee that signs up and builds
// an app".
//
// The month goes through the billing the space already has. A space the
// payment provider bills, on a subscription paid as it should be, has its
// next charge moved a month later (payments.ts, `postpone`), so the webhook
// writes its plan as it writes every change (plan-billing.ts). Any other space is
// given the Plus plan free through a day (`comped{until}`), which
// @yaks/platform/plans `tierOf` reads as the Plus plan and checkout carries
// into a subscription as its trial. A subscription is made only through the
// provider's checkout, so a free space cannot be handed one of its own.
//
// Inviting yourself is against the terms, and is watched (the admin's
// Invites page), never refused here.
import type { Plans } from '@yaks/host/payments'
import type { Bundle } from '@yaks/graph'
import type { RecordedReferral as Referral } from '@yaks/platform/directory-types'
import type { Space } from '@yaks/platform/directory-types'
import { paid } from '@yaks/platform/plans'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'

/// monthOn('2026-11-05T15:00:00.000Z') -> '2026-12-05T15:00:00.000Z'
/// monthOn('2026-01-31T10:00:00.000Z') -> '2026-02-28T10:00:00.000Z'
/// monthOn('2026-12-31T10:00:00.000Z') -> '2027-01-31T10:00:00.000Z'
/** A calendar month after `from`, on its last day where the month is short,
 * as a subscription counts a month. */
export let monthOn = (from: string): string => {
  let at = new Date(from)
  let day = at.getUTCDate()
  at.setUTCDate(1)
  at.setUTCMonth(at.getUTCMonth() + 1)
  let last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0))
  at.setUTCDate(Math.min(day, last.getUTCDate()))
  return at.toISOString()
}

/// later('2026-11-05T00:00:00.000Z', '2026-12-01T00:00:00.000Z') -> '2026-12-01T00:00:00.000Z'
/// later('2026-11-05T00:00:00.000Z', null) -> '2026-11-05T00:00:00.000Z'
/** The later of two moments. */
export let later = (a: string, b?: string | null): string =>
  b && Date.parse(b) > Date.parse(a) ? new Date(b).toISOString() : a

/** The subscription a month moves, where the provider bills the space on
 * one paid as it should be. One owing is given the month as a comp, like a
 * free space, so the month holds whatever becomes of the card. */
export let billed = (lent: Plans, space: Pick<Space, 'plan'>): string | null =>
  space.plan?.subscription && paid(space.plan.tier) &&
    lent.standing(space.plan.status) == 'paying'
    ? space.plan.subscription
    : null

type RewardSpace = Pick<Space, 'eid' | 'plan' | 'comped' | 'trashed'>

type Rewarding = {
  at(eid: string): Promise<RewardSpace | null>
  owned(person: string): Promise<RewardSpace | null>
  owners(space: Pick<Space, 'eid'>): Promise<string[]>
  appAt(app: string): Promise<{ space: Pick<Space, 'eid'> } | null>
  referral(invitee: string): Promise<Referral | null>
  stamp(mutation: { entities: Bundle[] }): Promise<unknown>
}

/**
 * The month one referral gives, given once: the mark on the referral and,
 * for a space the provider does not bill, its free time, in one write. A
 * month on a subscription is marked before the provider hears of it, so a run
 * that stopped between the two moves the charge when it runs again, and
 * moves it once.
 */
let grant = async (
  dir: Pick<Rewarding, 'at' | 'owned' | 'stamp'>,
  lent: Plans,
  referral: Referral,
  now: string = new Date().toISOString(),
): Promise<void> => {
  let given = referral.rewarded
  if (given) {
    if (given.subscription) {
      await lent.postpone(given.subscription, given.until)
    }
    return
  }
  let space = referral.badge
    ? await dir.at(referral.badge.space)
    : referral.inviter && await dir.owned(referral.inviter)
  if (!space || space.trashed) return
  let subscription = billed(lent, space)
  let until = monthOn(
    later(now, subscription ? await lent.charges(subscription) : space.comped),
  )
  let rewarded = {
    at: now,
    space: space.eid,
    until,
    ...(subscription ? { subscription } : {}),
  }
  await dir.stamp({
    entities: [
      {
        entity: { eid: referral.eid },
        rewarded,
        $was: { rewarded: { at: null } },
      },
      ...subscription ? [] : [{
        entity: { eid: space.eid },
        comped: { until },
        $was: { comped: { until: space.comped ? token(space.comped) : null } },
      }],
    ],
  })
  if (subscription) await lent.postpone(subscription, until)
}

export let reward = async (
  dir: Pick<Rewarding, 'at' | 'owned' | 'referral' | 'stamp'>,
  lent: Plans,
  referral: Referral,
  now: string = new Date().toISOString(),
): Promise<void> => {
  let current: Referral | null = referral
  while (current) {
    try {
      return await grant(dir, lent, current, now)
    } catch (error) {
      if (!(error instanceof Stale)) throw error
      current = await dir.referral(referral.invitee)
    }
  }
}

/**
 * What an app being made owes: the month for each owner of its space whom
 * somebody invited, the first time one of them builds; nobody invited owes
 * nothing. A copy of somebody else's app is no app of theirs, so the effect
 * that runs this is never owed one (`reward_referral`'s target). The plans are
 * asked for only once a month is owed.
 */
export let rewarding = async (
  dir: Rewarding,
  lent: () => Promise<Plans>,
  app: string,
  now: string = new Date().toISOString(),
): Promise<void> => {
  let made = await dir.appAt(app)
  if (!made) return
  for (let owner of await dir.owners(made.space)) {
    let referral = await dir.referral(owner)
    if (referral) await reward(dir, await lent(), referral, now)
  }
}
