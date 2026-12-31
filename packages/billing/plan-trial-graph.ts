// The directory sweeps timed Plus trials and ends trial comps when paid plans
// take their place.
import type { Plugin } from '@yaks/graph'
import type { Options } from '@yaks/store/lent'
import type { Comp } from '@yaks/platform/comp'
import { type Tier, TIERS } from '@yaks/platform/plans'

export let plugins = (
  _host: unknown,
  { paidStatus }: Options & { paidStatus: string },
): Plugin[] => [{
  name: '@yaks/billing/plan-trial',
  admission: () => true,
  rules: [{
    name: 'end_trial_comp',
    phase: 'rules',
    match:
      '.space, .comp.trial=true, .plan.subscription, .plan.status, .plan.tier, *comp',
    run: ({ comp, plan }) => {
      let grant = comp as Comp
      let sub = plan as { subscription: string; status: string; tier: Tier }
      if (
        sub.subscription && sub.status == paidStatus &&
        TIERS.indexOf(sub.tier) >= TIERS.indexOf(grant.tier)
      ) return { comp: null }
    },
  }],
}]
