/** Prices and allowances as shown on the plan cards and comparison table.
 * @module
 */
import { size } from '@yaks/fp'
import {
  AWAKE,
  BUDGET,
  ceilings,
  LETTERS,
  PAST_RATE,
  PRO_GRANT,
  SECONDS,
  STARTER,
  STORES_MORE,
  SUBSCRIBED,
  type Tier,
} from './plans.ts'
import { amount, perUnit } from '@yaks/text/money'
import { OVERAGE } from './meter.ts'
import { count } from '@yaks/text/money'
import { FILE_PRICE_SAID } from './standing.ts'

/** The limits as displayed in the plan comparison. */
export let planLimits = (tier: Tier) => {
  let limits = ceilings(tier)!
  let hours = SECONDS[tier] / 3600
  return {
    apps: limits.apps == null ? 'Unlimited' : count(limits.apps),
    connections: limits.connections == null
      ? 'Unlimited'
      : count(limits.connections),
    data: size(limits.bytes),
    files: size(limits.files),
    more: STORES_MORE.includes(tier) ? FILE_PRICE_SAID : 'No',
    visits: count(limits.requests),
    emails: count(LETTERS[tier]),
    ai: tier == 'free' ? 'Included' : amount(BUDGET[tier] * 100),
    past: OVERAGE.includes(tier)
      ? `+${Math.round((PAST_RATE - 1) * 100)}%, up to your cap`
      : 'No',
    compute: `${hours} ${hours == 1 ? 'hour' : 'hours'}`,
    sandboxes: count(AWAKE[tier]),
  }
}

/** The plan's allowances as short lines for its card. */
export let planFacts = (tier: Tier) => {
  let at = planLimits(tier)
  return {
    ai: perUnit(
      tier == 'free' ? 'Limited AI use' : `${at.ai} of AI use`,
      'month',
    ),
    apps: `${at.apps} apps`,
    connections: `${at.connections} connections`,
    visitors: 'Unlimited visitors',
    data: `${at.data} of app data`,
    files: `${at.files} of photos and files`,
    emails: perUnit(`${at.emails} emails`, 'month'),
  }
}

/** The one-time credit on a plan, as a dollar amount. */
export let buildingCredit = (tier: Tier): string =>
  amount(({ free: STARTER, plus: SUBSCRIBED, pro: PRO_GRANT })[tier] * 100)
