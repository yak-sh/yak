// What a space is told of its plan where a limit stops it: the room it has,
// what a paid plan would give, and the page its plans are on.
import { count } from '@yaks/text/money'
import { size } from '@yaks/fp'
import type { Metered } from './directory-types.ts'
import type { Host } from './host.ts'
import {
  AWAKE,
  BUDGET,
  ceilings,
  letters,
  paid,
  planName,
  PRO,
  PRO_GRANT,
  SUBSCRIBED,
} from './plans.ts'
import { planSettings } from './routes.ts'

/**
 * What a space at its plan's connections says, before what a plan would
 * give: the limit, and what lifts it.
 *
 * ```ts
 * import { connectionsFull } from '@yaks/platform/plan-words'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   connectionsFull({ slug: 'ada', tier: null }),
 *   'ada is on the free plan, which is 3 connections — disconnect one to ' +
 *     'connect another',
 * )
 * ```
 */
export let connectionsFull = (space: Pick<Metered, 'slug' | 'tier'>): string =>
  `${space.slug} is on ${planName(space.tier)}, which is ${
    ceilings(space.tier, space)?.connections
  } connections — disconnect one to connect another`

/** What a paid plan includes each month for AI use. */
export let aiUse = (tier: 'plus' | 'pro'): string =>
  `$${BUDGET[tier]} of AI use per month`

/** The upgrade a space out of compute or sandboxes can make. */
export let computePlans = (
  space: Pick<Metered, 'slug' | 'tier'>,
  env: Host,
): string => {
  if (env.commerceRestricted) return 'The space has reached its current limit.'
  let settings = planSettings(space.slug, env)
  if (space.tier == 'pro') {
    return `You can review usage in Settings: ${settings}`
  }
  let next = planName(space.tier == 'plus' ? 'pro' : 'plus')
  return `If you need a higher limit, you can upgrade this space to ${next} in Settings: ${settings}`
}

/** The space has reached its limit on sandboxes awake at the same time. */
export let sandboxBusy = (
  space: Pick<Metered, 'slug' | 'tier'>,
  awake: number,
  env: Host,
): string =>
  `${space.slug} has ${awake} sandbox${
    awake == 1 ? '' : 'es'
  } awake for other ` +
  `members. On ${planName(space.tier)}, the space can have ${
    AWAKE[space.tier ?? 'free']
  } awake at a time. You can still use your apps and edit their files. ` +
  "Try again after another member's sandbox goes idle. " +
  computePlans(space, env)

// A refusal points to the space's plan settings and says what room an upgrade
// can give, including the one-time building credit for each paid plan. A
// space in its trial hears what subscribing during it adds, and one whose
// trial is over that subscribing keeps it building (D-476).
export let plans = (space: Metered, env: Host): string =>
  `${
    space.tier == 'pro'
      ? `Manage usage and plan settings`
      : space.trialing
      ? `${space.slug} is trying ${planName('plus')}. Subscribing to it ` +
        `before the trial ends adds $${SUBSCRIBED} of building credit, and ` +
        `the trial's days left come first. The Pro plan includes ` +
        `${aiUse('pro')} and adds $${PRO_GRANT} of building credit once ` +
        `per space. Compare paid plans in its settings`
      : paid(space.tier)
      ? `Putting ${space.slug} on ${planName('pro')} allows more: ` +
        `${beyond()}, and adds $${PRO_GRANT} of building credit once. ` +
        `Manage usage and plan settings`
      : space.trial
      ? `Subscribing to ${planName('plus')} keeps ${space.slug} building, ` +
        `with as many apps and connections as it likes, more storage and ` +
        `${aiUse('plus')}. The Pro plan includes ${aiUse('pro')} and ` +
        `adds $${PRO_GRANT} of building credit once per space. Compare ` +
        `paid plans in its settings`
      : `Putting ${space.slug} on ${planName('plus')} allows more apps, ` +
        `connections and storage and includes ${aiUse('plus')}. A first paid ` +
        `subscription to ${planName('plus')} adds $${SUBSCRIBED} of ` +
        `building credit. The Pro plan includes ${aiUse('pro')} and adds ` +
        `$${PRO_GRANT} of building credit once per space. Compare ` +
        `paid plans in its settings`
  }: ${planSettings(space.slug, env)}`

/**
 * What refuses a custom domain, or null when the space's plan has room.
 * `held` is how many domains already serve the space where this makes one
 * more, and null where it makes none more (@yaks/domains/attach `others`), so
 * a space holding more than its plan allows keeps every one. `limit` is the
 * plan's (./plans.ts `domains`).
 *
 * ```ts
 * import { domainsFull } from '@yaks/platform/plan-words'
 * import { equal, ok } from '@yaks/testing'
 *
 * let ada = { slug: 'ada', tier: 'plus' } as const
 * equal(domainsFull(ada, 40), null)
 * equal(domainsFull(ada, 1, {}, 2), null)
 * equal(domainsFull(ada, null, {}, 2), null)
 * ok(domainsFull(ada, 2, {}, 2)!.startsWith(
 *   'ada is on the Plus plan, which is 2 custom domains, and 2 are attached',
 * ))
 * ok(domainsFull({ slug: 'ada', tier: 'free' }, null)!.startsWith(
 *   'Custom domains require the Plus plan',
 * ))
 * ```
 */
export let domainsFull = (
  space: Pick<Metered, 'slug' | 'tier' | 'store'>,
  held: number | null,
  env: Host = {},
  limit: number | null | undefined = ceilings(space.tier, space)?.domains,
): string | null => {
  if (limit == null) return null
  let settings = planSettings(space.slug, env)
  if (limit == 0) {
    if (env.commerceRestricted) {
      return 'The space’s current plan does not include custom domains. No domain or DNS changes have been made.'
    }
    return `Custom domains require ${planName('plus')}. Open your space's ` +
      `plan settings to compare paid plans: ${settings}. Sign in if asked; ` +
      `you will return to settings. No domain or DNS changes have been made.`
  }
  return held == null || held < limit
    ? null
    : `${space.slug} is on ${planName(space.tier)}, which is ${count(limit)} ` +
      `custom ${limit == 1 ? 'domain' : 'domains'}, and ${count(held)} ${
        held == 1 ? 'is' : 'are'
      } attached. Detach one to attach another. ` +
      (env.commerceRestricted
        ? ''
        : `What each plan includes is in its settings: ${settings}. `) +
      'No domain or DNS changes have been made.'
}

/** Whether a space's plan includes custom domains at all. */
export let domainsIncluded = (
  space: Pick<Metered, 'slug' | 'tier' | 'store'>,
): boolean => ceilings(space.tier, space)?.domains !== 0

/**
 * What the Pro plan gives beyond the Plus plan, AI use first, from the
 * numbers it holds.
 *
 * ```ts
 * import { beyond } from '@yaks/platform/plan-words'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   beyond(),
 *   '$35 of AI use per month, 50 GB of app data, 250 GB of photos and ' +
 *     'files and 10,000 emails per month',
 * )
 * ```
 */
export let beyond = (): string =>
  `${aiUse('pro')}, ${size(PRO.bytes)} of app data, ` +
  `${size(PRO.files)} of photos and files and ${
    count(letters('pro'))
  } emails per month`

/** What refuses one more connection: the limit, and what a plan would give. */
export let connectionsRefused = (space: Metered, env: Host = {}): string =>
  `${connectionsFull(space)}.` +
  (env.commerceRestricted ? '' : ` ${plans(space, env)}`)
