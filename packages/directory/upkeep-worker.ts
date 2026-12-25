// The directory's upkeep (@yaks/billing/effects) and the worker that does it
// (@yaks/host `workers`): what its schedules owe the plans and numbers its
// spaces hold. A slow phone company or a long sweep holds up nothing else the
// directory owes.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import type { Lent } from '@yaks/billing/effects'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'

let billing: Plug = { use: '@yaks/billing', facets: ['vocab', 'effects'] }

/** The worker that does it (./staffed.ts). */
export let workers: Config['workers'] = {
  upkeep: { plugins: ['@yaks/billing'] },
}

let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/billing/vocab': () => import('@yaks/billing/vocab'),
  '@yaks/billing/effects': () => import('@yaks/billing/effects'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `upkeep` Worker, given its environment and what @yaks/billing is
 * lent. */
export let upkeepWorker = <Env extends object>(
  given: (env: Env) => Omit<Rung, 'options'> & { billing: Lent },
): Working<Env> =>
  rung(
    'upkeep',
    { stacks: { directory: { plugins: [billing], workers } } },
    load,
    (env) => {
      let { billing: lent, ...rest } = given(env)
      return { ...rest, options: (_plugin, said) => ({ ...said, ...lent }) }
    },
  )
