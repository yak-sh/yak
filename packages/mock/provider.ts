// @yaks/mock as a provider a config names (@yaks/model `ProviderFacet`):
// `mock`, free and instant, its pictures kept in the host's artifact store.

import type { Lent, Model } from '@yaks/model'
import { mock } from './mod.ts'

/** `mock`, keeping its pictures where the host keeps generated media. */
export let providers = (lent: Lent): Record<string, Model> => ({
  mock: mock({ store: lent.store }),
})
