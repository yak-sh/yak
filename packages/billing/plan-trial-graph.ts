// The directory sweeps timed Plus trials and ends trial comps when paid plans
// take their place.
import type { Bundle, Plugin } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { type Line, line } from '@yaks/query'
import type { Options } from '@yaks/platform/lent'
import type { Comp } from '@yaks/platform/comp'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Tier, TIERS } from '@yaks/platform/plans'

export let plugins = (
  _host: unknown,
  { store, paidStatus }: Options & { paidStatus: string },
): Plugin[] => [{
  name: '@yaks/billing/plan-trial',
  admission: () => true,
  rules: [{
    name: 'plan_trial',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=plan_trial, #Now',
    run: (row) => store.job?.('plan_trial', row),
  }, {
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

// T-5133. The original grant recorded the trial in its reason before there
// was a marker. Keep its grantor and reason when adding the marker.
let locustTrial =
  'Trial until the church subscribes. Jeff, 2026-12-02: "can we put locustgrove on a trial so i can get things set up before they pay?"'

export let trialCompMove: {
  mark: 'yak/store/trial-comp/1'
  stores: string[]
  core: string[]
  live: 'all'
  find: Line
  move: (row: Bundle) => Bundle[]
} = {
  mark: 'yak/store/trial-comp/1',
  stores: [PLATFORM_STORE],
  core: ['space', 'comp'],
  live: 'all',
  find:
    line`.space.slug=locustgrove&.comp.tier=pro&.comp.reason=${locustTrial}&!comp.trial`,
  move: ({ entity }: Bundle): Bundle[] => [{
    entity,
    comp: { trial: true },
    $was: {
      comp: { trial: null, tier: token('pro'), reason: token(locustTrial) },
    },
  }],
}
