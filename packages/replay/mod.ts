// Session replay and heatmaps for a site's own pages, kept as the site's own
// data. A page's recorder (./record.ts, on rrweb) sends what happened in it as
// chunks; the site's door admits each (`admit`), keeps its bytes as a blob
// (`keyOf`) and writes the rows a list and a heatmap read (`rowsOf`): one
// `replay` row a page view, one `replay_click` row a click. The viewer
// (./view.ts) plays a session's chunks back and draws a page's clicks over a
// recorded snapshot of it. Rows and blobs go 90 days after their page view
// began (`forget`).
//
// What a person types is never recorded: every input's value is masked, and
// so is text in anything editable. Text is shown only inside what the site
// names as public (`Privacy.show`); everywhere else it is recorded as `*`s.
// What the site names as private (`Privacy.block`) is recorded as an empty box
// of its size. A browser asking not to be tracked is not recorded at all.
import type { Bundle } from '@yaks/graph'
import type { Objects } from '@yaks/blob'
import { eidOf } from '@yaks/graph/identity'
import { type Built, joined, line, sub } from '@yaks/query'
import { replayDoc } from './vocab.ts'
import type { Brought, Spot, View } from './heat.ts'
import { privateMeta, skipped, withoutCredentials } from './privacy.ts'

/** How long a page view's rows and events are kept. */
export let KEEP_DAYS = 90

/** Where a page view's chunks are kept, in the bucket. */
export let PREFIX = 'replay/'

export {
  BLOCKED,
  declined,
  DOOR,
  masking,
  type Privacy,
  skipped,
  TYPED,
} from './privacy.ts'

/** A click, at the page's own coordinates. `n` is its place among its page
 * view's clicks. */
export type Click = { n: number; x: number; y: number }

/** What a recorder sends: one page view's events since its last chunk, and
 * what its rows say of it. */
export type Chunk = {
  session: string
  view: string
  seq: number
  path: string
  /** the other site that linked to the page, as a host */
  from?: string
  /** when the page view began, in epoch milliseconds */
  at: number
  width: number
  height: number
  page: number
  depth: number
  clicks: Click[]
  events: { timestamp: number }[]
}

let ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
let PATH = /^\/[^?#\s]{0,199}$/
let SITE = /^[\w.:[\]-]{1,253}$/
// A page view's chunks and clicks, at most.
let CHUNKS = 10_000
let CLICKS = 1_000

let whole = (n: unknown, most = 1e6): n is number =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) <= most

/**
 * A chunk as a recorder sent it, or what is wrong with it. `skip` names paths
 * never recorded, which no chunk may name either.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(admit({ session: 'x' }), 'session is not an id')
 * ```
 */
export let admit = (raw: unknown, skip: string[] = []): Chunk | string => {
  let c = (raw ?? {}) as Record<string, unknown>
  if (typeof c.session != 'string' || !ID.test(c.session)) {
    return 'session is not an id'
  }
  if (typeof c.view != 'string' || !ID.test(c.view)) return 'view is not an id'
  if (!whole(c.seq, CHUNKS)) return 'seq is not a chunk number'
  if (typeof c.path != 'string' || !PATH.test(c.path)) {
    return 'path is not a path'
  }
  if (c.from != null && !(typeof c.from == 'string' && SITE.test(c.from))) {
    return 'from is not a site'
  }
  if (skipped(c.path, skip)) return 'path is never recorded'
  if (!whole(c.at, 1e13)) return 'at is not a time'
  for (let k of ['width', 'height', 'page'] as const) {
    if (!whole(c[k])) return `${k} is not a length`
  }
  if (typeof c.depth != 'number' || !(c.depth >= 0 && c.depth <= 1)) {
    return 'depth is not a share'
  }
  if (!Array.isArray(c.clicks) || c.clicks.length > CLICKS) {
    return 'clicks is not a list of clicks'
  }
  for (let k of c.clicks as Click[]) {
    if (!whole(k?.n, CLICKS * CHUNKS) || !whole(k.x) || !whole(k.y)) {
      return 'clicks is not a list of clicks'
    }
  }
  if (
    !Array.isArray(c.events) ||
    !c.events.every((e) => whole(e?.timestamp, 1e13))
  ) return 'events is not a list of events'
  if ((c.events as Chunk['events']).some((event) => privateMeta(event, skip))) {
    return 'path is never recorded'
  }
  let chunk = c as Chunk
  let { session, view, seq, path, from, at, width, height, page, depth } = chunk
  return {
    session,
    view,
    seq,
    path,
    ...from ? { from } : {},
    at,
    width,
    height,
    page,
    depth,
    clicks: chunk.clicks.map(({ n, x, y }) => ({ n, x, y })),
    events: chunk.events.map(withoutCredentials),
  }
}

let viewOf = eidOf(replayDoc, 'replay')
let clickOf = eidOf(replayDoc, 'replay_click')
let iso = (ms: number) => new Date(ms).toISOString()

/** The eid of a page view's `replay` row. */
export let viewEid = (view: string): string => viewOf(view)

/** Where a chunk's bytes are kept: under its session and page view, in the
 * order they were sent. */
export let keyOf = (c: Pick<Chunk, 'session' | 'view' | 'seq'>): string =>
  `${PREFIX}${c.session}/${c.view}/${String(c.seq).padStart(5, '0')}`

/** Where a page view's chunks are, every one. */
export let viewPrefix = (session: string, view: string): string =>
  `${PREFIX}${session}/${view}/`

// The words of `b` that say something.
let said = (b: Brought): Brought =>
  Object.fromEntries(Object.entries(b).filter(([, v]) => v))

/** The rows a chunk writes: its page view's and one for each click in it.
 * What `brought` its browser is written with the page view's first chunk, so
 * a link followed later in another tab does not move it. */
export let rowsOf = (c: Chunk, brought: Brought = {}): Bundle[] => {
  let view = viewEid(c.view)
  let until = Math.max(c.at, ...c.events.map((e) => e.timestamp))
  return [
    {
      entity: { eid: view },
      replay: {
        view: c.view,
        session: c.session,
        path: c.path,
        at: iso(c.at),
        until: iso(until),
        width: c.width,
        height: c.height,
        page: c.page,
        depth: c.depth,
        ...c.seq ? {} : said({ ...brought, from: c.from }),
      },
    },
    ...c.clicks.map((k) => ({
      entity: { eid: clickOf(view, String(k.n)) },
      replay_click: {
        view,
        n: k.n,
        path: c.path,
        x: k.x,
        y: k.y,
        width: c.width,
        at: iso(c.at),
      },
    })),
  ]
}

export {
  type Brought,
  PHONE,
  placed,
  reached,
  type Screen,
  screenOf,
  type Spot,
  type View,
} from './heat.ts'

/** One browser tab's page views, in the order it saw them. */
export type Session = { session: string; views: View[] }

/** Page views grouped by session, newest session first. */
export let sessionsOf = (views: View[]): Session[] => {
  let by = new Map<string, View[]>()
  for (let v of views) by.set(v.session, [...by.get(v.session) ?? [], v])
  return [...by].map(([session, all]) => ({
    session,
    views: all.toSorted((a, b) => a.at.localeCompare(b.at)),
  })).toSorted((a, b) => b.views[0].at.localeCompare(a.views[0].at))
}

/** How long a session ran, first event to last, in milliseconds. */
export let lasted = (s: Session): number =>
  Math.max(...s.views.map((v) => Date.parse(v.until))) -
  Date.parse(s.views[0].at)

/** The rows the recorder keeps, as a store answers what this package reads
 * and writes. */
export type Rows = {
  query: (line: Built) => Bundle[] | Promise<Bundle[]>
  apply: (bundles: Bundle[]) => unknown
}

/** What the door keeps a chunk with. */
export type Keeping = { rows: Rows; objects: Pick<Objects, 'put'> }

/**
 * Keep one chunk: its cleaned bytes (gzip) under `keyOf`, then its
 * rows. The bytes go first, so a row never names a chunk that is not there.
 */
export let keep = async (
  at: Keeping,
  c: Chunk,
  bytes: Uint8Array<ArrayBuffer>,
  brought?: Brought,
): Promise<void> => {
  await at.objects.put(keyOf(c), bytes)
  await at.rows.apply(rowsOf(c, brought))
}

/** The most a chunk's post may carry, gzipped. */
export let MOST = 2_000_000

let refused = (status: number, message: string) =>
  Response.json({ error: 'refused', message }, { status })

/**
 * The door a recorder posts to: one chunk, gzipped (`application/gzip`) or
 * not, admitted and kept, answered 204. What is not a chunk is refused with
 * what is wrong with it. The site asks first whether the post is one of its
 * own pages' and a person's browser's; `skip` names paths never recorded,
 * and `brought` is what the site knows of how the post's browser arrived.
 */
export let answer = async (
  req: Request,
  at: Keeping,
  skip: string[] = [],
  brought?: Brought,
): Promise<Response> => {
  if (req.method != 'POST') return refused(405, 'a chunk is posted')
  if (Number(req.headers.get('content-length') ?? 0) > MOST) {
    return refused(413, 'a chunk is too large')
  }
  let sent = new Uint8Array(await req.arrayBuffer())
  if (sent.length > MOST) return refused(413, 'a chunk is too large')
  let gzipped = req.headers.get('content-type') == 'application/gzip'
  let text = gzipped ? await gunzip(sent).catch(() => null) : sent
  if (!text) return refused(400, 'a chunk is not gzip')
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(text))
  } catch {
    return refused(400, 'a chunk is not JSON')
  }
  let chunk = admit(raw, skip)
  if (typeof chunk == 'string') return refused(400, chunk)
  let clean = new TextEncoder().encode(JSON.stringify(chunk))
  await keep(at, chunk, await gzip(clean), brought)
  return new Response(null, { status: 204 })
}

let viewsOf = (rows: Bundle[]) =>
  rows.map((r) => r.replay as View).filter(Boolean)

/** The page views since `since`, newest first, at most `limit`. */
export let recent = async (
  rows: Pick<Rows, 'query'>,
  since: Date,
  limit = 500,
): Promise<View[]> =>
  viewsOf(
    await rows.query(
      line`.replay.at>=${since.toISOString()} .order=-replay.at .limit=${limit} .fields=replay`,
    ),
  )

// Sessions read in one query, at most.
let BATCH = 50

/** What sessions are found by: any of `app`'s apps, and each other word as a
 * page view keeps it. */
export type By = Omit<Brought, 'app'> & { app?: string[] }

/** The sessions since `since` with a page view brought by what `by` says,
 * each with all its page views, newest first, at most `limit`. */
export let broughtBy = async (
  rows: Pick<Rows, 'query'>,
  since: Date,
  by: By,
  limit = 200,
): Promise<Session[]> => {
  let asked = joined([
    line`.replay.at>=${since.toISOString()}`,
    ...by.campaign ? [line`.replay.campaign=${by.campaign}`] : [],
    ...by.content ? [line`.replay.content=${by.content}`] : [],
    ...by.from ? [line`.replay.from=${by.from}`] : [],
    ...by.app?.length ? [line`.replay.app=${by.app}`] : [],
  ], '&')
  let found = viewsOf(
    await rows.query(
      line`${sub(asked)} .order=-replay.at .limit=2000 .fields=replay`,
    ),
  )
  let ids = [...new Set(found.map((v) => v.session))].slice(0, limit)
  let batches = Array.from(
    { length: Math.ceil(ids.length / BATCH) },
    (_, i) => ids.slice(i * BATCH, (i + 1) * BATCH),
  )
  let all = await Promise.all(
    batches.map((some) =>
      rows.query(
        line`.replay.session=${some} .order=-replay.at .limit=5000 .fields=replay`,
      )
    ),
  )
  return sessionsOf(viewsOf(all.flat()))
}

/** One session's page views, in order. */
export let session = async (
  rows: Pick<Rows, 'query'>,
  id: string,
): Promise<View[]> =>
  viewsOf(
    await rows.query(
      line`.replay.session=${id} .order=replay.at .limit=200 .fields=replay`,
    ),
  )

/** A page's views and clicks since `since`. */
export let heat = async (
  rows: Pick<Rows, 'query'>,
  path: string,
  since: Date,
): Promise<{ views: View[]; spots: Spot[] }> => {
  let from = since.toISOString()
  let [views, clicks] = await Promise.all([
    rows.query(
      line`.replay.path=${path}&.replay.at>=${from} .order=-replay.at .limit=2000 .fields=replay`,
    ),
    rows.query(
      line`.replay_click.path=${path}&.replay_click.at>=${from} .limit=10000 .fields=replay_click`,
    ),
  ])
  return {
    views: viewsOf(views),
    spots: clicks.map((r) => r.replay_click as Spot).filter(Boolean),
  }
}

/** A gzip of bytes. */
export let gzip = async (
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(
    await new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream!('gzip')),
    ).arrayBuffer(),
  )

/** The bytes a gzip holds, or null past `most` of them. */
export let gunzip = async (
  bytes: Uint8Array<ArrayBuffer>,
  most = 16_000_000,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  let out: Uint8Array[] = []
  let n = 0
  let reader = new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream!('gzip')).getReader()
  for (;;) {
    let { done, value } = await reader.read()
    if (done || !value) break
    n += value.length
    if (n > most) {
      await reader.cancel()
      return null
    }
    out.push(value)
  }
  let whole = new Uint8Array(n)
  let at = 0
  for (let part of out) whole.set(part, at), at += part.length
  return whole
}

/** One page view's events, every chunk's in order. A chunk that cannot be
 * read is left out. */
export let eventsOf = async (
  objects: Pick<Objects, 'list' | 'read'>,
  v: Pick<View, 'session' | 'view'>,
): Promise<unknown[]> => {
  let keys = await objects.list(viewPrefix(v.session, v.view))
  let chunks = await Promise.all(keys.map(async (key) => {
    let bytes = await objects.read(key)
    let json = bytes && await gunzip(bytes)
    if (!json) return []
    try {
      return (JSON.parse(new TextDecoder().decode(json)) as Chunk).events
        ?.map(withoutCredentials) ?? []
    } catch {
      return []
    }
  }))
  return chunks.flat()
}

/**
 * Forget the page views that began more than {@link KEEP_DAYS} before `now`,
 * at most `most` of them at once: their blobs first, then their rows, whose
 * clicks go with them. How many it forgot, so a caller can come back for more.
 */
export let forget = async (
  at: { rows: Rows; objects: Pick<Objects, 'list' | 'delete'> },
  now: Date,
  most = 200,
): Promise<number> => {
  let before = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString()
  let old = await at.rows.query(
    line`.replay.at<${before} .limit=${most} .fields=replay`,
  )
  if (!old.length) return 0
  let keys = await Promise.all(
    old.map((r) => {
      let v = r.replay as View
      return at.objects.list(viewPrefix(v.session, v.view))
    }),
  )
  await at.objects.delete(keys.flat())
  await at.rows.apply(
    old.map((r) => ({ entity: { eid: r.entity.eid }, tombstone: {} })),
  )
  return old.length
}
