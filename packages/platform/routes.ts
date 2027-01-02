export { packagePath } from '@yaks/esbuild/built'
import { parseUrl } from '@yaks/fp'
import type { Withholds } from '@yaks/model'
/**
 * `@yaks/platform/routes` — where a request is going, read from its hostname
 * and path and nothing else (D-32318 §Routing). The apex `yaks.app` is the
 * platform's own face; `<space>.yaks.app/<app>/…` is an app in a space. On
 * loopback, an explicit LOCAL_DEV=1 lets `x-yak-host` stand in for a hostname
 * a local test cannot send (fetch refuses a Host header). Deployed hosts
 * always ignore the header. Pure: only the configured host, no store.
 *
 * ```ts
 * import { route } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(route('ada.yaks.app', '/menu/soup'), {
 *   space: 'ada',
 *   app: 'menu',
 *   path: '/soup',
 * })
 * ```
 *
 * @module
 */
import type { LogoSize } from '@yaks/blob/space-logo'
import { live } from '@yaks/domains/sweep'
import { knocks } from '@yaks/git/address'
import { type Level, writes } from './access.ts'
import { apex, type Host, spaceHost, url } from './host.ts'
import {
  PLATFORM,
  PLATFORM_SPACE,
  REACH,
  RESERVED,
  ROOT,
  SLUG,
} from './names.ts'

/** A request before the router splits the hostname into an app path, in
 * the env `E` of whatever serves it. */
export type Arrived<E = unknown> = {
  env: E
  req: Request
  path: string
  space: string | null
}

/** A hostname's door, or null when the path belongs elsewhere. */
export type Door<E = unknown> = (
  at: Arrived<E>,
) => Promise<Response | null> | Response | null

// A person's spaces and account live at the apex rather than on any space's
// hostname, so no app sharing a space's origin can reach them (T-39354). A
// space's own address, `/<space>`, is its Dashboard (T-3702): its apps, what
// its agents did and its Updates. Its Operator is at `/<space>/operator`
// (D-473): a new chat, each conversation at `/<space>/operator/<id>`, its
// Updates at `/<space>/updates` and its Matches at `/<space>/matches`; the
// person's Updates from every space are `/updates`. Manage is the settings: a space's at `/manage/<space>/<page>`,
// and the person's own, wherever they are, at `/manage/account/<page>`
// (T-136122), which no space can be named (./names.ts `RESERVED` holds
// `account`).
export let MANAGE = '/manage'
/** A signed-out Dashboard HEAD from the deploy that just promoted this version. */
export let DASHBOARD_WARM_VERSION = 'x-yak-dashboard-warm-version'
/** Where a provider-started connection is attached to a space after sign-in. */
export let CONNECTION_INSTALL = '/connections/install'
/** The query naming a space's card of blockers
 * (@yaks/connections/blockers) opened, and the one naming one item in it. */
export let BLOCKERS = 'blockers'
export let BLOCKER = 'blocker'
/** The person's Updates from every space's Operator. */
export let UPDATES = '/updates'
/** A texted link's page approving one act the Operator was asked for by a
 * number alone (@yaks/operator/operator-approval-answer). */
export let APPROVE = '/approve'
export let ACCOUNT = 'account'
// The router, headings, sidebar and site search read the same page names.
let accountPages = {
  account: 'Your account',
  profile: 'Profile',
  friends: 'Friends',
  invite: 'Invite a friend',
  agents: 'Agents',
  shared: 'Shared with you',
  space: 'New space',
}
let talkPages = {
  dashboard: 'Dashboard',
  updates: 'Updates',
  tasks: 'Tasks',
  matches: 'Matches',
}
let spacePages = {
  apps: 'Apps',
  new: 'New app',
  operator: 'Operator settings',
  ...talkPages,
  people: 'People',
  connections: 'Connections',
  visits: 'Visits',
  selling: 'Selling',
  billing: 'Billing',
  domains: 'Domains',
  settings: 'Space settings',
  trash: 'Trash',
}

/** A page of one space's. */
export type SpaceView = keyof typeof spacePages | 'versions'
/** A page of the person's own, the same in every space. `space` makes one. */
export type AccountView = keyof typeof accountPages
export type ManageView = SpaceView | AccountView
/** A page of a space's Operator, at the space's own address. */
export type Talk = keyof typeof talkPages
let talks = (view: string): view is Talk => Object.hasOwn(talkPages, view)
/** A settings page: every page of a person's spaces but their Operator's
 * and an app's versions'. */
export type Setting = Exclude<ManageView, Talk | 'versions'>
/** Every page of a space but an app's versions'. */
export let SPACE_VIEWS = Object.keys(spacePages) as (keyof typeof spacePages)[]
/** Every page of the person's own. */
export let ACCOUNT_VIEWS = Object.keys(accountPages) as AccountView[]
export let viewTitles: Record<Exclude<ManageView, 'versions'>, string> = {
  ...accountPages,
  ...spacePages,
}

export let operatorOnly = (view: SpaceView): view is Talk | 'versions' =>
  talks(view) || view == 'versions'

/** What a space's page `view` is to someone of role `role` there, `reading`
 * it or pressing on it: drawn for them (`page`); sent on to the space's
 * Operator, where a member who may change a space they do not own goes from
 * any of its settings (`operator`); sent to the space's own address, which
 * brings a space in the trash back (`restore`); or nothing of theirs (null).
 * The Operator's own pages are open to everyone who may change a space out
 * of the trash, its tasks to every member, its settings to its owners. */
export let admits = (
  view: SpaceView,
  role: Level | null,
  { trashed, reading }: { trashed: boolean; reading: boolean },
): 'page' | 'operator' | 'restore' | null => {
  if (view == 'tasks') return role && !trashed ? 'page' : null
  let talk = view == 'operator' || operatorOnly(view)
  if (talk && writes(role) && !trashed) return 'page'
  if (role != 'owner') {
    return !talk && writes(role) && !trashed && reading ? 'operator' : null
  }
  return trashed ? 'restore' : talk ? null : 'page'
}

export let accountView = (view: ManageView): view is AccountView =>
  (ACCOUNT_VIEWS as string[]).includes(view)
// The pages before the space moved into the path, `/manage/<page>` with
// `?space=` or none for the person's own, and what each is now: letters
// already sent carry them.
let LEGACY: Record<string, Exclude<ManageView, 'versions'>> = {
  ...Object.fromEntries(SPACE_VIEWS.map((v) => [v, v])),
  connect: 'agents',
}
/** Whether a space named `slug` stands at the apex's root, `/<slug>`: every
 * space but one holding a name the apex keeps for itself (./names.ts
 * `RESERVED`, `ROOT`), whose Operator stays at `/manage/<slug>`.
 *
 * ```ts
 * import { rooted } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals([rooted('ada'), rooted('admin'), rooted('gallery')], [true, false, false])
 * ```
 */
export let rooted = (slug: string): boolean =>
  SLUG.test(slug) && !RESERVED.has(slug) && !ROOT.has(slug)
// Where a space's pages stand: its own address, else its old one under
// Manage.
let home = (space: string): string =>
  rooted(space) ? `/${space}` : `${MANAGE}/${encodeURIComponent(space)}`
/** A space's Dashboard: its own address, else under Manage, where the
 * space's bare address is still its Operator.
 *
 * ```ts
 * import { dashboardPath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(dashboardPath('ada'), '/ada')
 * assertEquals(dashboardPath('yak'), '/manage/yak/dashboard')
 * ```
 */
export let dashboardPath = (space: string): string =>
  rooted(space) ? home(space) : `${home(space)}/dashboard`
// The segment of a space's address an app's window stands under.
let WINDOW = 'app'
/** An app of a space alone in the window, at the space's own address on the
 * platform: `path` is where the app answers on the space's host (`''` for
 * the space's home app). A home-screen yaks.app opens its apps here, as one
 * opened anywhere else would leave its window. Null for a space whose pages
 * stand under Manage.
 *
 * ```ts
 * import { windowPath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(windowPath('ada', 'roster/'), '/ada/app/roster/')
 * assertEquals(windowPath('ada', ''), '/ada/app/')
 * assertEquals(windowPath('yak', 'roster/'), null)
 * ```
 */
export let windowPath = (space: string, path: string): string | null =>
  rooted(space) ? `${home(space)}/${WINDOW}/${path}` : null
/** Under which the whole of a text that went cut to fit is read. */
export let WHOLE = '/text/'
/** Where the whole of the text `eid` of a space's Operator is read, its id
 * said in 22 characters to keep the link short.
 *
 * ```ts
 * import { wholed, wholePath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let eid = '0b5e6a52-3c1d-4f2e-9a8b-7c6d5e4f3a2b'
 * assertEquals(wholePath('ada', eid), '/text/ada/C15qUjwdTy6ai3xtXk86Kw')
 * assertEquals(wholed(wholePath('ada', eid)), { space: 'ada', eid })
 * assertEquals(wholed('/text/operator/' + eid), null)
 * ```
 */
export let wholePath = (space: string, eid: string): string => {
  let bytes = eid.replaceAll('-', '').match(/../g)!.map((h) => parseInt(h, 16))
  let id = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  return `${WHOLE}${space}/${id}`
}
/** The text a `wholePath` names, or null for any other path. */
export let wholed = (path: string): { space: string; eid: string } | null => {
  let [, space, id] = path.match(/^\/text\/([a-z0-9-]+)\/([\w-]{22})$/) ?? []
  if (!id) return null
  let hex = [...atob(id.replaceAll('-', '+').replaceAll('_', '/'))]
    .map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
  let eid = hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
  return { space, eid }
}
/** A page of a space's Operator: its Dashboard, Updates or Matches. Without
 * a space, Updates from every space the person talks to.
 *
 * ```ts
 * import { talkPath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(talkPath('updates', 'ada'), '/ada/updates')
 * assertEquals(talkPath('updates'), '/updates')
 * assertEquals(talkPath('matches', 'yak'), '/manage/yak/matches')
 * assertEquals(talkPath('dashboard', 'ada'), '/ada')
 * ```
 */
export let talkPath = (view: Talk, space?: string): string =>
  !space
    ? UPDATES
    : view == 'dashboard'
    ? dashboardPath(space)
    : `${home(space)}/${view}`

/** The detail page an entity link can open over its current page. */
export let taskEntityPath = (space: string, eid: string): string =>
  `${talkPath('tasks', space)}?${new URLSearchParams({ item: eid })}`
/** A settings page's path. A space's page without a space names the one the
 * person opens first, whichever that is when they follow it. */
export let managePath = (
  view: Setting,
  space?: string,
): string =>
  view == ACCOUNT
    ? `${MANAGE}/${ACCOUNT}`
    : accountView(view)
    ? `${MANAGE}/${ACCOUNT}/${view}`
    : space
    ? `${MANAGE}/${encodeURIComponent(space)}/${view}`
    : `${MANAGE}/${view}`

/** The fund settings section of a space's Selling page. */
export let donationPath = (space: string, app?: string): string =>
  managePath('selling', space) +
  (app ? `?donations=${encodeURIComponent(app)}` : '') + '#donation-funds'

/** Open a chat account's OAuth confirmation from Profile. */
export let accountLink = (
  home: string,
  integration: string,
  space?: string,
): URL => {
  let link = new URL(managePath('profile'), home)
  link.searchParams.set('link', integration)
  if (space) link.searchParams.set('back', space)
  return link
}
/** Where a form lands back: the page under /manage or of a space's Operator
 * it names, at the apex, else `fallback`; a form never sends the person off
 * yaks.app. */
export let backTo = (env: Host, back: string, fallback: string): string => {
  let apex = new URL(url(env))
  let to = new URL(back || fallback, apex)
  return to.origin == apex.origin &&
      (to.pathname == MANAGE || to.pathname == CONNECTION_INSTALL ||
        to.pathname.startsWith(`${MANAGE}/`) ||
        !!spaced(to.pathname))
    ? to.href
    : new URL(fallback, apex).href
}
// What a conversation opens by: a task's or a request's eid, or `new`.
let OPEN = /^(new|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
/** An Operator conversation's own page, the chat app (operator-page.ts
 * `chatPage`): one opened by its task or request, or a new one, which is the
 * Operator's own address. Its other conversations are under it, so `open`
 * empty is the prefix they share.
 *
 * ```ts
 * import { chatPath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let id = '0b5e6a52-3c1d-4f2e-9a8b-7c6d5e4f3a2b'
 * assertEquals(chatPath('ada'), '/ada/operator')
 * assertEquals(chatPath('ada', id), `/ada/operator/${id}`)
 * assertEquals(chatPath('ada', ''), '/ada/operator/')
 * assertEquals(chatPath('yak'), '/manage/yak')
 * assertEquals(chatPath('yak', id), `/manage/yak/operator/${id}`)
 * ```
 */
export let chatPath = (space: string, open = 'new'): string =>
  rooted(space)
    ? `/${space}/operator${open == 'new' ? '' : `/${open}`}`
    : open == 'new'
    ? home(space)
    : `${managePath('operator', space)}/${open}`
/** Whether a deployment draws the page `view` (`Host.pages`), so a link to it
 * leads somewhere.
 *
 * ```ts
 * import { serves } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(serves({}, 'people'), true)
 * assertEquals(serves({ pages: ['tasks'] }, 'people'), false)
 * ```
 */
export let serves = (env: Host, view: ManageView): boolean =>
  !env.pages || env.pages.includes(view)

/** Whether a deployment keeps one space and makes no other: a server of a
 * person's own. */
export let single = (env: Host): boolean => !serves(env, 'space')

/** Where a space opens: its Dashboard, or its Operator's conversation where
 * the deployment draws none.
 *
 * ```ts
 * import { homePath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(homePath({}, 'ada'), '/ada')
 * assertEquals(homePath({ pages: [] }, 'ada'), '/ada/operator')
 * ```
 */
export let homePath = (env: Host, space: string): string =>
  serves(env, 'dashboard') ? dashboardPath(space) : chatPath(space)

// A version's own page, under its space's: `versions/<app>/<version>`.
let VERSIONS = 'versions'
let shipped = (space: string, [app, n]: string[]) =>
  SLUG.test(app) && /^[1-9][0-9]*$/.test(n)
    ? { space, view: 'versions' as const, version: { app, version: +n } }
    : null
/** A version of an app's own page (@yaks/operator/version-page): what it
 * changed, as its release says, and the way to it as it shipped.
 *
 * ```ts
 * import { versionPath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(versionPath('ada', 'roster', 4), '/ada/versions/roster/4')
 * assertEquals(versionPath('yak', 'roster', 4), '/manage/yak/versions/roster/4')
 * ```
 */
export let versionPath = (space: string, app: string, version: number) =>
  `${home(space)}/${VERSIONS}/${app}/${version}`
/** Where a space's logo is drawn from, or none where it has none: its bytes'
 * own address, so the address changes with the picture and nothing is ever
 * shown stale.
 *
 * ```ts
 * import { logoPath } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let sha = 'a'.repeat(64)
 * assertEquals(logoPath({ slug: 'ada', logo: { sha } }), `/manage/ada/logo/${sha}?size=avatar`)
 * assertEquals(logoPath({ slug: 'ada', logo: null }), undefined)
 * ```
 */
export let logoPath = (
  space: { slug: string; logo?: { sha: string } | null },
  size: LogoSize = 'avatar',
): string | undefined =>
  space.logo
    ? `${MANAGE}/${
      encodeURIComponent(space.slug)
    }/logo/${space.logo.sha}?size=${size}`
    : undefined
/** Where Settings' Logo form sends a picture: Settings with `?logo`, so the
 * page's Save, which also posts a multipart form there, is not read as one.
 *
 * ```ts
 * import { logoUpload } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(logoUpload('ada'), '/manage/ada/settings?logo')
 * ```
 */
export let logoUpload = (space: string): string =>
  `${managePath('settings', space)}?logo`
/** What draws an app's home-screen icon: its release, the space's logo and
 * the artwork drawn for an app that has no icon of its own.
 *
 * ```ts
 * import { iconVersion } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let id = '0b6b4f8c-fdcc-4a38-bcbd-15bad97cee69'
 * assertEquals(
 *   iconVersion({ source: `ada/.releases/7/${id}` }, { logo: null }),
 *   `${id}.`,
 * )
 * ```
 */
export let iconVersion = (
  app: { source?: string | null; generatedIcon?: string },
  space: { logo?: { sha: string } | null },
  art?: string,
): string =>
  `${art ?? releaseId(app.source) ?? app.source ?? ''}.${
    space.logo?.sha.slice(0, 12) ?? ''
  }${app.generatedIcon ? `.${app.generatedIcon.slice(0, 12)}` : ''}`

/** The platform's empty response that starts an app ahead of navigation. */
export let APP_WARM = '/_web/warm'

/** The warm door under the app mount `at`. */
export let appWarmAt = (at: string): string => at.replace(/\/$/, '') + APP_WARM

/** An app's icon below its address `at` (ending in a slash), named by what
 * draws it (`iconVersion`), so a browser keeps it until a release or the
 * logo changes it (workers/yak apps.ts `caching`).
 *
 * ```ts
 * import { iconAt } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   iconAt('https://ada.yaks.app/box/', { source: 'abc' }, { logo: null }),
 *   'https://ada.yaks.app/box/icon.png?v=abc.',
 * )
 * ```
 */
export let iconAt = (
  at: string,
  app: { source?: string | null; generatedIcon?: string },
  space: { logo?: { sha: string } | null },
  art?: string,
): string =>
  `${at}icon.png?v=${encodeURIComponent(iconVersion(app, space, art))}`

/** The app fields needed to address its display icon. */
export type MarkedApp = {
  eid: string
  slug: string
  title: string
  source?: string | null
  generatedIcon?: string
}

/** The release and the platform artwork it can show. An app with no source
 * is named the same whether its row says `null` or, as the graph keeps a
 * null, nothing: the page graph's copy of a row draws the address the
 * server drew, and the browser keeps one image.
 *
 * ```ts
 * import { markVersion } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let app = { eid: 'e1', slug: 'box', title: 'Box' }
 * assertEquals(markVersion({ ...app, source: null }), markVersion(app))
 * ```
 */
export let markVersion = (
  { eid, slug, title, source, generatedIcon }: MarkedApp,
): string | null => {
  let release = releaseId(source)
  return release || source == null
    ? `3.${release ?? ''}.${eid}.${generatedIcon ?? letter(title || slug)}`
    : null
}

/** The icon in an app list. */
export let appMark = (at: string, app: MarkedApp): string => {
  let version = markVersion(app)
  return `${at}/icon.png?display${
    version ? `&v=${encodeURIComponent(version)}` : ''
  }`
}

/** An app list's image and the mark it can paint before the image arrives:
 * the app's monogram (@yaks/dashboard/monogram), drawn by the stylesheet from
 * its letter and colour, so a list of many apps carries a few bytes for each
 * rather than a picture. An image a list shows on its first screen is
 * `eager`: one the browser holds paints with the page, where a lazy one waits
 * a frame for its place in view and the mark shows meanwhile. The rest stay
 * lazy.
 *
 * ```ts
 * import { appMarkImage, fill } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let { backdrop } = appMarkImage('https://ada.yaks.app/box', {
 *   eid: 'e1',
 *   slug: 'box',
 *   title: 'recipe box',
 * })
 * assertEquals(backdrop, {
 *   'data-app-mark': 'R',
 *   'data-owns': 'data-app-mark-ready',
 *   style: { '--app-mark': fill('e1') },
 * })
 * ```
 */
export let appMarkImage = (at: string, app: MarkedApp, eager = false): {
  backdrop: {
    'data-app-mark': string
    'data-owns': string
    style: { '--app-mark': string }
  }
  image: {
    src: string
    alt: string
    loading: 'lazy' | 'eager'
    class: string
    'data-app-mark-image': string
  }
} => ({
  backdrop: {
    'data-app-mark': letter(app.title || app.slug),
    // Whether its image can be shown is the page's script's to say
    // (@yaks/ux/image-fallback), through every swap (@yaks/ui/navigate
    // `OWNS`).
    'data-owns': 'data-app-mark-ready',
    style: { '--app-mark': fill(app.eid) },
  },
  image: {
    src: appMark(at, app),
    alt: '',
    loading: eager ? 'eager' : 'lazy',
    class: 'AppMark_Image',
    'data-app-mark-image': '',
  },
})

/** Where the gallery serves pictures whose visibility follows an app. */
export let PICTURES = '/gallery/image/'

/** Where the connections page serves the logos it does not keep as SVG
 * (connection-catalog.ts `logoDoor`), by the integration's name. */
export let LOGOS = '/connections/logo/'
export let STORED_LOGOS: string = `${LOGOS}file/`
export let ICON_LIMIT = 1024 * 1024
/** Where an integration's logo is drawn from, read from its row: its own
 * SVG as a `data:` address, else the logo door for a row that names its
 * logo's address (`image`), made absolute on the apex, or none where it has
 * neither (@yaks/ui `Logo` then draws a neutral mark).
 *
 * ```ts
 * import { integrationLogo } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let env = { APEX: 'yaks.test' }
 * assertEquals(
 *   integrationLogo({ name: 'gmail', image: 'https://x.test/g.svg' }, env),
 *   'https://yaks.test/connections/logo/gmail',
 * )
 * assertEquals(integrationLogo({ name: 'x', logo: '<svg/>' }), 'data:image/svg+xml,%3Csvg%2F%3E')
 * assertEquals(integrationLogo({ name: 'mine' }), undefined)
 * ```
 */
export let integrationLogo = (
  i: { name: string; logo?: string; image?: string },
  env: Host = {},
): string | undefined =>
  i.logo ? `data:image/svg+xml,${encodeURIComponent(i.logo)}` : i.image
    ? url(
      env,
      SHA.test(i.image)
        ? STORED_LOGOS + i.image
        : `${LOGOS}${encodeURIComponent(i.name)}`,
    )
    : undefined
let SHA = /^[0-9a-f]{64}$/
/** The name a web manifest answers at, under an app's mount or a space's
 * Operator. */
export const MANIFEST = 'manifest.webmanifest'
/** What a space's own address installs from, where its Dashboard is its root
 * (@yaks/serving/ladder). */
export const SPACE_MANIFEST = '/_yaks/' + MANIFEST
/** The Operator's public icon. */
export let OPERATOR_ICON = '/connector-512.png'
/** What a space's Operator page installs from (operator-page.ts
 * `installing`). */
export let manifestPath = (space: string) =>
  `${MANAGE}/${encodeURIComponent(space)}/${MANIFEST}`
// Where each published app's own page lives (@yaks/gallery/app-page): one
// address per platform-wide name, listed or not.
export let PAGE = '/apps/'
/** A published app's own page on the platform. */
/// pageAt('recipes') -> 'https://yaks.app/apps/recipes'
export let pageAt = (name: string, env: Host = {}): string =>
  url(env, `${PAGE}${encodeURIComponent(name)}`)

// Where each listed skill's own page lives (@yaks/gallery/skill-page).
export let SKILLS = '/skills/'
/** A published skill's own page on the platform. */
/// skillPageAt('pitching') -> 'https://yaks.app/skills/pitching'
export let skillPageAt = (name: string, env: Host = {}): string =>
  url(env, `${SKILLS}${encodeURIComponent(name)}`)

// Where the page of a space that shares anything in public lives
// (@yaks/gallery/publisher-page): one address per space slug.
export let PUBLISHER = '/spaces/'
/** The page of a space that shares anything in public. */
/// publisherAt('ada') -> 'https://yaks.app/spaces/ada'
export let publisherAt = (slug: string, env: Host = {}): string =>
  url(env, `${PUBLISHER}${encodeURIComponent(slug)}`)

/** The doors of a space's Operator store, as @yaks/api names them, under its
 * Operator's own path: `/manage/<space>/operator/query`.
 *
 * ```ts
 * import { managed } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(managed('/manage/ada/operator/ws'), {
 *   space: 'ada',
 *   view: 'operator',
 *   door: 'ws',
 * })
 * ```
 */
export type StoreDoor = 'apply' | 'query' | 'ws'
let STORE_DOORS: string[] = ['apply', 'query', 'ws'] satisfies StoreDoor[]
/** What an address of a person's spaces asks for: an account page, the
 * person's Updates from every space's Operator (`updates`), a space's page (a
 * new chat with its Operator when none is named), a door of its Operator's
 * store, its logo's bytes, an address from before T-136122 (`legacy`), or one
 * whose page has moved (`moved`, D-473), each to be sent on. Null is no page.
 */
export type Managed =
  | { account: AccountView }
  | { updates: true }
  | {
    space: string
    view: SpaceView
    open?: string
    door?: StoreDoor
    logo?: string
    manifest?: true
    version?: { app: string; version: number }
  }
  | { legacy: Exclude<ManageView, 'versions'> }
  | { first: true }
  | { moved: string }
  | { window: { space: string; path: string } }
// A page of a space's Operator under Manage, where it was before D-473: sent
// on to the space's own address, unless the space holds a name the apex keeps
// (`rooted`), whose Operator is still served there.
let talked = (space: string, view: 'operator' | Talk, open = 'new') =>
  !rooted(space) ? { space, view, ...view == 'operator' ? { open } : {} } : {
    moved: view == 'operator' ? chatPath(space, open) : talkPath(view, space),
  }
/** What a path under `/manage` asks for (`Managed`), or null where it is not
 * one. */
export let managed = (path: string): Managed | null => {
  if (!(path == MANAGE || path.startsWith(`${MANAGE}/`))) return null
  let [one, two, ...rest] = path.slice(MANAGE.length).split('/')
    .filter(Boolean)
  // An Operator conversation, on a page of its own (`chatPath`), or a door
  // of its store.
  if (two == 'operator' && rest.length == 1 && SLUG.test(one)) {
    if (STORE_DOORS.includes(rest[0])) {
      return { space: one, view: 'operator', door: rest[0] as StoreDoor }
    }
    return OPEN.test(rest[0]) ? talked(one, 'operator', rest[0]) : null
  }
  if (two == VERSIONS && rest.length == 2 && SLUG.test(one)) {
    let at = shipped(one, rest)
    return at && rooted(one)
      ? { moved: versionPath(one, at.version.app, at.version.version) }
      : at
  }
  if (two == MANIFEST && !rest.length && SLUG.test(one)) {
    return { space: one, view: 'operator', manifest: true }
  }
  if (two == 'logo' && rest.length == 1 && SLUG.test(one)) {
    return SHA.test(rest[0])
      ? { space: one, view: 'settings', logo: rest[0] }
      : null
  }
  if (rest.length) return null
  if (!one) return { first: true }
  if (one == ACCOUNT) {
    return !two
      ? { account: 'account' }
      : (ACCOUNT_VIEWS as string[]).includes(two)
      ? { account: two as AccountView }
      : null
  }
  if (one == 'updates' && !two) return { moved: UPDATES }
  if (!two) {
    return Object.hasOwn(LEGACY, one)
      ? { legacy: LEGACY[one] }
      : SLUG.test(one)
      ? talked(one, 'operator')
      : null
  }
  if (!SLUG.test(one) || !(SPACE_VIEWS as string[]).includes(two)) return null
  return talks(two) ? talked(one, two) : { space: one, view: two as SpaceView }
}
/** What an address at the apex's root asks for: the person's Updates from
 * every space (`/updates`), or a page of a space at the space's own address
 * (`rooted`): its Dashboard, its Operator's chat or another page of its
 * Operator, or one of its apps alone in the window; or null where it is
 * none. A conversation's address from before
 * the chat moved under `/operator` is sent on to where it is now, and the
 * platform's own space, whose name the apex keeps, on to Manage.
 *
 * ```ts
 * import { spaced } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let id = '0b5e6a52-3c1d-4f2e-9a8b-7c6d5e4f3a2b'
 * assertEquals(spaced('/ada'), { space: 'ada', view: 'dashboard' })
 * assertEquals(spaced('/ada/operator'), { space: 'ada', view: 'operator', open: 'new' })
 * assertEquals(spaced(`/ada/operator/${id}`), { space: 'ada', view: 'operator', open: id })
 * assertEquals(spaced(`/ada/${id}`), { moved: `/ada/operator/${id}` })
 * assertEquals(spaced('/ada/updates'), { space: 'ada', view: 'updates' })
 * assertEquals(spaced('/ada/versions/roster/4'), {
 *   space: 'ada',
 *   view: 'versions',
 *   version: { app: 'roster', version: 4 },
 * })
 * assertEquals(spaced('/ada/dashboard'), { moved: '/ada' })
 * assertEquals(spaced('/ada/app/roster/'), {
 *   window: { space: 'ada', path: 'roster/' },
 * })
 * assertEquals(spaced('/pricing'), null)
 * assertEquals(spaced('/yak/tasks'), { moved: '/manage/yak/tasks' })
 * ```
 */
export let spaced = (path: string): Managed | null => {
  if (path == UPDATES) return { updates: true }
  let [, one, two, ...rest] = path.split('/')
  if (one == PLATFORM_SPACE) {
    let moved = [MANAGE, one, two || 'dashboard', ...rest].join('/')
    return managed(moved) && { moved }
  }
  if (!rooted(one)) return null
  if (two == 'operator' && rest.length < 2) {
    let open = rest[0] ?? 'new'
    return OPEN.test(open) ? { space: one, view: 'operator', open } : null
  }
  if (two == VERSIONS && rest.length == 2) return shipped(one, rest)
  if (two == WINDOW) return { window: { space: one, path: rest.join('/') } }
  if (rest.length) return null
  if (two == null) return { space: one, view: 'dashboard' }
  if (two == 'dashboard') return { moved: dashboardPath(one) }
  if (talks(two)) return { space: one, view: two }
  return OPEN.test(two) ? { moved: chatPath(one, two) } : null
}
/** The query naming one of a conversation's files at its page's address
 * (`?attachment=<message>&file=<i>`): the file, never the page. */
export let ATTACHMENT = 'attachment'
/** Whether `address` (a path, with its query or not, or a whole URL) is a
 * page a signed-in person opens in the frame: a space's page, every space's
 * Updates, a settings page, or an address moved to one; never a store's
 * door, a logo, a manifest, a conversation's file or an app's window.
 *
 * ```ts
 * import { framed } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(framed('/ada/updates'), true)
 * assertEquals(framed('/manage/account/friends'), true)
 * assertEquals(framed('https://yaks.app/ada/operator?talk=1'), true)
 * assertEquals(framed('/manage/ada/logo/' + 'a'.repeat(64)), false)
 * assertEquals(framed('/ada/operator?attachment=a&file=0'), false)
 * assertEquals(framed('/pricing'), false)
 * ```
 */
export let framed = (address: string): boolean => {
  let url = new URL(address, 'https://yaks.app')
  if (url.searchParams.has(ATTACHMENT)) return false
  let at = managed(url.pathname) ?? spaced(url.pathname)
  return !!at && !('window' in at || 'door' in at && at.door ||
    'logo' in at && at.logo || 'manifest' in at && at.manifest)
}
/** Where an address that names no space (`/manage`, or one from before the
 * space was in the path) is now, for `space`: a page names its own, and none
 * is the space's Dashboard. */
export let landing = (
  at: { first: true } | { legacy: Exclude<ManageView, 'versions'> },
  space: string,
): string =>
  'first' in at
    ? dashboardPath(space)
    : talks(at.legacy)
    ? talkPath(at.legacy, space)
    : managePath(at.legacy, space)
/** The path an address from before the dashboard named its space in the path
 * (`/_yaks/<page>`, `/manage/<page>`) stands for in `space`, or null. */
export let movedFor = (path: string, space: string): string | null => {
  let at = managed(path)
  if (at && 'moved' in at && at.moved == UPDATES) {
    return talkPath('updates', space)
  }
  return at && ('first' in at || 'legacy' in at) ? landing(at, space) : null
}
/** The same page of a space's at another name, where a rename moved it. */
export let renamed = (
  at: {
    view: SpaceView
    open?: string
    version?: { app: string; version: number }
  },
  slug: string,
): string =>
  at.open
    ? chatPath(slug, at.open)
    : at.view == 'versions'
    ? at.version
      ? versionPath(slug, at.version.app, at.version.version)
      : dashboardPath(slug)
    : talks(at.view)
    ? talkPath(at.view, slug)
    : managePath(at.view, slug)
/** One space's settings page, as an address to put in a letter or an
 * answer. */
export let manageAt = (
  space: string,
  view: Setting,
  env: Host = {},
): string => url(env, managePath(view, space))
/** A connections page's address, still naming the testing integrations it
 * was opened for (connection-signin.ts `enabled`), so its forms and a sign-in begun
 * there come back to the page as it was. */
export let enabling = (to: string, enable: string[] = []): string => {
  if (!enable.length) return to
  let [path, hash] = to.split('#')
  return `${path}${path.includes('?') ? '&' : '?'}enable=${
    enable.map(encodeURIComponent).join(',')
  }${hash == null ? '' : `#${hash}`}`
}

// The path the platform keeps on every space's hostname, outside the
// app-slug namespace: a service's webhooks arrive under it (connections.ts
// `HOOKS`), and the dashboard's addresses from when it lived there move to
// the apex.
export let OURS = '/_yaks'

/** The generated style guide's own sheet and specimens (app-style-guide.ts),
 * the same address on every app origin. No app page is given them. */
export let APP_GUIDE_CSS = '/_app-guide.css'
export let APP_SPECIMENS_JS = '/_app-specimens.js'

/** The kit's controls at the address apps linked them by before
 * `@yaks/ui/stock` (@yaks/ui `appControlsStylesheet`).
 * Kept versions and published releases still link it, and are never rewritten,
 * so it keeps answering. No page is given it. */
export let APP_CONTROLS_CSS = '/_app-controls.css'

export let APP_GUIDE_ASSETS = [
  APP_GUIDE_CSS,
  APP_SPECIMENS_JS,
  APP_CONTROLS_CSS,
]

/** A read of a style guide asset at its shared address. */
export let appGuideRead = (method: string, path: string): boolean =>
  (method == 'GET' || method == 'HEAD') && APP_GUIDE_ASSETS.includes(path)

/** A read of an app's style guide. */
export let styleGuideRead = (method: string, path: string): boolean =>
  (method == 'GET' || method == 'HEAD') &&
  ['/style-guide', '/style-guide/', '/style-guide.html'].includes(path)

/** The platform admin's directory, on the platform's own host (@yaks/admin/admin-door). */
export let ADMIN = '/admin'
export let ADMIN_CONNECTIONS = `${ADMIN}/connections`
export let adminConnectionsPath = (space: string, person: string) =>
  `${ADMIN_CONNECTIONS}?${new URLSearchParams({ space, person })}`

export let adminPath = (path: string): boolean =>
  path == ADMIN || path.startsWith(ADMIN + '/')

/** Where an owner of the platform checks a speech session's setup
 * (speech-setup.ts). */
export let SPEECH_SETUP = '/api/speech-setup'

export let BROWSE = '/api/browse'
export let ADMIN_BROWSE = `${BROWSE}/admin`

export let adminPage = (href: unknown, env: Host = {}): boolean => {
  if (typeof href != 'string') return false
  let url = parseUrl(href)
  return !!url && url.origin == `https://${apex(env)}` &&
    !url.username && !url.password &&
    adminPath(url.pathname)
}

/** Where signing out is posted (workers/yak identity.ts). */
export let LOGOUT = '/logout'

// Passkeys (@yaks/identity/passkeys): where one signs somebody in, where a sign-in's
// options are asked for, where a new one is handed back and its options
// asked for, and where one is removed.
export let PASSKEY = '/login/passkey'
export let PASSKEY_OPTIONS = '/login/passkey/options'
export let PASSKEY_ADD = '/login/passkey/add'
export let PASSKEY_ADD_OPTIONS = '/login/passkey/add/options'
export let PASSKEY_REMOVE = '/login/passkey/remove'
/** Where a link puts a removed sign-in address back. */
export let SIGNIN_ADDRESS = '/login/address'
/** Where a signed-in person takes a sign-in address off their account. */
export let SIGNIN_ADDRESS_REMOVE = '/login/address/remove'

// What the plans cost, as a page (site/pricing.tsx, D-32751). It lives here
// — beside the platform's own name, in the module with no dependencies —
// because both halves of the paid tier need it and they must not import each
// other: plan-billing.ts writes the plan, usage.ts says where a space stands
// against its ceilings, and unseen.ts already joins them.
//
// It is the one address the agent surface may give (C-33033 on D-32751):
// OpenAI's app-directory policy forbids a plugin selling a subscription and
// allows explaining that a feature needs a plan and linking to a page that
// describes the plans. So a tool answer may name this and never a checkout
// link — checkout is the signed-in web page's, and email's.
export let PRICING: string = url({}, '/pricing')

/** Signed-in plan settings; login preserves this destination. Never checkout. */
export let planSettings = (slug: string, env: Host = {}): string =>
  manageAt(slug, 'billing', env)

// One MCP resource, requiring sign-in by default. The explicit required URL
// remains for existing connectors; mixed auth is opt-in at `?auth=mixed`.
export let MCP: string = url({}, '/mcp')
export let MCP_ASK = `${MCP}?auth=required`

// Where signing in happens — one email address and a six-digit code, and the
// same line for somebody who has never been here (signin.ts). It is here
// beside the other two for the same reason: everything that says it must say
// the same string, and the tools that name it in a refusal (tools.ts, anon.ts)
// cannot import workers/yak identity.ts, which re-exports it, without dragging the
// runtime's own modules into a Deno test.
export let SIGN_IN: string = url({}, '/login')

/** Where someone who has not signed in is sent: the login page, already
 * carrying the page to hand them back to (T-32593). Whether that address is
 * one to follow is the login door's to decide. */
export let signInAt = (page: string, env: Host): string => {
  let to = new URL(`https://${apex(env)}/login`)
  to.searchParams.set('return', page)
  return to.href
}

/** An app's own sign-in page, under its address (@yaks/identity/signin-page). */
export let SIGNIN_PAGE = '/_yaks/signin'

/** Where signing in on `page` may hand a person back to: `to` where it is
 * another address on the page's own origin, else null.
 *
 * ```ts
 * import { returnOn } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let page = new URL('https://her.com/_yaks/signin')
 * assertEquals(returnOn(page, '/soup?x=1'), 'https://her.com/soup?x=1')
 * assertEquals(returnOn(page, 'https://other.com/soup'), null)
 * assertEquals(returnOn(page, '//other.com/soup'), null)
 * assertEquals(returnOn(page, 'https://her.com/_yaks/signin?t=1'), null)
 * ```
 */
export let returnOn = (
  page: URL,
  to: string | null | undefined,
): string | null => {
  let url = to ? parseUrl(to, page) : null
  return url && url.origin == page.origin && url.pathname != page.pathname
    ? url.href
    : null
}

/** Where someone who has not signed in to an app is sent: the sign-in page
 * under the app's address `root` (`shownRoot`), holding where to hand them
 * back (`from`). An app page of the apex's own is yaks.app's, so it goes to
 * yaks.app's sign-in.
 *
 * ```ts
 * import { signInAppAt } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   signInAppAt(new URL('https://her.com/'), {}, 'https://her.com/soup'),
 *   'https://her.com/_yaks/signin?return=https%3A%2F%2Fher.com%2Fsoup',
 * )
 * assertEquals(
 *   signInAppAt(new URL('https://yaks.app/'), {}, 'https://yaks.app/docs'),
 *   'https://yaks.app/login?return=https%3A%2F%2Fyaks.app%2Fdocs',
 * )
 * ```
 */
export let signInAppAt = (root: URL, env: Host, from: string): string => {
  if (root.hostname == apex(env)) return signInAt(from, env)
  let page = new URL(SIGNIN_PAGE.slice(1), root)
  let back = returnOn(page, from)
  if (back) page.searchParams.set('return', back)
  return page.href
}

/** Send a signed-out visitor to sign-in with the requested platform page. */
export let signInReturn = (req: Request, env: Host): Response => {
  let { pathname, search } = new URL(req.url)
  return new Response(null, {
    status: 303,
    headers: { location: signInAt(url(env, pathname + search), env) },
  })
}
/** Where the home page's box posts (@yaks/directory/newcomer). */
export let START: string = '/start'

/** The query word that opens a space's conversation in a frame on one of the
 * platform's own pages (@yaks/operator/panel-door), and the frame's address
 * for the space at `slug`. */
export let PANEL_HOME: string = 'home'
export let homePanel = (slug: string): string =>
  `/_operator-panel?${new URLSearchParams({ [PANEL_HOME]: slug })}`

/** The section of the home page each feature of its story is under, in the
 * order it tells them: what the page draws (@yaks/site/home) and an
 * interaction report names (interaction.ts). */
export const ANCHORS = {
  build: 'hello',
  change: 'how',
  connect: 'integrations',
  email: 'work',
  sell: 'payments',
  helper: 'helpers',
  team: 'people',
  domain: 'domains',
  play: 'play',
  code: 'code',
} as const

/** Where a paid plan's Get Started sends a stranger (@yaks/site
 * pages/home.tsx, pages/pricing.tsx): signing in, then the Billing page of the space they open
 * first, whose plan card is the button that buys the plan. Not the connector
 * page, where the card waits closed below the setup. */
export let GET_PLAN = `/login?return=${
  encodeURIComponent(managePath('billing'))
}`
/** The page that installs a published app by its name (install.ts). Here
 * beside the sign-in address, since a visitor's bar (@yaks/visits/visits) sends a
 * stranger through the one to the other. */
export let INSTALL = '/install'
/** The page installing `name`, or, `back`, where it sends a stranger who
 * pressed its button back to once signed in: the same page, marked so the
 * funnel counts one who came back apart (install.ts). */
export let installAt = (name: string, back = false): string =>
  `${INSTALL}?name=${encodeURIComponent(name)}${back ? '&from=sign-in' : ''}`
/** Whether an install page's address is one a stranger came back to from
 * signing in (`installAt`). */
export let isBack = (url: URL): boolean =>
  url.searchParams.get('from') == 'sign-in'

export let says = (env: Host = {}): string =>
  `sign in at ${url(env, '/login')} to reach your apps from here`

// And the sentence every refusal says about it: what a person's agent reads
// when it asked for something nobody signed in may have. It lives here beside
// the address rather than at one of the doors, because three of them say it —
// the 401 and its challenge (workers/yak identity.ts), and the tools a stranger is shown
// but may not call (anon.ts `barred`).
export let SAYS: string = says()

// And what an agent's connector form asks for when it will not go and find it
// (T-34414): the authorization server's own addresses and the one scope.
// workers/yak identity.ts configures the provider with these, so they are the same strings
// the two `/.well-known` documents serve, and the connect page types them out
// for a person whose form has empty boxes. Paths, not absolute URLs, because
// the provider matches an endpoint by hostname and path and the probe kernel
// is not at this hostname; the page absolutes them against PLATFORM.
export let OAUTH = {
  authorize: '/oauth/authorize',
  token: '/oauth/token',
  register: '/oauth/register',
  scope: 'graph',
}

// The Cloudflare for SaaS fallback origin (T-33036): the name a customer's
// own hostname is CNAME'd to, and the one place that name is written — the
// attach flow and the guide both read it here.
//
// Two labels deep on purpose. `route()` below reads everything before
// `.yaks.app` as a space slug, and `SLUG` admits no dot, so `x.y.yaks.app` is
// already outside the space namespace and no person can ever claim the space
// that would shadow our own origin. A one-label name (`origin.yaks.app`)
// would have needed a reserved-word list to hold that line, and a list is a
// thing to forget; the namespace's own shape does not forget.
//
// This is also the reason a domain mid-provisioning reaches the Worker at
// all instead of timing out (T-33036): the CNAME above and the `*/*` route
// mean traffic for any custom hostname on this zone arrives here, active or
// not — a visitor of a domain whose DNS, validation or certificate step has
// not finished yet used to get a raw 522 with nothing between them and it.
// @yaks/serving/hostnames `settling` is the branded page that answers there now.
export let ORIGIN = `origin.saas.${PLATFORM}`

// Where the app serving this request is mounted for the browser that asked:
// the prefix its pages resolve relative URLs against, and the address its own
// `/<app>/` would forward to. `/<app>/` normally, and `/` when a custom
// domain carried the request here — there the app is the domain's root
// (`aim`), even though the address the platform routes on names
// the app's prefix. The router sets this header on a request it rewrote
// itself and strips it off anything a client sent, so it is never a way to
// move an app's address from outside.
export let MOUNT = 'x-yak-mount'

/** The header an app's own worker carries its sealed visitor in, coming back
 * through its service binding (dispatch.ts). */
export let GRANT = 'x-yak-grant'

/** Whether a request carries one, valid or not: it is the kernel's to open. */
export let bearing = (req: Request): boolean => req.headers.has(GRANT)

// The addresses on a space's hostname its apps never answer: a repository's
// (@yaks/git/door, answered by @yaks/release/git-door) and a service's
// webhooks (connections.ts). They come before the apps and before the edge's
// kept pages.
export let spaceDoor = (path: string): boolean =>
  knocks(path) || path.startsWith(`${OURS}/hooks/`)

/** The browser-facing URL retained when the router aims a custom domain. */
export let ADDRESS = 'x-yak-address'

/** Where an app's own `api/` is for the browser that asked, where it is not
 * under the app's mount (`MOUNT`): the home app's at the apex (workers/yak
 * site.ts `HOME`), whose pages are mounted at `/`, where `/api/` is the
 * apex's own doors. The pencil reads its doors there (page-script.ts). Set
 * by the router alone, as `MOUNT` is. */
export let API_AT = 'x-yak-api-at'

export type Route = {
  // null at the apex
  space: string | null
  // null at a space's bare hostname, or when the first segment is no slug
  app: string | null
  // inside an app: '' for `/<app>` itself (the caller adds the slash), else
  // the path from its slash; at the apex or a bare space, the whole path
  path: string
}

// Where a hostname somebody else owns is served from: the address on our own
// zone that the request is carried to, and the mount the app sits at there
// (T-34596). The directory says which place the domain names — a space, or one
// app of it — and this is the whole of what that difference means.
//
// A domain on a space is that space's own hostname with the path untouched, so
// it routes through `route()` and every rung of apps.ts exactly as
// `<space>.yaks.app` does: the front page at `/`, each app at `/<app>/`, the
// space's own doors where they always were. There is no second path rule for
// it, because it is the rule.
//
// A domain on an app is that app's prefix under the same hostname, mounted at
// `/`: `herbusiness.com/menu` is `<space>.yaks.app/<app>/menu`, and the mount
// says the app's pages resolve from the domain's root rather than from the
// prefix the platform routed by. Both may point at one space at once — the
// app's own domain opens it at `/`, the space's opens it at `/<app>/`.
export let aimedAt = (
  space: string,
  app: string | null,
  pathname: string,
  env: Host = {},
): { host: string; pathname: string; mount: string | null } => ({
  host: spaceHost(env, space),
  pathname: app ? `/${app}${pathname}` : pathname,
  mount: app ? '/' : null,
})

/** A custom domain as the directory reads it (directory.ts `serves`): the
 * place it opens, and how far it has come. */
export type Domain = {
  space: { slug: string }
  app: { slug: string } | null
  host: {
    eid: string
    stage: string | null
    verified: string | null
    verification: unknown
    to: string | null
  }
}

/** Whether a domain serves its place: its hostname is live (@yaks/domains/sweep
 * `live`). Anything else is answered the page that says how far it has come
 * (@yaks/serving/hostnames `settling`). */
export let ready = (at: Domain | null): boolean => !!at && live(at.host)

/** A request to a hostname that is a place of ours, a custom domain or the
 * apex's own pages (workers/yak site.ts `HOME`), carried to the address that
 * place already has on our own zone (`aimedAt`), naming the address the
 * browser asked (`ADDRESS`) and, for an app, the mount it answers at
 * (`MOUNT`).
 *
 * ```ts
 * import { ADDRESS, aim, MOUNT } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let at = { space: { slug: 'ada' }, app: { slug: 'menu' } }
 * let req = aim(new Request('http://her.com/soup?x=1'), 'her.com', at)
 * assertEquals(req.url, 'https://ada.yaks.app/menu/soup?x=1')
 * assertEquals(req.headers.get(ADDRESS), 'https://her.com/soup?x=1')
 * assertEquals(req.headers.get(MOUNT), '/')
 * ```
 */
export let aim = (
  req: Request,
  host: string,
  at: Pick<Domain, 'space' | 'app'>,
  env: Host = {},
): Request => {
  let url = new URL(req.url)
  let address = new URL(req.url)
  address.host = host
  address.port = ''
  address.protocol = 'https:'
  let to = aimedAt(at.space.slug, at.app?.slug ?? null, url.pathname, env)
  url.protocol = 'https:'
  url.host = to.host
  url.pathname = to.pathname
  let headers = new Headers(req.headers)
  headers.set(ADDRESS, address.href)
  if (to.mount) headers.set(MOUNT, to.mount)
  return new Request(url, new Request(req, { headers }))
}

/** An app's root as the browser that asked sees it: its mount on the address
 * the browser asked (`ADDRESS`, a custom domain's, set only by `aim`), else on
 * the address routed on. What a checkout sends a buyer back to stays under it.
 *
 * ```ts
 * import { aim, shownRoot } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let at = { space: { slug: 'ada' }, app: { slug: 'menu' } }
 * let req = aim(new Request('http://her.com/api/pay'), 'her.com', at)
 * assertEquals(shownRoot(req, '/').href, 'https://her.com/')
 * let own = new Request('https://ada.yaks.app/menu/api/pay')
 * assertEquals(shownRoot(own, '/menu/').href, 'https://ada.yaks.app/menu/')
 * ```
 */
export let shownRoot = (req: Request, mount: string): URL =>
  new URL(mount, req.headers.get(ADDRESS) ?? req.url)

// The path the destination host answers the sign-in handoff at (handoff.ts).
// Namespaced so an app's own routes do not collide with it.
export let HANDOFF = '/__yak/signin'

/** Whether this is a sign-in handoff on a non-apex host. */
export let handedOff = (
  host: string,
  pathname: string,
  env: Host = {},
): boolean => host != apex(env) && pathname == HANDOFF

/** Whether a hostname is this machine's: a local dev run's, never deployed. */
export let loopback = (host: string): boolean =>
  host == 'localhost' || host == '127.0.0.1' || host == '[::1]' ||
  host.endsWith('.localhost')

export let hostOf = (req: Request, env: Host = {}): string => {
  let host = new URL(req.url).hostname.toLowerCase()
  return env.LOCAL_DEV == '1' && loopback(host)
    ? (req.headers.get('x-yak-host') ?? host).toLowerCase()
    : host
}

/** The cookie's Domain: the platform's own apex, so one sign-in serves every
 * space's hostname. On a dev host there is no domain to share — an IP takes
 * no Domain attribute at all — so the cookie stays host-only.
 * The cookie names the host the browser addressed. A custom domain's request
 * is carried to its space's address (@yaks/platform/routes `aim`), which
 * leaves the browser's own host in ADDRESS; a cookie for `yaks.app` set from
 * there is one the browser drops. */
export let domainOf = (req: Request, env: Host): string => {
  let address = req.headers.get(ADDRESS)
  let host = address ? new URL(address).hostname : hostOf(req, env)
  return host == apex(env) || host.endsWith(`.${apex(env)}`) ? apex(env) : ''
}

// A hostname that is neither ours nor a dev host — someone else's domain,
// which the directory may know as a customer's (T-33037). Everything the
// platform already answers on is not foreign, so every route that exists
// today is decided before this is ever asked: the apex, a space, a dev host,
// and `x.y.yaks.app`, which was the apex before custom domains and still is.
export let foreign = (host: string, env: Host = {}): boolean =>
  !loopback(host) && host != apex(env) && !host.endsWith(`.${apex(env)}`)

// An address on the platform's own zone: https, and the apex or a hostname
// under it. It is what a sign-in may hand someone back to (T-32593) — a
// stranger's address is nowhere we send anyone, so it answers null and the
// caller goes home instead. Pure, like the rest of this file.
//
// A custom domain is deliberately not on the zone (T-33037). We serve it, but
// the return address arrives from whoever asked, this check is the only thing
// between that and an open redirect, and it is pure and synchronous — reading
// the directory here to see whether a stranger's hostname is a customer's
// would make the one guard in the path an async lookup that can fail open.
// Nothing is lost by refusing: the platform session cookie is `yaks.app`'s, so
// a person handed back to `herbusiness.com` would arrive signed out anyway.
// index.ts serves a custom domain at its app's own address on this zone, so
// sign-in hands them back there, signed in. A domain that wants to keep
// someone on their own hostname needs its own verified return, not a wider
// `onZone`.
export let onZone = (href: string, env: Host = {}): string | null => {
  // A bare path is on the zone by construction, and it is what the platform's
  // own returns are made of (`/login?return=/connect`), so refusing one threw
  // away every address we minted ourselves. `//host` — and `/\host`, which a
  // browser reads the same way — is a stranger's URL wearing a path's
  // clothes, and is refused with the rest.
  if (href.startsWith('/')) return /^\/[/\\]/.test(href) ? null : href
  let url
  try {
    url = new URL(href)
  } catch {
    return null
  }
  let host = url.hostname.toLowerCase()
  return url.protocol == 'https:' &&
      (host == apex(env) || host.endsWith(`.${apex(env)}`))
    ? url.href
    : null
}

export let route = (host: string, pathname: string, env: Host = {}): Route => {
  let space = host.endsWith(`.${apex(env)}`)
    ? host.slice(0, -apex(env).length - 1)
    : null
  if (space == null || !SLUG.test(space)) {
    return { space: null, app: null, path: pathname }
  }
  let [, first, ...rest] = pathname.split('/')
  if (!first || !SLUG.test(first)) return { space, app: null, path: pathname }
  return {
    space,
    app: first,
    path: pathname.length > first.length + 1 ? `/${rest.join('/')}` : '',
  }
}

// What the PLATFORM owns rather than an app, read from the hostname and the
// path. The whole rule in one idea: `/.well-known/` is where a site grants
// authority over its own name, and the name under `<space>.yaks.app` is ours
// — a space rents a label of our hostname, it does not own it.
//
// The test is NOT whether a file is host-scoped. `robots.txt` is host-scoped
// and stays the app's, deliberately: a robots file grants nobody anything,
// it is a preference about the site, and the site's face is the home app.
// The test is whether the file hands somebody a capability over a name we
// own. `assetlinks.json` grants a native Android app the right to intercept
// URLs for the whole hostname; `apple-app-site-association` does the same on
// iOS; an HTTP-01 challenge yields a publicly trusted certificate for a
// hostname on our zone. A space's app must not be able to grant those on our
// name, and that holds for the HOME app too, which otherwise answers every
// address no other app claims (T-33040) — which is how all of this landed in
// an app in the first place, and why top-level routing has to say out loud
// that it wins.
//
// The whole prefix rather than the three files, because a list of names that
// grant authority is a thing to forget — the next one ships without us —
// and on our own hostname there is nothing under it we lose by keeping.
//
// The same files are the app's on a customer's own domain (`foreign`), by
// this idea rather than despite it: there the name is theirs, so the
// authority is theirs to grant. Proving domain control to a third party is
// exactly what `pki-validation` is for at Sectigo and DigiCert, Stripe asks
// for `apple-developer-merchantid-domain-association` before Apple Pay
// works, App Links, Universal Links, `security.txt`, WebFinger, Matrix
// delegation and fediverse verification all live here, and obtaining a
// certificate for your own domain is your own business. Nothing is reserved
// there, and there is no list of exceptions to keep: a path is the
// platform's when the platform has something to serve at it, and everything
// else falls through to the app. The apps-directory token is the shape of
// that — the apex has content at `/.well-known/openai-apps-challenge` and
// answers it (index.ts), while `/.well-known/anything-else` is nobody's and
// 404s. When Stripe or Apple Pay needs to answer somewhere, it will answer
// because it has content, not because a string was added to a table.
//
// Our own renewal of a customer's custom-hostname certificate is not at risk
// from that. This zone has a `*/*` Worker route (wrangler.toml, T-33036), and
// Cloudflare warns it can intercept a CA's request
// (developers.cloudflare.com/ssl/edge-certificates/changing-dcv-method/troubleshooting/).
// Measured 2026-09-03: with that route live and the Worker answering these
// paths itself, a probe hostname was attached as a custom hostname and
// ssl.com issued its certificate within a minute, while a request to
// `/.well-known/acme-challenge/x` on that hostname reached the Worker and got
// its soft 404. Cloudflare's edge answers the CA before the route ever runs.
// That measurement is also why the platform can answer its own 404 on our
// hostnames instead of passing a request through to a fallback origin that is
// deliberately originless (`AAAA 100::`).
export let platform = (
  host: string,
  pathname: string,
  env: Host = {},
): boolean => !foreign(host, env) && pathname.startsWith('/.well-known/')

// What a page at another address may not ask for here, read from the method
// and the path (`sameOrigin` below is the check itself).
//
// Every write, wherever it is aimed. Sibling spaces are same-site, so any
// form a page in anybody's space aims at a door that acts on the session
// cookie arrives with the cookie. A list of the doors that write was the
// guard once, and every door added after it was open: the OAuth consent, the
// space delete, the standing link and the address picker were all forged from
// a free space (T-37874), as the billing webhook had been by being renamed
// out of the list (T-35357). The method is the one thing a new door cannot
// forget to say. Guarding costs a server-to-server caller nothing — Stripe
// posts with no `Origin`, and an absent one is allowed.
//
// Except the two doors the OAuth provider answers with CORS on purpose:
// token and registration read no cookie at all, a code, its PKCE verifier
// and a client's own metadata being the whole of what they take, and a
// browser-based client posts to them from its own origin.
//
// And the doors the graph answers at, whatever the method: an app's
// `/<app>/api/…`, a front page's own `/api/…` (apps.ts `fetch` serves the home
// app everything no other app claims), and the connector at `/mcp`, where a
// socket or a stream is a read that carries the session's write grant.
// Pages, files and images are deliberately not here — an app's bytes are the
// web's, and a cross-origin GET of one carries no `Origin` anyway. The shape
// over-reaches a little: a static asset at `/x/api/y` on the apex matches too,
// which costs nothing, since nothing a browser fetches cross-origin without
// CORS can read the answer either way.
//
// And every WebSocket handshake, wherever it is aimed: a handshake is a GET
// that carries the cookie and is outside the same-origin policy, and the page
// that opens a socket reads and writes it. The upgrade header, like the
// method, is one no new socket can forget to send, so no list of socket paths
// has to keep up.
export let guarded = (req: Request): boolean => {
  let { method } = req, path = new URL(req.url).pathname
  return (method != 'GET' && method != 'HEAD' && method != 'OPTIONS' &&
    path != OAUTH.token && path != OAUTH.register) ||
    connectorPath(path) || /^(?:\/[^/]+)?\/api\//.test(path) || upgrading(req)
}

// The browser's own word for the page that asked, against the hostname it
// asked at. Every space is a subdomain of one registrable domain, so sibling
// spaces are same-site: `SameSite=Lax` does not keep the session cookie off a
// request one space's page aims at another's, and a websocket handshake is
// outside the same-origin policy altogether. This is the line that separates
// them, and it is the whole of it everywhere except the one door below, where
// the answer carries CORS headers precisely because no cookie was read.
//
// Absent is allowed on purpose. A browser sends `Origin` on every
// cross-origin fetch and on every handshake, so refusing only a mismatch
// closes the browser attack completely; curl, a server-to-server client and
// the kernel's own internal requests send none and have no page to be tricked
// through. Requiring the header would break them for no security at all.
//
// Hostname only: scheme and port differ between a dev host and the platform,
// and neither is what a space is isolated by.
//
// The apex is no sibling: it is the platform's own pages, with no app's code
// in them, and the dashboard there aims at a space's doors (pages.ts `desk`:
// the drop zone). A page that could forge a request
// from the apex could already consent to an agent or close a space there, so
// admitting it here gives nothing away.
//
// `Origin: null` is a stranger (a sandboxed frame's opaque origin), unless the
// browser's own `Sec-Fetch-Site`, which no page can set, says the request
// came from this very origin: a form posted from one of our pages served with
// `Referrer-Policy: no-referrer` (the approval and sign-in pages) is sent with
// `Origin: null`. A sandboxed frame's requests are `cross-site` there.
export let sameOrigin = (
  host: string,
  origin: string | null,
  env: Host = {},
  site: string | null = null,
): boolean => {
  if (!origin) return true
  if (origin == 'null') return site == 'same-origin'
  try {
    let from = new URL(origin).hostname.toLowerCase()
    return from == host.toLowerCase() || from == apex(env)
  } catch {
    return false
  }
}

// The one door above that a stranger's page may reach anyway (T-33408), and
// the shape of the whole permission: the app's read door, asked with GET, and
// answered as nobody — the router drops the request's credentials before it is
// served and sends `Access-Control-Allow-Origin: *` with no
// `Access-Control-Allow-Credentials` beside it, which is the browser's own
// guarantee that no cookie was used and none can be read (`cors`).
//
// It is safe because what `sameOrigin` closes is ambient credentials, not
// secrecy: a public app's rows already answer to anyone with curl, and the
// attack was the session cookie riding along on a request one space's page
// aimed at another's. Take the cookie away and the request is curl with a
// referrer. What the caller may then read is the app's own `access`, unchanged
// and decided downstream: `public` and `open` answer a stranger, `private`
// refuses one.
//
// Writes are not here and must not be. An `open` app lets a stranger write —
// with the link, from its own page — and a cross-origin write is the forgery
// mcp_kernel_test.ts fires. Nor is `/ws`, which is a read but carries the
// write grant on the same socket, nor `/graph`, `/who` or `/blob`: this is the
// door the answer is data at, and nothing else has asked to be shared.
//
// No preflight door is needed and none is built: a GET with no author-set
// headers is a CORS simple request, so the browser sends it and reads the
// answer with no `OPTIONS` in between. A client that adds a header would need
// one, and can ask for it when it exists.
export let shared = (method: string, pathname: string): boolean =>
  (method == 'GET' || method == 'HEAD') &&
  /^(?:\/[^/]+)?\/api\/query$/.test(pathname)

// The apex's count of how a game's loading went (@yaks/visits/funnel-step
// `played`), posted by the game's own page on its space's host. It is served
// with no credentials, so there is nothing to forge with: the count reads the
// `Origin` and decides which space's game it takes. An opaque origin, as a
// private preview's is, stays a stranger.
let counted = (
  method: string,
  pathname: string,
  host: string,
  origin: string | null,
  env: Host,
): boolean => {
  if (method != 'POST' || pathname != '/api/played' || host != apex(env)) {
    return false
  }
  try {
    let from = new URL(origin ?? '')
    return from.protocol == 'https:' && from.hostname.endsWith(`.${apex(env)}`)
  } catch {
    return false
  }
}

/** A read the query Worker can take on a space's hostname. The directory
 * still decides which app owns the address and what its caller may read. */
export let queryRequest = (req: Request, env: Host = {}): boolean => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false
  if (req.headers.has('upgrade')) return false
  let path = collapsedPath(new URL(req.url).pathname)
  let host = hostOf(req, env)
  let at = route(host, path, env)
  if (
    !at.space || platform(host, path, env) || previews(path) ||
    spaceDoor(path)
  ) return false
  return queryPath(path) || queryPath(at.path)
}

/** A store query at the app-relative address, with or without a page token. */
export let queryPath = (path: string): boolean =>
  /^(?:\/~[^/]+)?\/api\/query$/.test(path)

/** A private binding response asking the front to send the original request
 * to the kernel, where the address belongs to a different door. */
export let QUERY_PASS = 'x-yak-query-pass'

// The pages of ours at other addresses that ask the sign-in door for a code
// (D-138669): yak.sh's "Get set up on yaks.app" section posts the address
// typed there, and gets the letter any sign-in gets (signin.ts `codeLetter`).
export const YAK_SH = 'yak.sh'
export let ASKERS = [YAK_SH]

// Whether a request's `Origin` is one of {@link ASKERS}.
let asker = (origin: string | null): boolean => {
  try {
    return ASKERS.includes(new URL(origin ?? '').hostname.toLowerCase())
  } catch {
    return false
  }
}

// The second door a page elsewhere may reach, opened the way the first is,
// with the credentials taken off (`admitted`): asking for a
// code reads no cookie, and answers a page exactly what it answers curl. Only
// for {@link ASKERS}, so no other page can spread its asks over its visitors'
// addresses.
export let askable = (
  method: string,
  pathname: string,
  origin: string | null,
): boolean => method == 'POST' && pathname == '/login' && asker(origin)

// A sandboxed app's page asking its own doors (./installs.ts, D-37901): the
// path carries its page token as `/<app>/~<token>/…`, or `/~<token>/…` for a
// front page or an app on its own domain. Such a page has an opaque origin,
// so it sends `Origin: null`, which `sameOrigin` refuses — and it should,
// everywhere a cookie could ride along. Here none may: the router takes the
// cookie off before the request is served and marks the answer readable by
// any origin (`admitted`), because the credential is the token in the URL,
// which no browser attaches on its own. What the token opens is the one app
// it was sealed for; every other request on such a path is anonymous. A
// draft's preview link is read the same way: its ticket is its path's
// (`previews`).
export let paged = (pathname: string): boolean =>
  /^(?:\/[^/]+)?\/~[^/]+(?:\/|$)/.test(pathname) || previews(pathname)

/** The segment under an app its drafts' preview links were mounted at before
 * links were stored. The platform still answers it, with nothing, so an old
 * address never reaches the app. */
export let PREVIEW = '_preview'

let PREVIEWS = new RegExp(`^/[^/]+/(?:${PREVIEW}|~[a-z0-9]{12})(?:/|$)`)

/** Whether `pathname` is under an app's preview links, which the platform
 * answers and no app routes: an old address under {@link PREVIEW}, or a
 * stored link's `/<app>/~<code>/`, twelve letters and digits
 * (@yaks/platform/preview `CODE`), which a page token, sealed `<body>.<mac>`,
 * never is. */
/// previews('/cookbook/_preview/t/about') -> true
/// previews('/cookbook/_preview') -> true
/// previews('/cookbook/~k3f9x2ab7q1z/about') -> true
/// previews('/cookbook/~k3f9x2ab7q1z') -> true
/// previews('/cookbook/~abc.def/') -> false
/// previews('/cookbook/_previews/') -> false
/// previews('/_preview/t/') -> false
export let previews = (pathname: string): boolean => PREVIEWS.test(pathname)

/** Whether `req` is the browser opening a page in a tab of its own: a
 * navigation to a document, which no script can ask for (the browser alone
 * sets `Sec-Fetch-*`), never a frame's or a script's request. */
export let navigating = (req: Request): boolean =>
  req.method == 'GET' && req.headers.get('sec-fetch-mode') == 'navigate' &&
  req.headers.get('sec-fetch-dest') == 'document'

/** The preview page and its assets have their own response deadline. */
export let previewRead = (req: Request): boolean => {
  if (!['GET', 'HEAD'].includes(req.method) || req.headers.has('upgrade')) {
    return false
  }
  let path = new URL(req.url).pathname
  let [, , marker, first, afterTicket] = path.split('/', 5)
  return previews(path) && (marker == PREVIEW ? afterTicket : first) != 'api'
}

export let previewWait = { kernel: 10_000, front: 12_000 }

let RETRY = 2

/** A request a browser shows as a page, in a tab or a frame. */
export let pageRequest = (req: Request): boolean => {
  let dest = req.headers.get('sec-fetch-dest')
  return dest
    ? dest == 'document' || dest == 'iframe'
    : !!req.headers.get('accept')?.includes('text/html')
}

// A script, stylesheet, picture or fetch a browser's page asks for. Two readers
// hear the status themselves: a Worker reading its files, which carries a
// grant, and an open page fetching its own HTML after a draft write, which
// asks again on a 202 and reloads on a redirect (@yaks/serving
// release-page.js `pageUpdates`).
let pagePart = (req: Request): boolean =>
  !!req.headers.get('sec-fetch-dest') && !pageRequest(req) && !bearing(req) &&
  !req.headers.get('accept')?.includes('text/html')

/** A preview that cannot answer yet says so and when to ask again. A page
 * asks again on its own, so a person who opened the link while it was being
 * built, or while a store restarted, sees it arrive without reloading. What a
 * page loads cannot ask again, and text in place of a script stops the page,
 * so while the preview is preparing it is sent back to its own address: the
 * browser follows up to 20 redirects, each waiting as long as this one did. */
export let previewWaiting = (req: Request, preparing = false): Response => {
  if (preparing && pagePart(req)) {
    let { pathname, search } = new URL(req.url)
    return new Response(null, {
      status: 307,
      headers: {
        'cache-control': 'private, no-store',
        location: `./${pathname.slice(pathname.lastIndexOf('/') + 1)}${search}`,
        'referrer-policy': 'no-referrer',
      },
    })
  }
  let said = preparing
    ? 'This preview is still preparing.'
    : 'This preview is temporarily unavailable.'
  let page = pageRequest(req)
  let body = page
    ? `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="${RETRY}"><title>Preview</title><p>${said} This page tries again in a moment.</p>`
    : `${said} Try again shortly.`
  return new Response(req.method == 'HEAD' ? null : body, {
    status: preparing ? 202 : 503,
    headers: {
      'cache-control': 'private, no-store',
      'content-type': page
        ? 'text/html; charset=utf-8'
        : 'text/plain; charset=utf-8',
      'referrer-policy': 'no-referrer',
      'retry-after': String(RETRY),
    },
  })
}

/** The connector and app or platform API doors answer failures as JSON. */
export let jsonDoor = (path: string): boolean =>
  connectorPath(path) || /^(?:\/[^/]+)?\/api\//.test(path)

/** A request waiting for a response reached its deadline. */
export let timedOut = (req: Request): Response => {
  let message = 'This request took too long. Try again shortly.'
  let init = { status: 504, headers: { 'cache-control': 'no-store' } }
  return jsonDoor(new URL(req.url).pathname)
    ? Response.json({ error: { code: 'timeout', message } }, init)
    : new Response(message, init)
}

// One page, one address: a doubled slash (`/printbound//refund`, from a typed
// link or a crawler's join) names the page its single slash names. Collapsed
// before anything routes on it, no part below and no app's code ever reads a
// path that starts `//`, which `new URL` takes for a host and throws on
// (T-153266, T-153429).
let collapsedPath = (path: string) => path.replace(/\/{2,}/g, '/')

export let collapsed = (req: Request): Request => {
  let url = new URL(req.url)
  let path = collapsedPath(url.pathname)
  if (path == url.pathname) return req
  url.pathname = path
  return new Request(url, req)
}

// Headers taken off a request before it is served.
let without = (req: Request, names: string[]): Request => {
  if (!names.some((n) => req.headers.has(n))) return req
  let headers = new Headers(req.headers)
  for (let n of names) headers.delete(n)
  return new Request(req, { headers })
}

/** A request with the headers only the router writes ({@link MOUNT},
 * {@link ADDRESS}, {@link API_AT}) taken off: whatever a client sent under
 * those names is gone before anything reads it. */
export let unmounted = (req: Request): Request =>
  without(req, [MOUNT, ADDRESS, API_AT])

// A page on somebody else's address, writing or at one of our graph doors
// (`sameOrigin`, `guarded`). It is refused in the shape every other api
// refusal has — a code the page's code reads, a sentence its person reads —
// and it is a deliberate no, so nothing is filed about it.
let stranger = () =>
  Response.json({
    error: {
      code: 'foreign_origin',
      message: 'that page is at another address and cannot use this door',
    },
  }, { status: 403 })

// The question a browser asks before a sandboxed page's JSON write or its
// upload: yes, from anywhere, with the headers it named. No credentials are
// allowed and none are read, so there is nothing an origin could add.
let preflight = (req: Request) =>
  new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, HEAD, POST, PUT, DELETE',
      'access-control-allow-headers':
        req.headers.get('access-control-request-headers') ?? '',
      'access-control-max-age': '86400',
    },
  })

/** How a request may be served, given the page that asked: the request to
 * serve, and whether its answer is to be marked readable by any origin
 * ({@link cors}), or the answer it gets instead. */
export type Admitted = { req: Request; anyone: boolean } | { answer: Response }

/**
 * Space isolation, and the one place it holds (`sameOrigin`). It is asked
 * before a custom domain's request is carried to its place on our zone
 * (`aim`), because what must match is what the browser addressed: a page at
 * `herbusiness.com` asking its own `/api/…` is same-origin even though the
 * router is about to carry the request to `<space>.yaks.app/<app>/api/…`.
 *
 * One door is open to every page anyway: the app's read door, asked with
 * GET, served with the credentials stripped off and marked readable by any
 * origin (`shared`). So is asking for a sign-in code, to the pages of ours
 * that ask for one (`askable`). And a sandboxed app's page, on the path that
 * carries its token: its origin is opaque, so it is a stranger to every
 * page, and its request is served with no cookie at all (`paged`).
 *
 * The credentials go together because neither half is safe alone: an answer
 * marked readable by any origin must be an answer no session was used to
 * compute. The cookie is the whole of the ambient credential an app's door
 * reads, and `authorization` goes with it, so that the day a door reads one
 * it cannot arrive through here.
 *
 * ```ts
 * import { admitted } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let post = new Request('https://ada.yaks.app/menu/api/apply', {
 *   method: 'POST',
 *   headers: { origin: 'https://bob.yaks.app' },
 * })
 * let got = admitted(post, 'ada.yaks.app')
 * assertEquals('answer' in got && got.answer.status, 403)
 * ```
 */
export let admitted = (
  req: Request,
  host: string,
  env: Host = {},
): Admitted => {
  let asked = new URL(req.url).pathname
  let origin = req.headers.get('origin')
  if (paged(asked)) {
    if (req.method == 'OPTIONS') return { answer: preflight(req) }
    // A draft's link opened in a tab keeps the person's sign-in as far as
    // the link's door, which answers a member of the app with the frame page
    // around the walled draft and strips the cookie before the draft or its
    // app's code sees the request (@yaks/release/app-preview).
    if (previews(asked) && navigating(req)) return { req, anyone: false }
    return { req: without(req, ['cookie']), anyone: true }
  }
  if (
    !guarded(req) ||
    sameOrigin(host, origin, env, req.headers.get('sec-fetch-site'))
  ) {
    return { req, anyone: false }
  }
  if (
    !shared(req.method, asked) && !askable(req.method, asked, origin) &&
    !counted(req.method, asked, host, origin, env)
  ) {
    return { answer: stranger() }
  }
  return { req: without(req, ['cookie', 'authorization']), anyone: true }
}

/**
 * The mark on an answer {@link admitted} served to any page. The wildcard,
 * never the asking origin, and no `Access-Control-Allow-Credentials`: a
 * browser refuses to send a credentialed request to `*`, so the pair is a
 * promise the browser itself enforces, and echoing the origin back would let
 * a future mistake add credentials to it.
 *
 * `Vary: Origin` because the same URL answers differently to the page that
 * owns it. No shared cache may sit in front of such an answer: a Workers
 * cache key holds the path and not the hostname, so
 * `alice.yaks.app/recipes/api/query?x` and bob's would be one entry.
 */
export let cors = (res: Response): Response => {
  if (res.status == 101) return res
  let headers = new Headers(res.headers)
  headers.set('access-control-allow-origin', '*')
  headers.append('vary', 'origin')
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

/** Whether `path` on a space's host is an app's list mark (`appMark`). */
let MARK_PATH = /^(?:\/[^/]+)?\/icon\.png$/

/**
 * An app's list mark (`appMark`) as the platform's own pages may read it.
 * The apex draws a space's apps in its side and its dashboard from the
 * space's host, and a page there that pictures itself (@yaks/feedback
 * page-image) reads each mark back with the person's credentials: a
 * private app's mark is theirs to see, not a stranger's. So the mark
 * answers the apex's origin, and only it, with credentials, and always
 * varies by `Origin`, so the browser never hands the image the page
 * already holds, kept without these headers, to that read.
 *
 * Unlike `cors`, the origin is echoed and credentials allowed, because the
 * apex has no app's code in it (`sameOrigin`) and a mark is a picture the
 * page already shows. Nothing else on a space's host answers it.
 *
 * ```ts
 * import { apexMark } from '@yaks/platform/routes'
 * import { assertEquals } from '@std/assert'
 * let asked = (origin: string) =>
 *   new Request('https://ada.yaks.app/box/icon.png?display&v=3', {
 *     headers: { origin },
 *   })
 * let ours = apexMark(asked('https://yaks.app'), 'ada.yaks.app', new Response())
 * assertEquals(
 *   ['access-control-allow-origin', 'access-control-allow-credentials', 'vary']
 *     .map((h) => ours.headers.get(h)),
 *   ['https://yaks.app', 'true', 'origin'],
 * )
 * let theirs = apexMark(asked('https://bob.yaks.app'), 'ada.yaks.app', new Response())
 * assertEquals(theirs.headers.get('access-control-allow-origin'), null)
 * assertEquals(theirs.headers.get('vary'), 'origin')
 * ```
 */
export let apexMark = (
  req: Request,
  host: string,
  res: Response,
  env: Host = {},
): Response => {
  if (res.status == 101 || !['GET', 'HEAD'].includes(req.method)) return res
  let { pathname, searchParams } = new URL(req.url)
  if (
    !host.endsWith(`.${apex(env)}`) || !MARK_PATH.test(pathname) ||
    !searchParams.has('display')
  ) return res
  let headers = new Headers(res.headers)
  let vary = headers.get('vary') ?? ''
  if (!/(^|,)\s*(origin|\*)\s*(,|$)/i.test(vary)) {
    headers.append('vary', 'origin')
  }
  let origin = req.headers.get('origin')
  let from: string | undefined
  try {
    from = origin ? new URL(origin).hostname.toLowerCase() : undefined
  } catch { /* an origin that is no address is nobody's */ }
  if (origin && from == apex(env)) {
    headers.set('access-control-allow-origin', origin)
    headers.set('access-control-allow-credentials', 'true')
  } else {
    // A copy Site kept from the apex's read says nothing to anyone else.
    headers.delete('access-control-allow-origin')
    headers.delete('access-control-allow-credentials')
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

/// firstOf({first: '["/recipes/*"]'}) -> ['/recipes/*']
/// firstOf(undefined) -> []
/// firstOf({first: 'not json'}) -> []
/**
 * The property as the App row reads it (directory.ts `appOf`): the JSON array
 * in `home.first`, or nothing at all. Lenient where the Worker's `globs` is strict — a
 * read must answer whatever the row holds, since the graph tier writes this
 * property too, and a listing must not fall over on one somebody typed by hand.
 */
export let firstOf = (home?: { first?: string | null } | null): string[] => {
  try {
    let held = JSON.parse(home?.first || '[]')
    return Array.isArray(held) ? held.filter((g) => typeof g == 'string') : []
  } catch {
    return []
  }
}

/** The platform's door that opens a draft's preview link for the person
 * asking (@yaks/release/draft-actions): `app` by its id, or by its slug in
 * `space`, and the page at `path` within it. */
export let DRAFT_PREVIEW = '/draft-preview'

/// draftPreview('a', 'd') -> '/manage/account/reach/draft-preview?app=a&draft=d'
/// draftPreview('notes', 'd', { space: 'club', path: 'lists/1' }) -> '/manage/account/reach/draft-preview?app=notes&draft=d&space=club&path=lists%2F1'
export let draftPreview = (
  app: string,
  draft: string,
  at: { space?: string; path?: string } = {},
) =>
  `${REACH}${DRAFT_PREVIEW}?${new URLSearchParams({
    app,
    draft,
    ...at.space ? { space: at.space } : {},
    ...at.path ? { path: at.path } : {},
  })}`

/** What a directory's rules leave out of the connector at its address. */
export type Listing = {
  /** the outputs its calls may start no model for */
  withholds?: Withholds
  /** the tools it neither lists nor runs */
  omits?: RegExp
  /** no page of an app's is listed or read: the `command` tool that would draw
   * in one is omitted, and a directory's review reads every page offered */
  viewless?: true
  /** the sentences left out of its tools' descriptions */
  unsaid?: RegExp
  /** replacements for descriptions that mix allowed and omitted features */
  descriptions?: Record<string, string>
  /** the arguments left out of its tools' schemas, by tool */
  unasked?: Record<string, string[]>
  /** omit digital offers and subscription promotion */
  commerceRestricted?: true
  /** what its instructions say of them */
  note?: string
}

// Both directories exclude generic executors. The sandbox's shell is one too:
// its `yak` is signed in at `/mcp`. Claude also disallows generating media
// (https://claude.com/docs/connectors/building/review-criteria). OpenAI
// excludes credential tools, certain biometrics and digital sales as well
// (https://developers.openai.com/plugins/plugin-guidelines).
let EXECUTORS = 'commands?|code_mode|sandbox_(shell|exec)'

// What Claude's directory offers. Its form has us confirm that every tool was
// tested, so a tool is named here once it has been seen to do its job through
// this address (T-10443). The rest stay at `/mcp`.
let CLAUDE: string[] = `
  about guide feedback
  graph_apply graph_query graph_show graph_schema graph_trash graph_restore search
  app_list app_new app_files app_upload_link app_test app_preview app_deploy app_versions app_rollback app_errors app_set app_stats app_delete app_restore
  app_publish app_unpublish app_published app_install app_update gallery_search
  store_load store_restore place_find
  library_add library_list library_read library_remove
  space_new space_set space_delete space_restore
  member_add member_remove
  integration_list store_connection_need store_connection_list connection_attach
  store_mail_send mail_list mail_show mail_reply
  store_memory_save store_memory_recall store_memory_forget
  task_new task_list task_update comment_new
  operator_chat operator_read operator_stop
  result_wait
`.trim().split(/\s+/)

export let LISTINGS: Map<string, Listing> = new Map<string, Listing>([
  ['/mcp/claude', {
    omits: new RegExp(`^(?!(?:${CLAUDE.join('|')})$).+`),
    viewless: true,
    note: 'This directory connector offers the tools for making, sharing and ' +
      'running apps. The text below may name others, such as commands, ' +
      'code_mode, the sandbox, domains, phone numbers and ' +
      'selling: they are not here. ' +
      'Read and change app data with graph_query and graph_apply, and app ' +
      'files with app_files. For the rest, the person works on yaks.app or ' +
      'connects https://yaks.app/mcp as a custom connector.',
    withholds: {
      outputs: ['image', 'video', 'audio'],
      why:
        'Images, video and audio cannot be generated through this connector. ' +
        'The person can do it on yaks.app, in their app or by asking their ' +
        'Operator there.',
    },
  }],
  ['/mcp/chatgpt', {
    commerceRestricted: true,
    viewless: true,
    omits: new RegExp(
      `^(?:${EXECUTORS}|(app_)?secret_set|platform_connection_(import|request)|grant|browser_(start|act)|face_.+|space_sell|domain_search|number_(find|buy|verify))$`,
    ),
    unsaid:
      /free month|gives their month|monthly plan|page selling|what a copy costs|buyer pays|keeps the price|paid plan whose|A priced app is paid for first|come back from paying|plan-settings URL|Signing in opens plan settings/,
    descriptions: {
      app_list:
        'List your spaces and apps, their addresses, access and usage. ' +
        'Name a space or app to narrow the answer, or pass people: true to include names.',
    },
    unasked: {
      app_publish: ['price', 'interval', 'free'],
      space_set: ['files_extra', 'face_recognition'],
    },
    note:
      'This address leaves out some tools the text below may name: commands, ' +
      'command, code_mode, sandbox_shell, secret_set, browser_start, the face ' +
      'tools. Read and change what ' +
      'an app holds with graph_query and graph_apply. A key goes in through ' +
      'connection_need, whose page the person fills in themselves. For the ' +
      'rest, the person works on yaks.app.',
  }],
])

/** Whether the connector answers at `path`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(['/mcp', '/mcp/chatgpt', '/mcp/other'].map(connectorPath), [true, true, false])
 * ```
 */
export let connectorPath = (path: string): boolean =>
  path == '/mcp' || LISTINGS.has(path)

// Inks muted enough to sit on paper and dark enough under a white letter.
export let FILLS = [
  '#4a7356', // moss
  '#3d6585', // slate blue
  '#8a5236', // clay
  '#74496e', // plum
  '#8a6422', // ochre
  '#566384', // dusk
  '#8a3f4d', // berry
  '#3f716f', // teal
]

/** The first letter or digit of `name`, as a capital. */
/// letter('book club') -> 'B'
/// letter('  2048') -> '2'
/// letter('—') -> ''
export let letter = (name: string): string =>
  (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? '').toLocaleUpperCase()

/** The square's colour for `seed`: a small, steady hash, so the same seed
 * always lands on the same colour. */
/// fill('ad11278e') == fill('ad11278e') -> true
export let fill = (seed: string): string => {
  let n = 0
  for (let c of seed) n = (n * 31 + c.codePointAt(0)!) >>> 0
  return FILLS[n % FILLS.length]
}

// The identity endpoints exposed in the site navigation.
export let SEARCH = '/login/search'

export let WHO = '/login/who'

/** The person's own invite code, a QR code a friend scans to open their
 * invite link, as an SVG. A page shows it to a person signed in in an
 * `img` whose `data-signed-src` names it: the island fills the `src` only
 * once it knows they are, so a stranger's browser never asks. */
export let INVITE_CODE = '/login/invite.svg'

export let upgrading = (req: Request): boolean =>
  req.headers.get('upgrade')?.toLowerCase() === 'websocket'

// A release is named by a UUID: its files live under `.releases/<…>/<id>`,
// and a page of it loads each asset at `/assets/<id>/<path>` under the app's
// `/api/`, an address no later release answers differently.
export let UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

export let RELEASE: RegExp = new RegExp(`(?:^|/)\\.releases/[^/]+/(${UUID})$`)

/** The immutable release id, only where the app serves a release. */
/// releaseId('apps/ada/.releases/7/0b6b4f8c-fdcc-4a38-bcbd-15bad97cee69') -> '0b6b4f8c-fdcc-4a38-bcbd-15bad97cee69'
/// releaseId('apps/ada') -> null
export let releaseId = (source: string | null | undefined): string | null =>
  RELEASE.exec(source ?? '')?.[1] ?? null

/** Where the page for calling the MCP tools by hand is. */
export let MCP_REPL = '/repl'

// Request paths are untrusted: incomplete escapes and invalid UTF-8 name no
// file. Keep valid decoding strict and single-pass, including a literal %25.
export let decodedPath = (path: string): string | null => {
  try {
    return decodeURIComponent(path)
  } catch {
    return null
  }
}
