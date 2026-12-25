// The directory's Git work, and the worker that does it (@yaks/host
// `workers`): a release's commit, a space's clone pack, the pruning and
// importing of history, and the removal of what erasures leave. Minutes of it hold up nothing else the directory owes.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import type { Lent } from '@yaks/git/effects'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'

/** @yaks/git as the directory composes it. Its tools work a checkout on the
 * host's own disk, which a Worker has none of. */
export let git: Plug = {
  use: '@yaks/git',
  facets: ['vocab', 'graph', 'effects'],
  words: [
    'ref',
    'repository',
    'commit',
    'git_mint',
    'git_pack',
    'git_prunes',
    'git_prune',
    'git_backfill',
    'git_collect',
    'git_rehearse',
  ],
}

/** The worker that does it (./staffed.ts). */
export let workers: Config['workers'] = {
  git: { plugins: ['@yaks/git'] },
}

let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/git/vocab': () => import('@yaks/git/vocab'),
  '@yaks/git/effects': () => import('@yaks/git/effects'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `git` Worker, given its environment and what @yaks/git is lent. */
export let gitWorker = <Env extends object>(
  given: (env: Env) => Omit<Rung, 'options'> & { git: Lent },
): Working<Env> =>
  rung(
    'git',
    { stacks: { directory: { plugins: [git], workers } } },
    load,
    (env) => {
      let { git: lent, ...rest } = given(env)
      return { ...rest, options: (_plugin, said) => ({ ...said, ...lent }) }
    },
  )
