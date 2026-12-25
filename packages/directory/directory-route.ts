import { type Built, joined, line, sub } from '@yaks/query'
import { SPACE_ABOUT } from '@yaks/platform/directory-space'
import type { Roster } from '@yaks/platform/directory-types'
export type { Roster }
import type { Drawn, Metered } from '@yaks/platform/directory-types'
import { meteredOf, type MeteredRow } from '@yaks/platform/space-row'
import { firstOf } from '@yaks/platform/routes'
import type { ReleaseView } from '@yaks/platform/release-index'

let NONE = line``
let parts = (names: string[]): Built =>
  joined(names.map((part) => line`?${part}`), '&')

export let APP_PARTS: string[] = [
  'doc',
  'former',
  'home',
  'meter',
  'withdrawn',
  'published',
  'installed',
  'gallery',
  'code_review',
  'featured',
  'screenshot',
  'app_icon',
  'app_splash',
  'preview',
  'seeded',
  'demo',
  'sample_request',
  'trashed',
  'untrashed',
  'created',
  'theme',
  'rooted',
  'publishing',
  'phone',
  'bcc',
  'join',
  'forms',
  'testing',
]
export let ABOUT: Built = parts(APP_PARTS)

/** An app out of the trash. One in the trash has left its address and keeps
 * it as `former.slug` (erase.ts `trash`), so the apps with an address are read
 * off a space's slug index, never walking its trash, which only grows. */
export let LIVE: Built = line`.app.slug&!trashed`

export let pageLine = (
  slug: string,
  app: string | null | undefined,
  every: Roster = !app,
  seat: Built = NONE,
  views = false,
): Built => {
  let at = line`.app.space.space.slug=${slug}`
  let address = line`(${sub(at)}&.app.slug=${app ?? ''})`
  let live = line`(${sub(at)}&${sub(LIVE)})`
  let binned = line`(${sub(at)}&.trashed&.former.slug=${app ?? ''})`
  // Every app of the bare address, or those out of the trash; beside a named
  // one, those out of the trash, and the address's own wherever it is
  // (directory.ts `page`).
  let which = every
    ? app
      ? line`(${sub(live)}|${sub(address)}|${sub(binned)})`
      : every == 'live'
      ? live
      : at
    : line`(${sub(address)}|(${sub(at)}&.home))`
  return line`(.space.slug=${slug}&${sub(SPACE_ABOUT)})|(${sub(which)}&${
    sub(ABOUT)
  }${sub(views ? line`&?release_view` : NONE)})${sub(seat)}`
}

type Row = MeteredRow & {
  entity: { eid: string }
  doc?: { title?: string | null }
  space?: { slug: string; store?: string | null }
  app?: {
    slug?: string | null
    worker?: string | null
    store?: string | null
    source?: string | null
    version?: number | null
    files?: string | null
    fence?: string | null
    access?: string | null
  }
  home?: { first?: string | null }
  preview?: { site?: string | null }
  installed?: { sandboxed?: string | null }
  publishing?: unknown
  published?: { name?: string | null; about?: string | null }
  theme?: { theme_color?: string | null; background_color?: string | null }
  app_icon?: { drawn?: string | null }
  app_splash?: { key?: string | null; dark?: boolean | null }
  screenshot?: { blob?: string | null }
  rooted?: unknown
  release_view?: ReleaseView
  trashed?: unknown
  byline?: unknown
  badge_hidden?: unknown
}

/** An app as the directory's route names it: what a host serves its pages by. */
export type PageApp = Omit<NonNullable<Row['app']>, 'slug' | 'access'> & {
  eid: string
  slug: string
  access: string
  title: string
  home: boolean
  first: string[]
  preview?: { site: string }
  installed?: Row['installed']
  published?: Row['published']
  theme: {
    themeColor: string | null
    backgroundColor: string | null
  } | null
  generatedIcon?: string | null
  splash?: Drawn
  screenshot?: string | null
  rooted: boolean
  publishing?: boolean
  trashed?: unknown
}

export type RoutePage = {
  space: {
    eid: string
    slug: string
    store: string
    tier: Metered['tier']
    trashed?: unknown
    byline: boolean
    badgeHidden: boolean
  } | null
  app: PageApp | null
  home: PageApp | null
}

/** The directory's public route projection. The ladder selects the mount. */
export let pageApp = (row: Row): PageApp | null => {
  let app = row.app
  if (!app?.slug || !app.access) return null
  return {
    ...app,
    slug: app.slug,
    access: app.access,
    eid: row.entity.eid,
    title: row.doc?.title || app.slug,
    home: row.home != null,
    first: firstOf(row.home),
    ...(row.preview?.site ? { preview: { site: row.preview.site } } : {}),
    installed: row.installed,
    published: row.published,
    theme: row.theme
      ? {
        themeColor: row.theme.theme_color ?? null,
        backgroundColor: row.theme.background_color ?? null,
      }
      : null,
    generatedIcon: row.app_icon?.drawn,
    ...(row.app_splash?.key
      ? { splash: { key: row.app_splash.key, dark: !!row.app_splash.dark } }
      : {}),
    screenshot: row.screenshot?.blob,
    rooted: row.rooted != null,
    // The public files door handles these paths before the app's own files.
    ...(row.publishing ? { publishing: true } : {}),
    trashed: row.trashed,
  }
}

export let routePage = (
  text: string,
  slug: string,
  app: string | null,
): RoutePage & { views: ReleaseView[] } => {
  let rows = JSON.parse(text) as Row[]
  let row = rows.find((row) => row.space?.slug == slug)
  let here = rows.filter((row) => row.app?.slug == app).flatMap((row) =>
    pageApp(row) ?? []
  )
  let home = rows.find((row) => row.app && row.home && !row.trashed)
  return {
    space: row?.space?.store
      ? {
        eid: row.entity.eid,
        slug,
        store: row.space.store,
        tier: meteredOf(row).tier,
        trashed: row.trashed,
        byline: !!row.byline,
        badgeHidden: !!row.badge_hidden,
      }
      : null,
    app: here.find((app) => !app.trashed) ?? here.at(0) ?? null,
    home: home ? pageApp(home) : null,
    views: rows.flatMap(({ app, release_view: view }) =>
      view?.source && view.source == app?.source &&
        (app.access == 'public' || app.access == 'open')
        ? [view]
        : []
    ),
  }
}
