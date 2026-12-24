// The gallery as the app tools ask for it (@yaks/platform/app-tools
// `Showcase`): `app_set` lists and withdraws, `app_files` reads a submission.
import type { Showcase } from '@yaks/platform/app-tools'
import { ask, type Asking, skipping } from './gallery-ask.ts'
import { drop, expecting, saying, standing } from './gallery-review.ts'
import type { decider } from './gallery-tools.ts'

/** What a host lends {@link showcase}: read at each call, so a directory the
 * host opens again is the one asked. */
export type Showing = Asking & Parameters<typeof decider>[0]

/** The gallery over `work`. */
export let showcase = (work: Showing): Showcase => ({
  skipping: (reach, args) => skipping(reach, work, args),
  ask: (space, app, skip) => ask(work, space, app, skip),
  withdraw: async (app) => {
    if (standing(app) == 'no') return null
    await drop(work.gallery.stamp, app)
    return saying('no', work.site)
  },
  expecting,
})
