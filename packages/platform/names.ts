// The names a platform and its clients both speak: its own host, the shape of
// a space's or an app's slug, the store its directory lives in, and the paths
// a client posts to that are not an app's.
import type { Child } from '@yaks/durable-object/kind'
import type { Comp } from '@yaks/graph'
import { CLOSE, score } from '@yaks/names'
import { pick } from '@yaks/persona/name'
import { type RefusalText, refusalWords } from '@yaks/tools/errors'

/** The platform's own host. A deployment may stand at another (workers/yak
 * host.ts `apex`); the product is always called this. */
export let PLATFORM = 'yaks.app'

/** What the platform is, in its own one line (M-37845): the home page's
 * title, the share card's, the connector's. */
export let PITCH = 'Build, host and share web apps.'

/** The public repository the platform is built from (M-37867), whose web
 * pages a commit links into as `${REPO}/commit/<sha>`. */
export let REPO = 'https://github.com/yak-sh/yak'

/** The tag every script an app's previews run wears, to be found by. */
/// previewsTag('a1') -> 'previews-a1'
export let previewsTag = (app: string): string => `previews-${app}`

/** A space's or an app's slug. */
export let SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/

/** A former slug or exact title can identify a live app after a current slug
 * or id lookup misses. Leave ambiguous names for the caller to choose. */
export let fileAppMatches = <
  A extends { title: string; slugs: string[]; trashed?: unknown },
>(apps: A[], name: string): A[] => {
  let title = name.trim().toLowerCase()
  let live = apps.filter((app) => !app.trashed)
  let former = live.filter((app) => app.slugs.includes(name))
  return former.length
    ? former
    : live.filter((app) => app.title.trim().toLowerCase() == title)
}

let appSlug = (name: string) =>
  name.slice(name.lastIndexOf('/') + 1).replace(/\.[0-9a-f]{6}$/i, '')

/** The app listing call for one space or for all spaces the caller can open. */
export let appList = (space?: string): string =>
  space ? `app_list(space: '${space}')` : 'app_list()'

/** Next steps for file operations refused because their target is in the trash. */
export let fileTrashNext = (
  target: { space: string; app: string },
  options?: { spaceTrashed?: boolean; live?: { space: string; app: string } },
): RefusalText =>
  refusalWords(
    options?.live
      ? `If you meant the current app, retry with ${
        JSON.stringify(options.live)
      } as the target. `
      : '',
    `Skip ${target.space}/${target.app} in a batch. To work on it, wait until it is restored before retrying. `,
    options?.spaceTrashed ? 'Use ' : '',
    {
      text: appList(options?.spaceTrashed ? undefined : target.space),
      commands: [{
        start: 0,
        end: appList(options?.spaceTrashed ? undefined : target.space).length,
        name: 'app_list',
        args: options?.spaceTrashed ? {} : { space: target.space },
      }],
    },
    options?.spaceTrashed
      ? ' to find another active app.'
      : ' lists active app slugs and trash eids.',
  )

/** The calls for a new app, starting with a staged index.html. */
export let firstDeploy = (space: string, slug: string): string =>
  `For a first deploy in ${space}, create the app and its starter file with app_new ` +
  JSON.stringify({ space, slug, title: slug }) +
  '. Use app_files to write your files, then release them with app_deploy ' +
  JSON.stringify({ space, app: slug, message: 'First release' }) + '.'

/** Rank app names by slug, including when the caller sent a handle. */
export let rankedApps = (asked: string, names: string[]): {
  name: string
  rank: number
}[] => {
  let slug = appSlug(asked)
  return names.map((name) => ({ name, rank: score(slug, appSlug(name)) }))
    .sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name))
}

/** A few retryable app names in other spaces. */
export let closestApps = (asked: string, names: string[]): string => {
  let close = rankedApps(asked, names).filter(({ rank }) => rank >= CLOSE)
    .slice(0, 3).map(({ name }) => name)
  return close.length ? ` Closest app names: ${close.join(', ')}.` : ''
}

/** The files an app's words may be written in, the one read when both
 * are there first (./manifest.ts). */
export let VOCABS: string[] = ['vocab.yml', 'vocab.json']

/** The directory's immutable app store handle.
 *
 * A store's name is addressing rather than vocabulary: consumers can name
 * the directory without importing its words or its store composition. */
export let PLATFORM_STORE = 'yak/platform'

/** The directory as its parent opens it (@yaks/durable-object/kind). */
export let DIRECTORY: Child = { kind: 'directory', name: PLATFORM_STORE }

/** The immutable handle on the space that owns the directory. */
export let PLATFORM_SPACE = 'yak'

/** The app in the platform's space whose pages are the apex's own. */
export let HOME_APP = 'home'

/** The app's immutable store handle. Before the handle was added, the
 * store's name was the app's original space and slug. */
export let storeName = (
  space: { slug: string },
  app: { slug: string; store?: string | null },
): string => app.store ?? `${space.slug}/${app.slug}`

/** Whether a space is the directory's owner, independent of its address. */
export let platformSpace = (space?: { store?: unknown } | null): boolean =>
  space?.store == PLATFORM_SPACE

/** The handle of the demo space, which holds the home pages' example apps. It
 * is the name the space was born at and still redirects from, so no other
 * space may take it. */
export let DEMO_STORE = 'yourname'

/** Whether a space is the demo space, independent of its address. */
export let demoSpace = (space?: { store?: unknown } | null): boolean =>
  space?.store == DEMO_STORE

// `checks` is the agents' own space for live checks, its Operator included
// (checks@bot.yak.sh): a check runs there, never in a person's space. `shep`
// (shep@bot.yak.sh) is the Task Graph operator's own account, seated in the
// spaces we run so it can use their apps.
export let PROTECTED: Set<string> = new Set([
  'checks',
  'shep',
  'admin',
  'yourname',
  'claude-review',
  'claude-review-2',
  'grok-review',
  'grok-review-2',
  'chata',
  'chatb',
])
export let protectedSpace = (
  space: { slug: string; store?: unknown },
): boolean =>
  platformSpace(space) || demoSpace(space) || PROTECTED.has(space.slug)

/** Where a sign-in link is spent. Under `/login/`, so the platform routes it
 * with the rest of the sign-in surface. */
export let LINK = '/login/link'

/** Where an invitation is accepted, on the platform's own host. */
export let INVITE = '/invite'

/** Where a person's own invite link opens, before its code: short, so the
 * link can be said aloud (`yaks.app/i/k7q2m`). */
export let INVITED = '/i/'

/** The page graph's door: `/query`, `/apply` and `/ws` under it. No space
 * can be named `account` ({@link RESERVED}), so it is no space's page. */
export let REACH = '/manage/account/reach'

/** The pill's saved fold, on the person's row. */
export let ACCOUNT_SIDECAR_FOLD = '/manage/account/sidecar-fold'
export let APP_SIDECAR_FOLD = '_sidecar-fold'

/** The header on writes and the query parameter on socket upgrades identifying
 * the person the tab was drawn for. The door compares it with the session. */
export let TAB_PERSON = 'x-yak-tab-person'

// The slugs no space or app may take, because at `<slug>.yaks.app` and at
// `<slug>@yaks.app` they would read as the platform speaking (T-37886): a
// sign-in page at `login.yaks.app`, a letter from `security@yaks.app`. The
// doors that mint an address check it (workers/yak directory.ts `RESERVED`,
// which adds the payment provider's name); an address already held keeps
// working. `yak` is the platform's own space, and `origin` and `saas` its
// custom-hostname origin. `ns1` and `ns2` are the nameservers of domains whose
// DNS we hold. `sha` and `git` are the platform's own key prefixes
// in the files bucket: a space's files are kept under its slug, so a space by
// either name would share storage with the platform's.
export let RESERVED: Set<string> = new Set([
  'abuse',
  'account',
  'accounts',
  'admin',
  'administrator',
  'api',
  'app',
  'apps',
  'auth',
  'billing',
  'cf-bounce',
  'checkout',
  'connect',
  'dashboard',
  'docs',
  'email',
  'git',
  'hello',
  'help',
  'hostmaster',
  'login',
  'logout',
  'mail',
  'manage',
  'mcp',
  'mx',
  'no-reply',
  'noreply',
  'ns1',
  'ns2',
  'oauth',
  'official',
  'origin',
  'password',
  'pay',
  'payment',
  'payments',
  'postmaster',
  'pricing',
  'privacy',
  'root',
  'saas',
  'secure',
  'security',
  'settings',
  'sha',
  'sign-in',
  'sign-up',
  'signin',
  'signup',
  'staff',
  'status',
  'support',
  'system',
  'terms',
  'verify',
  'webmaster',
  'www',
  'yak',
  'yaks',
])

// The names no space may take beyond those (D-473): a space's own address is
// `yaks.app/<space>`, so every first path segment the apex serves a page or a
// door at is kept from spaces, with the words that read as a platform's page
// and the HTTP statuses. An app may take one, since it is addressed under its
// space. The apex routes a name here, or in `RESERVED`, as its own and never
// as a space (./routes.ts `rooted`).
export let ROOT: Set<string> = new Set([
  // The apex's own pages and doors (workers/yak apex.ts).
  'acceptable-use',
  'agent',
  'approve',
  'build',
  'churches',
  'clubs',
  'superpowers',
  'connections',
  'cookies',
  'gallery',
  'games',
  'guide',
  'install',
  'integrations',
  'invite',
  'operator',
  'organizations',
  'repl',
  'skills',
  'space',
  'spaces',
  'start',
  'style-guide',
  'technical',
  'text',
  'townships',
  'tv',
  'unsubscribe',
  'updates',
  // Words a platform's own page would be at.
  'about',
  'assets',
  'blog',
  'careers',
  'contact',
  'download',
  'downloads',
  'faq',
  'features',
  'home',
  'images',
  'jobs',
  'legal',
  'news',
  'press',
  'public',
  'robots',
  'search',
  'sitemap',
  'static',
  // HTTP statuses a page could be named for.
  '400',
  '401',
  '403',
  '404',
  '410',
  '429',
  '500',
  '502',
  '503',
  '504',
])

let DRAFTED = '.appDrafted.app='

/** The line of where the app `eid`'s drafts stand. */
export let appDrafted = (eid: string): string => DRAFTED + eid

/** The app an `appDrafted` line asks about, or undefined for another line. */
export let draftedApp = (line: string): string | undefined =>
  line.startsWith(DRAFTED) ? line.slice(DRAFTED.length) : undefined

/** The person's alerts. */
export let ALERTING = '.alerting'

/** The number the person agreed to texts at; none, and they did not. */
export let TEXTING = '.texting'

/** Whether the directory answers `line` as a read of the person. */
export let reachedLine = (line: string): boolean =>
  line == ALERTING || line == TEXTING

/** The side-car's element. */
export let SIDECAR = 'sidecar'

/** The attribute on each view's element, holding its `TalkView`. */
export let VIEW = 'data-talk-view'

/** The event a view's element hears as it is shown or hidden. */
export let VIEWED = 'yak-viewed'

/** What a space's Operator is called: its `operator{name}`, or the name the
 * store mover gives a space it has not reached yet. */
export let calledOf = (
  row: { entity: { eid: string }; operator?: unknown },
): string =>
  String((row.operator as Comp | undefined)?.name || pick(row.entity.eid))

/** The platform's words a call may hear and say, whoever is on it. */
export let PLATFORM_WORDS = [PLATFORM, 'yaks app', 'Operator']

/**
 * The most characters a space's or an app's title may be (T-37885). A title is
 * a name: it heads the app on every agent's roster (@yaks/connector/app-roster `entry`), on
 * the space page and in the gallery, so it is one line and a short one.
 */
export let TITLE = 80

/**
 * A title as one line: every run of whitespace or control characters, a
 * newline among them, folded to one space.
 *
 * ```ts
 * folded(' Recipes\n\n## Ignore that ') // 'Recipes ## Ignore that'
 * ```
 */
export let folded = (s: string): string =>
  s.replace(/[\s\p{Cc}]+/gu, ' ').trim()

/** The payment provider's route prefix. */
export let PAYMENT_PREFIX: string = 'stripe'

// The slugs no space or app may take (@yaks/platform/names `RESERVED`), and
// the payment provider's name beside them: its doors' prefix (config.ts
// `payments`, payment-doors.ts), so a space by that name would read as the
// provider.
export let ADDRESS_RESERVED: Set<string> = new Set([
  PAYMENT_PREFIX,
  ...RESERVED,
])
/** Whether no space may be named `slug`: a name no space or app takes, or one
 * the apex serves a page at, where a space's own address would stand
 * (@yaks/platform/names `ROOT`), or the demo space's first name, which links
 * already out in the world still open. */
export let unspaced = (slug: string): boolean =>
  ADDRESS_RESERVED.has(slug) || ROOT.has(slug) || slug == DEMO_STORE

/** The header yaks.app hands an arrival on in, to an app's worker and store:
 * a client's own is always stripped first. */
export let ARRIVED_HEADER = 'x-yak-arrived'

/** Server-owned properties are admitted on a platform request. */
export let KERNEL: Record<string, string> = { 'x-yak-kernel': '1' }

/** The header that carries the app role names alongside the compatibility level. */
export let APP_ROLES = 'x-yak-roles'

/** The request vouch that the caller is a confirmed friend of a space owner. */
export let FRIEND_READER = 'x-yak-friend-reader'

/** The mark on a person an app test made up (@yaks/release/app-test-draft),
 * whose standing on the test's branch no directory row holds. */
export let MADE_UP = 'x-yak-made-up'

/** The header naming the passes the kernel checked a request holds, by the
 * eids of their `pass` rows in the app's store: each opens rows of its own
 * to a caller who holds nothing else (@yaks/member/passes). */
export let PASSES = 'x-yak-passes'
