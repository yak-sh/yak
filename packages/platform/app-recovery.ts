import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { short } from '@yaks/id'
import type { App, Shown, Space } from './directory-types.ts'
import { recoveryBrief } from './operator-brief.ts'

type Broke = {
  at?: string
  code?: string
  message?: string
  stack?: string | null
  request?: string
  version?: number | null
  file?: string
  // Occurrences one tracker sample stands for; none means one.
  hits?: number | null
  // Served by a preview link, not the live app, and the draft it showed.
  preview?: boolean
  draft?: string
}
export type Hit = {
  kind: string
  tracked?: boolean
  // No number: an app's store does not load @yaks/id (vocab.ts). The
  // directory numbered its own, which still answer to the number.
  entity: { eid: string; num?: number | null; prefix?: string | null }
  doc?: { title?: string }
  content?: { body?: string }
  exception?: Broke
  error?: Broke
}
/** The tags a break records of a preview link that served it
 * (`AppInfo.shows`): `served: preview`, and the draft it showed. A break
 * without them came from the live app. */
/// previewTags({ draft: 'd' }) -> { served: 'preview', draft: 'd' }
/// previewTags({ version: 3 }) -> { served: 'preview' }
/// previewTags(undefined) -> {}
export let previewTags = (shown?: Shown): Record<string, string> =>
  shown
    ? { served: 'preview', ...'draft' in shown ? { draft: shown.draft } : {} }
    : {}

/** The release a preview link showed, by version: none for a draft. */
/// shownVersion({ version: 3 }) -> 3
/// shownVersion({ draft: 'd' }) -> null
export let shownVersion = (shown?: Shown): number | null =>
  shown && 'version' in shown ? shown.version : null

// A tracker occurrence in the shape a line and an archive read.
export let trackedHit = (row: Bundle): Hit => {
  let error = row.error as Record<string, unknown>
  let exception = row.exception as Record<string, unknown> | undefined
  let tags = error.tags as Record<string, unknown> | undefined
  let broke = {
    at: error.at,
    hits: error.hits,
    version: error.version,
    request: tags?.request,
    file: typeof tags?.file == 'string' ? tags.file : undefined,
    ...tags?.served == 'preview' ? { preview: true } : {},
    ...typeof tags?.draft == 'string' ? { draft: tags.draft } : {},
    code: error.code,
    message: exception?.value || error.message ||
      (row.content as Record<string, unknown> | undefined)?.body || '',
    stack: exception?.stack,
  }
  return {
    ...row,
    tracked: true,
    kind: exception ? 'exception' : 'error',
    ...exception ? { exception: broke } : { error: broke },
  } as unknown as Hit
}

// The place in a stack a person opens to fix it. A break reported from a
// browser arrives as `<source>:<line>` already (public/report.js through
// apps.ts `broken`); one thrown in a page's own code arrives as a JS stack,
// whose frames say the same with a column after them.
//
// Only an address counts — a file the app serves, `/recipes/index.html:42`.
// A break on the way in has a stack too, but its frames are inside the
// kernel's own bundle, and `…/.wrangler/tmp/dev-Z7MP9l/index.js:12341` is
// not a place the person can open. No spot leaves the card its request,
// which for a route that threw is the useful half anyway.
let AT = /([^\s()]+?):(\d+)(?::\d+)?(?=[^\d/]|$)/

// A release serves its files below `api/assets/<release>/` (@yaks/platform/asset-url), and
// the person wrote `app.js`, not that: the place names the file they open.
let RELEASED = /\/api\/assets\/[0-9a-f-]{36}\//

export let spot = (stack?: string | null) => {
  for (let l of (stack ?? '').split('\n')) {
    let m = AT.exec(l)
    if (!m) continue
    let at
    try {
      at = new URL(m[1])
    } catch {
      continue
    }
    if (at.protocol != 'https:' && at.protocol != 'http:') continue
    return `${at.pathname.replace(RELEASED, '/')}:${m[2]}`
  }
  return ''
}

export let broke = (h: Hit) => h.exception ?? h.error ?? {}

// Where a break happened, as its line names it: the file and line where there
// is one ({@link spot}), the route where there is not.
export let where = (hit: Hit) => {
  let e = broke(hit)
  if (e.request?.startsWith('release draft ')) return e.request
  return spot(e.stack) || e.request || hit.doc?.title || e.code || ''
}

// What a break said.
export let said = (hit: Hit) => broke(hit).message || hit.content?.body || ''

/** What served a break, as a line says it: a draft's preview, a preview of
 * a release, or the live release by version. */
export let served = (hit: Hit) => {
  let { preview, draft, version } = broke(hit)
  if (draft) return `preview of draft ${draft}`
  if (preview) return version != null ? `preview of v${version}` : 'preview'
  return version ? `v${version}` : ''
}

// What makes two occurrences one break: the same facet at the same place with
// the same message, served by the same draft's preview or the live app. A
// page that threw on every load is one thing to fix. A later release missing
// the same file needs its own recovery request.
export let same = (hit: Hit) => {
  let { file, version, preview, draft } = broke(hit)
  let key = `${hit.exception ? 'exception' : 'error'} ${where(hit)} ${
    said(hit)
  }${preview ? ` in ${draft ?? 'preview'}` : ''}`
  return file ? JSON.stringify([key, file.split(/[?#]/, 1)[0], version]) : key
}

export let reportId = (app: string, key: string, index?: number): string =>
  derivedEid(JSON.stringify(['app report', app, key, index]))

let repairId = (scope: string, app: string, hit: Hit) =>
  derivedEid(
    JSON.stringify(['operator-fix', scope, app, same(hit), broke(hit).version]),
  )

type Directory = {
  appAt: (eid: string) => Promise<{ space: Space; app: App } | null>
  owners: (space: Space) => Promise<string[]>
}

let request = (space: Space, app: App, hit: Hit, id: string) => {
  let { version, file, preview, draft } = broke(hit)
  return {
    say: recoveryBrief({
      app: app.slug,
      space: space.slug,
      message: said(hit),
      at: where(hit),
      version,
      file,
      error: short(hit.entity.eid),
      preview,
      draft,
    }),
    request: { channel: 'error', app: app.eid, about: hit.entity.eid },
    options: { id },
  }
}

// The Operator stores the request id. This cache only saves repeat trips
// during a crash loop. Never remember a request until the Operator accepts it.
let accepted = new Set<string>()

/** Send each distinct failure of a release to the space that owned it.
 * Throwing leaves delivery to the queue, including after a lost reply. */
export let repair = async (
  scope: string,
  reports: Bundle[],
  directory: Directory,
  testSpace: (space: Space) => Promise<boolean>,
  receive: (
    space: Space,
    person: string,
    ask: ReturnType<typeof request>,
  ) => Promise<unknown>,
): Promise<void> => {
  let targets = new Map<string, ReturnType<Directory['appAt']>>()
  let owner: string | undefined
  for (let row of reports) {
    let app = String((row.during as Comp).app)
    let hit = trackedHit(row)
    let id = repairId(scope, app, hit)
    if (accepted.has(id)) continue
    if (!targets.has(app)) targets.set(app, directory.appAt(app))
    let target = await targets.get(app)
    if (
      !target || target.space.eid != scope || target.space.trashed ||
      target.app.trashed
    ) continue
    if (!owner) {
      if (await testSpace(target.space)) return
      owner = (await directory.owners(target.space))[0]
      if (!owner) throw Error('App repair needs a space owner')
    }
    await receive(
      target.space,
      owner,
      request(target.space, target.app, hit, id),
    )
    if (accepted.size > 1000) accepted.clear()
    accepted.add(id)
  }
}

export const FIXED = 'The problem you ran into is fixed.'
export const FIXING = 'Your Operator saw the problem and is fixing it.'

// Only the Operator knows whether a repair is underway. Only a verified fix
// (including one in the platform) warrants telling a person it's fixed.
export let repairMessages = async (
  scope: string,
  recent: Bundle[],
  working: (ids: string[]) => Promise<string[]>,
): Promise<Map<string, string>> => {
  let latest = new Map<string, Bundle>()
  for (let row of recent) {
    let app = String((row.during as Comp).app)
    if (!latest.has(app)) latest.set(app, row)
  }
  let messages = new Map<string, string>()
  let open = new Map<string, string>()
  for (let [app, row] of latest) {
    if (!row.archived) {
      open.set(repairId(scope, app, trackedHit(row)), app)
      continue
    }
    let reason = String((row.archived as Comp).reason ?? '')
    if (reason == 'Fixed' || reason.startsWith('Fixed by yaks.app')) {
      messages.set(app, FIXED)
    }
  }
  if (open.size) {
    for (let id of await working([...open.keys()])) {
      let app = open.get(id)
      if (app) messages.set(app, FIXING)
    }
  }
  return messages
}
