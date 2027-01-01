// The check tools declared in ./vocab.json. The storage adapter supplies bound
// diagnostics; the portable host exposes no SQL driver. A storage adapter that
// supplies no diagnostics cannot establish a verdict, so its checks warn.

import type { Runs } from '@yaks/graph/tools'
import type { Finding } from '@yaks/tools'
import { checked } from '@yaks/tools/check'

/** What configuration this package's checks accept. */
export type Options = {
  /** how many drifted entities to name (default 12) */
  sample?: number
}

let SAMPLE = 12

let unavailable = (diagnostic: string): Finding[] => [{
  level: 'warn',
  text: `this storage does not provide ${diagnostic} diagnostics, so this ` +
    'check is unavailable',
}]

/** The implementations behind the tools ./vocab.json declares, using the
 * calling application's bound storage diagnostics. */
export let runs = (
  host: {
    storage: {
      checks?: {
        storage(signal?: AbortSignal): Promise<Finding[]>
        archetypes(sample: number, signal?: AbortSignal): Promise<Finding[]>
      }
    }
  },
  options: Options = {},
): Runs => ({
  storage_check: async (call, _graph, signal) =>
    checked(
      call.entity.eid,
      'the file holds no orphaned row and no broken reference',
      await host.storage.checks?.storage(signal) ?? unavailable('storage'),
    ),

  archetype_check: async (call, _graph, signal) =>
    checked(
      call.entity.eid,
      'every archetype pointer matches the components its owner carries',
      await host.storage.checks?.archetypes(
        options.sample ?? SAMPLE,
        signal,
      ) ??
        unavailable('archetype'),
    ),
})
