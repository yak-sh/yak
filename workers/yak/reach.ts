// The caller's stores as one reach (@yaks/store/store-reach), over this
// Worker's Store objects, their declarations and their eid filters.
import { DIRECTORY } from '@yaks/platform/names'
import * as homes from '@yaks/store/homes'
import * as lexicons from '@yaks/store/lexicons'
import { reachesOf } from '@yaks/store/store-reach'
import { filterBytes, holding, namedFilters } from '@yaks/directory/eid-filter'
import { declarationOf } from './declaration.ts'
import { appRoleStanding, appStore } from './directory.ts'
import type { Env } from './env.ts'
import { storeOf } from './speaks.ts'
import { appVocab, lentDocs, platformVocab, taught } from './vocab.ts'

export type { Ask } from '@yaks/reach'
export { at, type Reach, writeSpace } from '@yaks/store/store-reach'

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
      ? namedFilters(storeOf(env.STORE, DIRECTORY), apps).catch(() => new Map())
      : Promise.resolve(new Map()),
  holds: (env, published) => holding(filterBytes(env), published),
})

/** The homes of the words an app borrows (@yaks/store/homes). */
export let homesOf = homes.homesOf<Env>({ standing: appRoleStanding })
export let borrowedDocs = homes.borrowedDocs<Env>({ vocabAt })

/** The stores a search could find anything in (@yaks/store/lexicons). */
export let narrowed = lexicons.narrowed<Env>({
  declaration: declarationOf,
  vocab: (declared) => appVocab(declared),
})
