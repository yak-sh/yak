// The scripts an app's page carries include the reporter, release listener
// and frame's address reporter. Signed-out visitors can see the badge and,
// for a published app, a bar for keeping their copy (@yaks/visits/visits).
// Signed-in readers get feedback in the corner (edit.js). Writers also get
// the Operator's chat and the pencil.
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
// hashes (@yaks/serving/woven `admitted`).
import { part } from '@yaks/effects/progress'
import type { Bar } from '@yaks/visits/visits'
import { type Kept, sharing } from '@yaks/fp'
import { inline, type Script, type Sourced, tagged } from '@yaks/serving/woven'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { openScript } from '@yaks/serving/open-script'
import { EARLY_REPORT } from '@yaks/tracker/early-report'
import { holdProgram } from '@yaks/serving/hold'
import { socketAhead } from '@yaks/serving/socket-ahead'
import { FEEDBACK_PILL, sidecarScript } from '@yaks/identity/skins'
import { SEEN } from '@yaks/visits/arrival'
import { type SidecarFold, sidecarFoldAttrs } from '@yaks/ux/sidecar-fold'
import { APP_SIDECAR_FOLD } from '@yaks/platform/names'

type Assets = { fetch: (req: Request) => Promise<Response> }

let FILES = [
  'report.js',
  'release.js',
  'badge.js',
  'visit.js',
  'location.js',
  'edit.js',
  '_install.js',
  'seen.js',
] as const

/** The platform's scripts a page wears beyond the reporter and the release
 * listener: the badge, opening `badge` unless it is null; a draft's preview
 * link it follows, which wears the release and address listeners; the pencil,
 * offering the Operator's chat at `edit`; the visitor's bar. */
export type Scripts = {
  badge: string | null
  /** The host of the site a preview was rebuilt from, which its badge says
   * this page is not (@yaks/directory/newcomer `previewing`). */
  preview?: string | null
  /** What the paid space's optional "Website by yaks.app" byline opens. */
  byline?: string
  draft?: string
  /** A draft's frame page (@yaks/platform/draft-frame), which wears the
   * reporter and the side-car alone around the draft its frame shows. */
  frame?: boolean
  edit?: string | null
  /** Whether the pencil sends its words for review. */
  propose?: boolean
  chat?: string | null
  /** The Operator's name in entity menus, available before the chat loads. */
  operator?: string
  /** Signed-in members follow a failure they encountered in this page. */
  repair?: boolean
  repairKey?: string
  skin?: string
  person?: string | null
  sidecar?: SidecarFold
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

type Filename = typeof FILES[number]
type Share = <K, T>(
  kept: Kept<K, T>,
  key: K,
  read: () => Promise<T>,
) => Promise<T>
type Woven = { scripts: Map<Filename, Script>; name: string }

// Keep each successful read for the deploy. Only a complete set is reusable
// as a whole. A partial page has its own name so the release listener can
// catch up once the missing script is available.
let held = new WeakMap<Assets, Woven>()
let reads = FILES.map((file) => ({ file, kept: new WeakMap<Assets, Script>() }))
let opening: Script | undefined
let hold: Script | undefined

let read = async (
  assets: Assets,
  share: Share,
  failed?: (error: unknown) => void,
): Promise<Woven> => {
  let complete = held.get(assets)
  if (complete) return complete
  let scripts = new Map<Filename, Script>()
  let hashes = await Promise.all(reads.map(async ({ file, kept }) => {
    let load = () =>
      share(kept, assets, async () => {
        let res = await assets.fetch(
          new Request(`https://assets.invalid/${file}`),
        )
        if (!res.ok) throw new Error(`page script /${file}: ${res.status}`)
        return await inline(await res.text())
      })
    let result = failed
      ? await part(load, failed)
      : { ok: true, value: await load() }
    if (!result.ok) return ''
    scripts.set(file, result.value)
    return result.value.hash
  }))
  let sum = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(hashes.join(' ')),
  )
  let name = [...new Uint8Array(sum).slice(0, 5)]
    .map((b) => b.toString(16).padStart(2, '0')).join('')
  let answer = { scripts, name }
  if (scripts.size == FILES.length) held.set(assets, answer)
  return answer
}

/** The platform's scripts this deploy weaves into pages, by one name of
 * their bytes. The release listener's tag carries the name its page was
 * served (`data-yak-scripts`), and the release check the deploy's, so a page
 * left open across a deploy that changed them knows it is behind
 * (release-browser.js). */
export let scriptsName = async (
  assets: Assets,
  share: Share = sharing,
): Promise<string> => (await read(assets, share)).name

/** The tags for a page mounted at `at`, of release `version`, wearing
 * `worn`, and the hashes a policy needs to admit them. A page of a draft's
 * preview link (preview.ts) carries the release and address listeners, told the
 * `draft` it follows (`data-yak-draft`). An unavailable script is reported
 * and omitted independently of the others. */
export let pageScript = async (
  assets: Assets,
  at: string,
  version: number,
  {
    badge,
    draft,
    frame,
    bar,
    preview,
    byline,
    edit,
    propose,
    chat,
    operator,
    repair,
    repairKey,
    skin,
    person,
    sidecar,
    api,
    files,
    referral,
  }: Scripts,
  failed: (error: unknown) => void,
  share: Share = sharing,
): Promise<{
  tags: string
  hashes: string[]
}> => {
  try {
    let { scripts, name } = await read(assets, share, failed)
    let worn: [Script | Sourced, Record<string, string>?][] = []
    let add = (file: Filename, attrs?: Record<string, string>) => {
      // A page without an inline policy can load the public file even if
      // the local asset read failed. If addressing fails, keep its bytes.
      if (files) {
        try {
          worn.push([{ src: files(file) }, attrs])
          return
        } catch (error) {
          failed(error)
        }
      }
      let script = scripts.get(file)
      if (script) worn.push([script, attrs])
    }
    if (draft) {
      // A draft's page is held for its sheets as a release's is
      // (@yaks/serving/hold): a preview that paints undressed and then
      // moves is not what its release will look like.
      hold ??= await inline(holdProgram)
      worn.push([hold])
      add('report.js', { 'data-yak-trail': '' })
      add('location.js')
      add('release.js', { 'data-yak-draft': draft })
      return tagged(at, version, worn)
    }
    let doors: Record<string, string> = api ? { 'data-yak-api': api } : {}
    // Where the page's timings go: its opens, and the pencil's saves.
    let timings = api
      ? INTERACTION_PATH
      : `${at.replace(/\/$/, '')}/_web/assets/interaction`
    let fold = person
      ? sidecarFoldAttrs(person, sidecar, `${api || at}api/${APP_SIDECAR_FOLD}`)
      : {}
    let corner = () =>
      add('edit.js', {
        ...edit ? { 'data-yak-edit': edit } : { 'data-yak-chat': chat! },
        ...edit && propose ? { 'data-yak-propose': '' } : {},
        ...operator && { 'data-operator-name': operator },
        'data-yak-sidecar': sidecarScript(skin),
        'data-yak-interaction': timings,
        ...fold,
        ...doors,
      })
    if (frame) {
      add('report.js')
      if (edit || chat) corner()
      return tagged(at, version, worn)
    }
    let follow: Record<string, string> = repair && !api
      ? { 'data-yak-repair': repairKey ?? '' }
      : {}
    // The early error buffer, the hold on its first paint until its sheets
    // are in (@yaks/serving/hold), the store socket it asks for early
    // (@yaks/serving/socket-ahead) and the observer of the page's opening,
    // which must see it from its start, before the reporter they hand to.
    opening ??= await inline(
      `${EARLY_REPORT}\n;${holdProgram}\n;${socketAhead}\n;${openScript()}`,
    )
    worn.push([opening, { 'data-yak-open': `${timings}?open=1` }])
    add('report.js', follow)
    add('release.js', {
      ...doors,
      ...follow,
      'data-yak-scripts': name,
      ...referral
        ? {
          'data-yak-referral-app': referral.app,
          'data-yak-referral-origin': referral.origin,
        }
        : {},
    })
    add('location.js')
    add('_install.js')
    // The home app's doors are the apex's, which count its visits as the
    // funnel's own steps (./funnel-step.ts `loaded`).
    if (!api) {
      add('seen.js', { 'data-yak-seen': at.replace(/\/$/, '') + SEEN })
    }
    if (badge != null) {
      add('badge.js', {
        'data-yak-badge': badge,
        ...preview ? { 'data-yak-preview': preview } : {},
      })
    }
    if (byline) {
      add('badge.js', { 'data-yak-badge': byline, 'data-yak-byline': '' })
    }
    if (edit || chat) corner()
    else if (person && !api) {
      // The home app's island chooses its sidecar after checking sign-in.
      add('edit.js', { 'data-yak-sidecar': FEEDBACK_PILL, ...fold })
    }
    if (bar) {
      add('visit.js', {
        'data-yak-keep': bar.keep,
        'data-yak-keep-says': bar.says,
      })
    }
    return tagged(at, version, worn)
  } catch (e) {
    failed(e)
    return { tags: '', hashes: [] }
  }
}
