// The public listing pages (@yaks/gallery), under this Worker's header and
// over its sign-in.
import { galleryPage as gallery } from '@yaks/gallery/gallery-page'
import { reviewPage } from '@yaks/gallery/review-page'
import type { Env } from './env.ts'
import { sessionAt } from './session.ts'
import { drawn } from './site/copy.ts'

export let galleryPage = gallery(drawn)
export let galleryReview = reviewPage<Env>({
  drawn,
  person: async (req, env) => (await sessionAt(req, env))?.person,
})
