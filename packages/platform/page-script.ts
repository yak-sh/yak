// The platform's own script in every page an app serves: the reporter
// (public/report.js), the release listener (public/release.js), the framed
// address reporter (public/location.js), the note that the page ran
// (public/seen.js) where the app's doors are under its mount, the badge
// (public/badge.js), the corner (public/edit.js), its chat with the
// Operator and its pencil, in a page served to a member who may write the
// app, and the visitor's bar (public/visit.js) in a
// page served to a stranger from a published app's sample or their own store of
// it (@yaks/platform/visits), woven into the page's text inline, as
// @yaks/platform/woven `tagged` weaves them.
//
// Beside the mount and release every tag says, the release listener's and
// the pencil's also say where the app's own `api/` is when it is not under
// the mount (`data-yak-api`). The badge's says what it opens
// (`data-yak-badge`): the app's own page on yaks.app, or yaks.app itself; on
// a paid space whose owner chose it, it is the line "Website by yaks.app" at
// the page's foot (`data-yak-byline`), opening yaks.app's organizations page. The
// corner's says where the Operator's chat for the app is (`data-yak-edit`).
// The bar's says where keeping it goes and what its button says
// (`data-yak-keep`, `data-yak-keep-says`).
//
// A page with a Content-Security-Policy of its own is given the scripts'
// hashes (@yaks/platform/woven `admitted`).
import type { Bar } from '@yaks/platform/visits'
import { type Kept, sharing } from '@yaks/fp'
import { inline, type Script, type Sourced, tagged } from '@yaks/platform/woven'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { openScript } from '@yaks/platform/open-script'
import { EARLY_REPORT } from '@yaks/platform/early-report'
import { holdProgram } from '@yaks/platform/hold'
import { FEEDBACK_PILL, sidecarScript } from './skins.ts'
import { SEEN } from '@yaks/platform/ladder'

type Assets = { fetch: (req: Request) => Promise<Response> }

let FILES = [
  '/report.js',
  '/release.js',
  '/badge.js',
  '/visit.js',
  '/location.js',
  '/edit.js',
  '/_install.js',
  '/seen.js',
]

/** The platform's scripts a page wears beyond the reporter and the release
 * listener: the badge, opening `badge` unless it is null; a draft's preview
 * link it follows, which wears the release and address listeners; the pencil,
 * offering the Operator's chat at `edit`; the visitor's bar. */
export type Scripts = {
  badge: string | null
  /** The host of the site a preview was rebuilt from, which its badge says
   * this page is not (newcomer.ts `previewing`). */
  preview?: string | null
  /** What the paid space's optional "Website by yaks.app" byline opens. */
  byline?: string
  draft?: string
  edit?: string | null
  /** Signed-in members follow a failure they encountered in this page. */
  repair?: boolean
  repairKey?: string
  skin?: string
  /** Where the app's own `api/` is for this browser, where it is not under
   * the mount (@yaks/platform/routes `API_AT`): the release listener's and
   * the pencil's doors. */
  api?: string | null
  /** Where the page loads each of the platform's scripts, by its file's
   * name (`report.js`): the page then wears them by address, and its
   * opening alone inline. */
  files?: (name: string) => string
  bar?: Bar | null
  referral?: { app: string; origin: string }
}

// A script inline, and the name of its file.
type Filed = Script & { file: string }
type Woven = { scripts: Filed[]; name: string }

let read = async (assets: Assets): Promise<Woven> => {
  let scripts = await Promise.all(FILES.map(async (path): Promise<Filed> => {
    let res = await assets.fetch(new Request(`https://assets.invalid${path}`))
    if (!res.ok) throw new Error(`page script ${path}: ${res.status}`)
    return { ...await inline(await res.text()), file: path.slice(1) }
  }))
  let sum = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(scripts.map(({ hash }) => hash).join(' ')),
  )
  let name = [...new Uint8Array(sum).slice(0, 5)]
    .map((b) => b.toString(16).padStart(2, '0')).join('')
  return { scripts, name }
}

// Read once per isolate: the files are the deploy's own and never change
// under it. A failed read is not kept, so the next page asks again.
let held = new WeakMap<Assets, Woven>()
let opening: Promise<Script> | undefined

/** The platform's scripts this deploy weaves into pages, by one name of
 * their bytes. The release listener's tag carries the name its page was
 * served (`data-yak-scripts`), and the release check the deploy's, so a page
 * left open across a deploy that changed them knows it is behind
 * (release-browser.js). */
export let scriptsName = async (
  assets: Assets,
  share: <K, T>(
    kept: Kept<K, T>,
    key: K,
    read: () => Promise<T>,
  ) => Promise<T> = sharing,
) => (await share(held, assets, () => read(assets))).name

/** The tags for a page mounted at `at`, of release `version`, wearing
 * `worn`, and the hashes a policy needs to admit them. A page of a draft's
 * preview link (preview.ts) carries the release and address listeners, told the
 * `draft` it follows (`data-yak-draft`). A page whose scripts could not be
 * read is served without them, and the failure is reported: a page that
 * paints without its reporter beats one that fails. */
export let pageScript = async (
  assets: Assets,
  at: string,
  version: number,
  {
    badge,
    draft,
    bar,
    preview,
    byline,
    edit,
    repair,
    repairKey,
    skin,
    api,
    files,
    referral,
  }: Scripts,
  failed: (error: unknown) => void,
  share: <K, T>(
    kept: Kept<K, T>,
    key: K,
    read: () => Promise<T>,
  ) => Promise<T> = sharing,
) => {
  try {
    let { scripts, name } = await share(held, assets, () => read(assets))
    let [report, release, badged, barred, location, pencil, install, ran] =
      scripts.map((s): Script | Sourced => files ? { src: files(s.file) } : s)
    if (draft) {
      return tagged(at, version, [
        [report, { 'data-yak-trail': '' }],
        [pencil, { 'data-yak-sidecar': FEEDBACK_PILL }],
        [location],
        [release, { 'data-yak-draft': draft }],
      ])
    }
    let doors: Record<string, string> = api ? { 'data-yak-api': api } : {}
    // Where the page's timings go: its opens, and the pencil's saves.
    let timings = api
      ? INTERACTION_PATH
      : `${at.replace(/\/$/, '')}/_web/assets/interaction`
    let follow: Record<string, string> = repair && !api
      ? { 'data-yak-repair': repairKey ?? '' }
      : {}
    let worn: [Script | Sourced, Record<string, string>][] = [
      [release, {
        ...doors,
        ...follow,
        'data-yak-scripts': name,
        ...referral
          ? {
            'data-yak-referral-app': referral.app,
            'data-yak-referral-origin': referral.origin,
          }
          : {},
      }],
      [location, {}],
      [install, {}],
    ]
    // The home app's doors are the apex's, which count its visits as the
    // funnel's own steps (funnel.ts `loaded`).
    if (!api) {
      worn.push([ran, { 'data-yak-seen': at.replace(/\/$/, '') + SEEN }])
    }
    if (badge != null) {
      worn.push([badged, {
        'data-yak-badge': badge,
        ...preview ? { 'data-yak-preview': preview } : {},
      }])
    }
    if (byline) {
      worn.push([badged, { 'data-yak-badge': byline, 'data-yak-byline': '' }])
    }
    if (edit) {
      worn.push([pencil, {
        'data-yak-edit': edit,
        'data-yak-sidecar': sidecarScript(skin),
        'data-yak-interaction': timings,
        ...doors,
      }])
    } else if (!api) {
      // The home app's island chooses its sidecar after checking sign-in.
      worn.push([pencil, { 'data-yak-sidecar': FEEDBACK_PILL }])
    }
    if (bar) {
      worn.push([barred, {
        'data-yak-keep': bar.keep,
        'data-yak-keep-says': bar.says,
      }])
    }
    // The early error buffer, the hold on its first paint until its sheets
    // are in (@yaks/platform/hold) and the observer of the page's opening,
    // which must see it from its start, before the reporter they hand to.
    let open = await (opening ??= inline(
      `${EARLY_REPORT}\n;${holdProgram}\n;${openScript()}`,
    ))
    return tagged(at, version, [
      [open, { 'data-yak-open': `${timings}?open=1` }],
      [report, follow],
      ...worn,
    ])
  } catch (e) {
    failed(e)
    return { tags: '', hashes: [] }
  }
}
