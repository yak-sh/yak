// The search box (@yaks/operator/search-door), over this Worker's guide,
// gallery, sign-in and stores.
import { listedPages } from '@yaks/gallery/publisher-page'
import { searchDoor } from '@yaks/operator/search-door'
import { pathOf } from '../../plugins/yaks-app/docs.ts'
import { PAGES } from '../../plugins/yaks-app/guide.ts'
import { storeQuery } from './build-door.ts'
import type { Env } from './env.ts'
import { shops } from './payments.ts'
import { RENDERED } from './seo.ts'
import { sessionAt } from './session.ts'
import { connectionResults } from './side.ts'
import { meta } from './speaks.ts'
import { supportFor } from './support-contracts.ts'
import { updatesDesk } from './updates.ts'

export let search = searchDoor<Env>({
  sessionAt,
  connectionResults,
  meta: (env) => meta(env),
  rendered: RENDERED,
  guide: { pages: PAGES, pathOf },
  listings: listedPages,
  selling: async (env) => (await shops(env)).on(),
  supported: async (...asked) => !!await supportFor(...asked),
  query: storeQuery,
  updatesDesk,
})
