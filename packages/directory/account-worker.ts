// The directory's `account` worker (@yaks/host `workers`): what it owes the
// domains its spaces buy and connect (./domains-effects.ts). A registrar or a
// payments provider that answers slowly holds up nothing else it owes.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'
import type { Lent } from './domains-effects.ts'

let domains: Plug = { use: '@yaks/domains', facets: ['vocab', 'effects'] }

/** The worker that does it (./staffed.ts). */
export let workers: Config['workers'] = {
  account: { plugins: ['@yaks/domains'] },
}

let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/domains/vocab': () => import('@yaks/domains/vocab'),
  '@yaks/domains/effects': () => import('./domains-effects.ts'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `account` Worker, given its environment and what its effects are
 * lent. */
export let accountWorker = <Env extends object>(
  given: (env: Env) => Omit<Rung, 'options'> & Required<Lent>,
): Working<Env> =>
  rung(
    'account',
    { stacks: { directory: { plugins: [domains], workers } } },
    load,
    (env) => {
      let { domains, ...rest } = given(env)
      return { ...rest, options: (_plugin, said) => ({ ...said, domains }) }
    },
  )
