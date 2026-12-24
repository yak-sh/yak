// The caller's stores as one reach (@yaks/platform/store-reach), over this
// Worker's Store objects, their declarations and their eid filters.
import { reachesOf } from '@yaks/platform/store-reach'
import { declarationOf } from './declaration.ts'
import { appStore } from './directory.ts'
import { filterBytes, holding, namedFilters } from './eid-filter.ts'
import type { Env } from './env.ts'
import { appVocab, lentDocs, platformVocab, taught } from './vocab.ts'

export type { Ask } from '@yaks/reach'
export { at, type Reach, writeSpace } from '@yaks/platform/store-reach'

export let {
  trashed,
  restore,
  read,
  watch,
  composed,
  located,
  vocabAt,
  routed,
  written,
} = reachesOf<Env>({
  words: () => ({ appVocab, lentDocs, platformVocab, taught }),
  store: (env, space, app) => appStore(env.STORE, space, app, env),
  declaration: declarationOf,
  filtersOf: (env, apps) =>
    env.STORE
      ? namedFilters(env.STORE, apps).catch(() => new Map())
      : Promise.resolve(new Map()),
  holds: (env, published) => holding(filterBytes(env), published),
})
