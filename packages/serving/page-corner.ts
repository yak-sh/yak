// What a page wears for the person it is served to: the platform's scripts,
// its badge, the edit mode's corner, and where a stranger signs in.
import { writes } from '@yaks/member'
import { appCodes } from '@yaks/member/app-authority'
import { appReferralLink } from '@yaks/member/app-referral'
import { type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import { type App, type Space } from '@yaks/platform/directory-types'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { sandboxed } from '@yaks/platform/installs'
import {
  ADDRESS,
  API_AT,
  bearing,
  chatPath,
  MOUNT,
  shownRoot,
  signInAppAt,
} from '@yaks/platform/routes'
import { type Alone } from './kept.ts'
import { type Scripts } from './page-script.ts'
import { badged } from './woven.ts'
import { barOf } from '@yaks/visits/visits'

/** What the edit mode offers the person a page is served to. */
export type Corner = {
  edit: string | null
  propose: boolean
  chat: string | null
  operator: Space['operator']
  repair: boolean
  skin?: string
  person?: string | null
  sidecar?: Who['sidecar']
}

// The platform's scripts a page wears as the files door hands it: none when
// an app's worker asked for it, since what the worker answers is woven on its
// way out (`reported`), and the browser would run each script twice.
// Otherwise its badge is @yaks/serving/woven `badgeOf` and its bar `barOf`.
export let worn = (
  req: Request,
  space: Space,
  app: App,
  env: Host,
  who: Who,
): Scripts | null => bearing(req) ? null : wearing(req, space, app, env, who)

// What every page the door serves this caller wears. The release listener's
// and the pencil's doors are the app's own `api/` under its mount, unless the
// router said they are elsewhere for this browser (@yaks/platform/routes
// `API_AT`).
export let wearing = (
  req: Request,
  space: Space,
  app: App,
  env: Host,
  who: Who,
): Scripts => {
  let api = req.headers.get(API_AT)
  return {
    ...seenBadge(badged(space, app, env, req.headers.get(ADDRESS)), who),
    ...cornerOf(space, app, env, who),
    ...api ? { api } : {},
    bar: barOf(env, app, who),
  }
}

// Where someone who has not signed in is sent: the app's own sign-in page
// (@yaks/identity/signin-page), under the address the browser asked, to hand
// them back to that address. An `api/` door has nowhere to hand them back to,
// so it names the page that asked (`referred`, the Referer).
export let appSignIn = (
  req: Request,
  env: Host,
  app: App,
  referred = false,
): string => {
  let root = shownRoot(
    req,
    req.headers.get(MOUNT) ?? (app.home ? '/' : `/${app.slug}/`),
  )
  let from = (referred ? req.headers.get('referer') : null) ||
    req.headers.get(ADDRESS) || req.url
  return appReferralLink(
    signInAppAt(root, env, from),
    app.eid,
    hostUrl(env),
  )
}

/** The "Made with yaks.app" badge is for a visitor who is not signed in;
 * a person signed in has yaks.app's side-car, or nothing there. A preview's
 * badge, saying the page is not the site it resembles, stays for everyone. */
export let seenBadge = <B extends { badge: string | null; preview?: string }>(
  b: B,
  who: Pick<Who, 'person'>,
): B => who.person && !b.preview ? { ...b, badge: null } : b

export let editsCopy = (who: Who): boolean =>
  !!who.person && writes(who.role) && !who.visit && !who.appToken &&
  !who.service && !who.customer

/** The chat address for a pencil that can release or propose page wording. */
export let editOf = (
  space: Space,
  app: App,
  env: Host,
  who: Who,
): string | null =>
  editsCopy(who) && !sandboxed(app)
    ? `${hostUrl(env, chatPath(space.slug))}?app=${
      encodeURIComponent(app.slug)
    }`
    : null

/** The person and side-car a page names for someone signed in. */
export let sidecarOf = (
  who: Who,
): { person?: string | null; sidecar?: Who['sidecar'] } =>
  who.session && !who.render ? { person: who.person, sidecar: who.sidecar } : {}

/** The address the edit mode uses for the Operator and its app chat panel. */
export let cornerOf = (
  space: Space,
  app: App,
  env: Host,
  who: Who,
): Corner => ({
  edit: editOf(space, app, env, who),
  propose: editsCopy(who) && !appCodes(who) && !sandboxed(app),
  chat: who.role && !who.visit && !who.appToken && !sandboxed(app)
    ? hostUrl(env, '/')
    : null,
  operator: space.operator,
  repair: !!who.role && !who.guest && !sandboxed(app),
  ...who.skin ? { skin: who.skin } : {},
  ...sidecarOf(who),
})

/** Site shares a page drawn without a seat check among strangers. */
export let aloneOf = ({ person }: Pick<Who, 'person'>): Alone | null =>
  person ? null : 'stranger'

/** The corner {@link cornersAt} answers: one with nothing offered names no
 * Operator and no repair. */
export type CornerSeen =
  & Omit<Corner, 'operator' | 'repair'>
  & Partial<Pick<Corner, 'operator' | 'repair'>>

/** What {@link cornersAt} takes of its host. */
export type CornerHost<E extends Host> = {
  /** the person a request's session names, or null */
  person: (req: Request, env: E) => Promise<string | null>
  directory: (env: E) => Directory
  /** the live session a request carries, or null */
  session: (
    req: Request,
    env: E,
    dir: Directory,
  ) => Promise<{ render?: unknown; space?: unknown } | null>
  whoIs: (
    req: Request,
    env: E,
    roleOf: () => Promise<Who['role']>,
    space: string,
    dir: Directory,
  ) => Promise<Who>
  standing: (
    env: E,
    space: Space,
    app: App,
    role: Who['role'],
    names: string[] | undefined,
  ) => Promise<Partial<Who>>
}

/** What the corner of the app at `at` offers the person `req`'s session
 * names (`cornerOf`), from one read of the directory, the read a page of it
 * makes: the site's sign-in check answers it for the home app, whose pages
 * are the same for everyone (@yaks/gallery/public-site `pencil`). */
export let cornersAt = <E extends Host>(host: CornerHost<E>): (
  req: Request,
  env: E,
  target: (dir: Directory) => Promise<
    { space: { slug: string }; app: { slug: string } } | null
  >,
) => Promise<CornerSeen> =>
async (req, env, target) => {
  let none = {
    edit: null,
    propose: false,
    chat: null,
    operator: undefined,
    skin: undefined,
    person: null,
    sidecar: undefined,
  }
  let person = await host.person(req, env)
  if (!person) return none
  let dir = host.directory(env)
  let [page, session] = await Promise.all([
    target(dir).then((at) =>
      at && dir.page(at.space.slug, at.app.slug, person)
    ),
    host.session(req, env, dir),
  ])
  if (!page?.space || !page.app) {
    return session && !session.render && !session.space
      ? { ...none, person, sidecar: (await dir.panes(person)).sidecar }
      : none
  }
  let { space, app, role } = page
  let who = await host.whoIs(
    req,
    env,
    () => Promise.resolve(role ?? null),
    space.eid,
    dir,
  )
  let standing = await host.standing(
    env,
    space,
    app,
    who.role,
    page.grants?.get(app.eid),
  )
  return cornerOf(space, app, env, {
    ...who,
    ...standing,
    skin: page.skin,
    sidecar: page.sidecar,
  })
}
