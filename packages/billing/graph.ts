// @yaks/billing's graph facet: the meter a store's spends are added to and, in
// the directory, which names the paid status, the sweeps of its trials.
import type { Plugin } from '@yaks/graph'
import type { Options } from '@yaks/platform/lent'
import { plugins as meter } from './meter-graph.ts'
import { plugins as trials } from './plan-trial-graph.ts'

/** The meter's plugin and, given `paidStatus`, the directory's trial plugin. */
export let plugins = (
  host: unknown,
  { paidStatus, ...options }: Options & { paidStatus?: string },
): Plugin[] => [
  ...meter(host, options),
  ...paidStatus ? trials(host, { ...options, paidStatus }) : [],
]
