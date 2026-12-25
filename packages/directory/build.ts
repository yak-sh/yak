// The directory's build work (@yaks/release/effects) and the worker it is left
// to (@yaks/host `workers`): what compiles with the toolkit's catalog, too
// large to share the directory's isolate, or uploads app workers. The Worker
// itself is @yaks/release/build-worker, since that package depends on this one.
import type { Config, Plug } from '@yaks/host/config'

/** @yaks/release as the directory composes it. */
export let release: Plug = {
  use: '@yaks/release',
  facets: ['vocab', 'effects'],
  words: ['keep_toolkit', 'remake_release', 'wrap_scripts'],
}

/** The worker that does it (./staffed.ts). */
export let workers: Config['workers'] = {
  build: { plugins: ['@yaks/release'] },
}
