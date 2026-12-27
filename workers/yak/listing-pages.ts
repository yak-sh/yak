// The public listing pages (@yaks/gallery), under this Worker's header and
// over its sign-in and stores.
import { appPage as app } from '@yaks/gallery/app-page'
import { galleryPage as gallery } from '@yaks/gallery/gallery-page'
import { integrationsPage as integrations } from '@yaks/gallery/integrations-page'
import { publisherPage as publisher } from '@yaks/gallery/publisher-page'
import { reviewPage } from '@yaks/gallery/review-page'
import { skillPage as skill } from '@yaks/gallery/skill-page'
import { spaceGraph } from './build-door.ts'
import type { Env } from './env.ts'
import { sessionAt } from './session.ts'
import { drawn } from './site/copy.ts'

export let appPage = app(drawn)
export let galleryPage = gallery(drawn)
export let integrationsPage = integrations(drawn)
export let publisherPage = publisher(drawn)
export let skillPage = skill<Env>({ drawn, graph: spaceGraph })
export let galleryReview = reviewPage<Env>({
  drawn,
  person: async (req, env) => (await sessionAt(req, env))?.person,
})
