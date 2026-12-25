// The `build` Worker (@yaks/directory/build), given its environment and what
// @yaks/release's effects are lent.
import type { Load } from '@yaks/host'
import { release, workers } from '@yaks/directory/build'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'
import type { Lent } from './effects.ts'

let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/release/vocab': () => import('./owed-vocab.ts'),
  '@yaks/release/effects': () => import('./effects.ts'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

export let buildWorker = <Env extends object>(
  given: (env: Env) => Omit<Rung, 'options'> & { release: Lent },
): Working<Env> =>
  rung(
    'build',
    { stacks: { directory: { plugins: [release], workers } } },
    load,
    (env) => {
      let { release: lent, ...rest } = given(env)
      return { ...rest, options: (_plugin, said) => ({ ...said, ...lent }) }
    },
  )
