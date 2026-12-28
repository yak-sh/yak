// A sign-in card's preview, refined by what a stranger may already read: a
// route's public publication, the name of the space it is in where its landing
// page shows it to anybody (./space-name.ts) and an app's title and picture where
// strangers may open the app. Never a private app's title, a to-do or a
// conversation.
import { mode, reads } from '@yaks/member'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Host, url } from '@yaks/platform/host'
import {
  type Destination,
  destination,
  naming,
  type Preview,
} from '@yaks/platform/link-preview'
import { isBack } from '@yaks/platform/routes'
import { strangerName } from './space-name.ts'

/** The app a stranger is signing in to get a copy of: its title, its card's
 * picture where a stranger may see it, whether a copy costs nothing, and
 * whether they pressed for it, so signing in is the last step (install.ts). */
import type { Copy } from './signin-copy.ts'

/** The picture an app's card shows, or ''. */
export type Picture = (space: Space, app: App) => Promise<string>

/** The address of the picture a listed app is offered with. */
export type Shot = (space: Space, app: App) => string | Promise<string>

// Whether a stranger may open `app`.
let open = (app: App | null): app is App =>
  !!app && !app.trashed && reads(mode(app.access), null)

// `of` named by the public name of its space, and its app's title where a
// stranger may open the app; its picture, that app's or else the space's
// front page's, where a stranger may open that.
let named = async (
  of: Destination & { space: string },
  dir: Directory,
  picture: Picture,
): Promise<Preview> => {
  let space = await dir.space(of.space)
  if (!space || space.trashed) return naming(of)
  let [{ app, home }, name] = await Promise.all([
    dir.routing(space, of.app || null),
    strangerName(dir, space),
  ])
  let it = of.app === undefined ? null : of.app ? app : home
  let face = open(it) ? it : open(home) ? home : null
  let image = face ? await picture(space, face) : ''
  return {
    ...naming(of, name ?? undefined, open(it) ? it.title : undefined),
    ...image ? { image } : {},
  }
}

/** What a link to a sign-in says of the address it hands back to. */
export let linked = async (
  env: Host,
  back: string | null | undefined,
  dir: Directory,
  picture: Picture,
  shot: Shot,
): Promise<(Preview & { copy?: Copy }) | undefined> => {
  let of = destination(back, env)
  if (of?.space) return named({ ...of, space: of.space }, dir, picture)
  if (!of?.publication) return of && naming(of)
  let offer = await dir.offered(of.publication)
  if (!offer?.app.published || offer.app.trashed || offer.space.trashed) {
    return naming(of)
  }
  let { app, space } = offer
  let image = reads(mode(app.access), null) || app.gallery?.listedAt
    ? await shot(space, app)
    : undefined
  return {
    title: `${app.title} · yaks.app`,
    description: offer.app.published.about,
    image,
    copy: {
      title: app.title,
      image,
      free: !offer.app.published.price,
      ...isBack(new URL(back!, url(env, '/'))) ? { pressed: true } : {},
    },
  }
}
