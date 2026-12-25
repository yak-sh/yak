// The directory's upkeep and the worker that does it (@yaks/host `workers`):
// what its schedules owe the meters, plans and numbers its spaces hold
// (@yaks/billing/effects), its trash and its kill sweep, and what its writes owe
// the edge and its seats (./effects.ts). A slow phone company or a long sweep
// holds up nothing else the directory owes.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import type { Lent as Billing } from '@yaks/billing/effects'
import type { Lent as Directory } from './effects.ts'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'

let billing: Plug = { use: '@yaks/billing', facets: ['vocab', 'effects'] }
let directory: Plug = {
  use: '@yaks/directory',
  facets: ['vocab', 'effects'],
  words: [
    'collect_trash',
    'report_kills',
    'purge_pages',
    'tell_seats',
    'revoke_softphones',
  ],
}

/** The worker that does it (./staffed.ts). */
export let workers: Config['workers'] = {
  upkeep: { plugins: ['@yaks/billing', directory] },
}

let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/billing/vocab': () => import('@yaks/billing/vocab'),
  '@yaks/billing/effects': () => import('@yaks/billing/effects'),
  '@yaks/directory/vocab': () => import('./vocab.ts'),
  '@yaks/directory/effects': () => import('./effects.ts'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `upkeep` Worker, given its environment and what each plugin is lent. */
export let upkeepWorker = <Env extends object>(
  given: (env: Env) => Omit<Rung, 'options'> & {
    billing: Billing
    directory: Pick<Directory, 'trash' | 'kills' | 'pages' | 'seats'>
  },
): Working<Env> =>
  rung(
    'upkeep',
    { stacks: { directory: { plugins: [billing, directory], workers } } },
    load,
    (env) => {
      let { billing, directory, ...rest } = given(env)
      let lent: Record<string, object> = {
        '@yaks/billing': billing,
        '@yaks/directory': directory,
      }
      return {
        ...rest,
        options: (plugin, said) => ({ ...said, ...lent[plugin] }),
      }
    },
  )
