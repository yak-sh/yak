import type { Actor, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { flag, refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import type { Directory } from './directory.ts'
import type { App, Space } from './directory-types.ts'
import {
  judge,
  ours,
  pending,
  saying,
  standing,
  submit,
} from './gallery-review.ts'
import { decider, type Gallery } from './gallery-tools.ts'
import type { Host } from './host.ts'
import type { Reach } from './tool-reach.ts'

/** What asking for the gallery works over. */
export type Asking = {
  person: string
  site: Host
  directory: Pick<Directory, 'nameAt' | 'owners' | 'platform'>
  gallery: Gallery
}

// Where app_set's screenshot comes from: an image among the app's uploads,
// named as the call that kept it answered. An upload also answers an
// attachment, the row naming the image, which is 64 hex characters too.
let shotFrom = (app: string): string =>
  `the eid POST /${app}/api/blob answered for it (64 hex characters, not ` +
  'the attachment it answered beside it; the url it answered works too), ' +
  'or the screenshot from a released, kept preview'

// What app_set says when its screenshot names no image among the app's
// uploads.
export let unshot = (v: string, space: Space, app: App): string =>
  `no image ${v} among ${space.slug}/${app.slug}'s uploads: screenshot is ` +
  shotFrom(app.slug)

// Asking for the gallery (gallery-review.ts, T-34476), from either door that takes
// the word — `app_publish(gallery: true)` and `app_set(gallery: true)`. The
// ask is one stamp and a letter to the platform's owner, who decides; the
// listing is not the app owner's to write, because the page it lands on is
// ours (M-4522).
//
// An ordinary repeat keeps the pending review's original timestamp. A listed
// app can still refresh its demo.
//
// `skip` is the platform admin listing the app with no letter, which an agent
// does only when the platform's owner asks (`skipping`). It passes the same
// checks an ask does, and writes the decision a review would.
let waitingForGallery = (at: string) => `already waiting for review since ${at}`

export let ask = async (
  { directory, gallery, person, site }: Asking,
  space: Space,
  app: App,
  skip: Actor | null = null,
  previouslyPublished?: number,
): Promise<string> => {
  if (!app.published) {
    throw refuse(
      'conflict',
      refusalWords(
        `${space.slug}/${app.slug} is not published — the gallery shows what `,
        'people can install, so publish it first with ',
        commandRef('app_publish', {
          space: space.slug,
          app: app.slug,
          gallery: true,
        }),
        ', which does both',
      ),
    )
  }
  if (standing(app) == 'listed') {
    await gallery.demonstrate(space, app)
    return saying('listed', site)
  }
  let ownedHere = await ours(directory, space)
  let askedVersion = app.gallery?.askedVersion ?? previouslyPublished
  if (
    !skip && app.gallery?.askedAt &&
    (ownedHere || askedVersion == null || askedVersion >= app.published.version)
  ) {
    return waitingForGallery(app.gallery.askedAt)
  }
  if (!await gallery.picture(space, app)) {
    throw refuse(
      'conflict',
      refusalWords(
        `${space.slug}/${app.slug} needs a screenshot before gallery review — `,
        'pass ',
        commandRef('app_set'),
        ' a screenshot among its uploads: ',
        `${shotFrom(app.slug)}; or give its index.html an og:image`,
      ),
    )
  }
  if (skip) {
    await gallery.demonstrate(space, app)
    await judge(gallery.stamp, app, true, skip, 'listed without review')
    return saying('listed', site)
  }
  let owner = await directory.nameAt(person) ?? space.slug
  let now = new Date(
    Math.max(Date.now(), Date.parse(app.gallery?.askedAt || '') + 1 || 0),
  )
  let asking = ownedHere
    ? await gallery.letter(space, pending(app, now), owner)
    : gallery.codeLetter(space, pending(app, now), owner)
  try {
    await submit(gallery.stamp, app, asking, now)
  } catch (e) {
    if (
      e instanceof Stale && e.comp == 'gallery' && typeof e.current == 'string'
    ) {
      if (e.prop == 'listed_at') return saying('listed', site)
      if (e.prop == 'asked_at') return waitingForGallery(e.current)
    }
    throw new Error(
      `${space.slug}/${app.slug} is published, but the gallery could not be ` +
        'asked: the submission and letter could not be recorded. Ask again to retry.',
      { cause: e },
    )
  }
  return saying('asked', site)
}

// `review: false` beside `gallery: true`: the ask lists the app at once, with
// no letter. Only the platform admin may, and an agent holding that credential
// does it only when the platform's owner asks; every other ask goes to him.
export let skipping = async (
  reach: Pick<Reach, 'admin'>,
  work: Parameters<typeof decider>[0],
  args: Comp,
): Promise<Actor | null> => {
  if (args.review == null || flag(args.review, 'review')) return null
  if (args.gallery == null || !flag(args.gallery, 'gallery')) {
    throw refuse('arguments', 'review: false goes with gallery: true')
  }
  if (!await reach.admin()) {
    throw refuse(
      'access',
      'only the platform admin lists an app without review; ask with ' +
        'gallery: true and yaks.app reviews it',
    )
  }
  return await decider(work, args)
}
