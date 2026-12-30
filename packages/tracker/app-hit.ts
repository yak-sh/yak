// App tracker occurrences and the legacy app-store rows they replace.
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

export type Broke = {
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
  // The conversation whose transcript holds it, where an app's store does.
  entry?: { session?: string }
}
/** A row an app's own store keeps, in the shape a line reads. A transcript's
 * failure carries no time of its own, so it is dated by when it was written. */
export let storedHit = (kind: 'exception' | 'error', row: Bundle): Hit => {
  let hit = { kind, ...row } as unknown as Hit
  let at = (row.created as { at?: string } | undefined)?.at
  return at && !hit[kind]?.at ? { ...hit, [kind]: { ...hit[kind], at } } : hit
}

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
// browser arrives as `<source>:<line>` already (@yaks/tracker/page through
// apps.ts `broken`); one thrown in a page's own code arrives as a JS stack,
// whose frames say the same with a column after them.
//
// Only an address counts — a file the app serves, `/recipes/index.html:42`.
// A break on the way in has a stack too, but its frames are inside the
// kernel's own bundle, and `…/.wrangler/tmp/dev-Z7MP9l/index.js:12341` is
// not a place the person can open. No spot leaves the card its request,
// which for a route that threw is the useful half anyway.
let AT = /([^\s()]+?):(\d+)(?::\d+)?(?=[^\d/]|$)/

// A release serves its files below `api/assets/<release>/` (@yaks/serving/asset-url), and
// the person wrote `app.js`, not that: the place names the file they open.
let RELEASED = /\/api\/assets\/[0-9a-f-]{36}\//

export let spot = (stack?: string | null): string => {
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

export let broke = (h: Hit): Broke => h.exception ?? h.error ?? {}

// Where a break happened, as its line names it: the file and line where there
// is one ({@link spot}), the route where there is not.
export let where = (hit: Hit): string => {
  let e = broke(hit)
  if (e.request?.startsWith('release draft ')) return e.request
  return spot(e.stack) || e.request || hit.doc?.title || e.code || ''
}

// What a break said.
export let said = (hit: Hit): string =>
  broke(hit).message || hit.content?.body || ''

/** What served a break, as a line says it: a draft's preview, a preview of
 * a release, or the live release by version. */
export let served = (hit: Hit): string => {
  let { preview, draft, version } = broke(hit)
  if (draft) return `preview of draft ${draft}`
  if (preview) return version != null ? `preview of v${version}` : 'preview'
  return version ? `v${version}` : ''
}

// What makes two occurrences one break: the same facet at the same place with
// the same message, served by the same draft's preview or the live app. A
// page that threw on every load is one thing to fix. A later release missing
// the same file needs its own recovery request.
export let same = (hit: Hit): string => {
  let { file, version, preview, draft } = broke(hit)
  let key = `${hit.exception ? 'exception' : 'error'} ${where(hit)} ${
    said(hit)
  }${preview ? ` in ${draft ?? 'preview'}` : ''}`
  return file ? JSON.stringify([key, file.split(/[?#]/, 1)[0], version]) : key
}

export let reportId = (app: string, key: string, index?: number): string =>
  derivedEid(JSON.stringify(['app report', app, key, index]))
