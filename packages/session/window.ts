/** Bounded, fork-aware transcript queries. This does not change model history. */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { type Built, line, sub } from '@yaks/query'
import { UnknownSession } from './unknown.ts'

export type TranscriptWindow = {
  /** Entry identity, not a global entity number. Absent means the newest page. */
  anchor?: Eid
  edge?: 'start' | 'end'
  /** The page that ends just before this entry, to read back a page at a
   * time: pass a page's first entry for the one before it. */
  before?: Eid
  /** Number of entry bodies to load, clamped to 1..256. */
  limit?: number
}
export type TranscriptPage = {
  entries: Bundle[]
  before: boolean
  after: boolean
  /** Logical entry counts, including unloaded fork ancestors. */
  total?: number
  /** Zero-based index of the first entry in this page. */
  offset?: number
}
export type TranscriptPlan = Omit<TranscriptPage, 'entries'> & {
  queries: Built[]
}
export type Segment = { session: Eid; through: number }
type Position = { entity: { eid: Eid }; entry: Comp }

/** A fork contributes a bounded prefix of each ancestor, followed by local rows. */
export let transcriptSegments = async (
  g: Graph,
  session: Eid,
): Promise<Segment[]> => {
  let segments: Segment[] = [], seen = new Set<Eid>(), through = Infinity
  while (!seen.has(session)) {
    seen.add(session)
    let [row] = await g.read(
      line`.entity.eid=${session}&.session&.fields=${[
        'entity.eid',
        ...g.vocab.comp('fork') ? ['fork.from'] : [],
      ]}`,
    )
    if (!row) throw new UnknownSession(session)
    segments.unshift({ session, through })
    let from = (row.fork as Comp | undefined)?.from
    if (!from) break
    let [anchor] = await g.get([String(from)], ['entry'])
    if (!anchor?.entry) break
    let entry = anchor.entry as Comp
    session = String(entry.session)
    through = Math.min(through, Number(entry.seq))
  }
  return segments
}
/** The query for one segment of a transcript: its session's entries, up to
 * where a fork left it. */
export let within = (s: Segment): Built =>
  Number.isFinite(s.through)
    ? line`.entry.session=${s.session}&.entry.seq<=${s.through}`
    : line`.entry.session=${s.session}`

/** A page's start past `eid`, in segment `s` read in seq's order. Every
 * entry holds its seq, and saying so where {@link within} does not lets the
 * page start at the anchor's seq (@yaks/sql `seekOf`), where it walked the
 * session from its newest line on every page. Said here rather than in
 * `within`: a test beside every query of a segment is paid on each row they
 * read. */
export let past = (s: Segment, eid: Eid): Built =>
  Number.isFinite(s.through)
    ? line`&.after=${eid}`
    : line`&.entry.seq&.after=${eid}`

/** A transcript's newest entries, oldest first, read back through its
 * segments a page at a time until `enough` holds of what was read, or to its
 * start (`whole`): what a turn reads costs the turn, not every line the
 * transcript ever held. */
export let transcriptBack = async (
  g: Graph,
  session: Eid,
  enough: (entries: Bundle[]) => boolean | Promise<boolean>,
): Promise<{ entries: Bundle[]; whole: boolean }> => {
  let segs = await transcriptSegments(g, session)
  let read: Bundle[] = [], i = segs.length - 1, size = 32
  let after: Eid | undefined
  while (i >= 0) {
    let page = line`${sub(within(segs[i]))}&.order=-entry.seq&.limit=${size}`
    let rows = await g.read(
      after
        ? line`${sub(page)}${sub(past(segs[i], after))}&*`
        : line`${sub(page)}&*`,
    )
    read.push(...rows)
    if (rows.length < size) i--, after = undefined
    else after = rows.at(-1)!.entity.eid
    if (i >= 0 && await enough(read.toReversed())) {
      return { entries: read.toReversed(), whole: false }
    }
    size *= 2
  }
  return { entries: read.toReversed(), whole: true }
}

/** Only positions are read while locating a page: no old content/blob bodies. */
export let transcriptPlan = async (
  g: Graph,
  session: Eid,
  request: TranscriptWindow = {},
): Promise<TranscriptPlan> => {
  let size = Math.max(1, Math.min(256, Math.floor(request.limit ?? 64)))
  if (!Number.isFinite(size)) {
    throw new Error('Invalid transcript window limit')
  }
  let segments = await transcriptSegments(g, session)
  let anchor: { segment: number; seq: number } | undefined
  let at = request.before ?? (request.edge ? undefined : request.anchor)
  if (at) {
    let [row] = await g.get([at], ['entry'])
    let entry = row?.entry as Comp | undefined
    let segment = segments.findIndex((s) =>
      s.session == entry?.session && Number(entry.seq) <= s.through
    )
    if (segment >= 0) anchor = { segment, seq: Number(entry!.seq) }
  }
  let positions = async (
    direction: 'before' | 'after',
    n: number,
  ): Promise<Position[]> => {
    let found: Position[] = []
    let indices = segments.map((_, i) => i)
    if (direction == 'before') indices.reverse()
    for (let i of indices) {
      if (
        anchor &&
        (direction == 'before' ? i > anchor.segment : i < anchor.segment)
      ) continue
      let at = within(segments[i])
      let bound = !anchor || i != anchor.segment
        ? at
        : direction == 'before'
        ? line`${sub(at)}&.entry.seq<${anchor.seq}`
        : line`${sub(at)}&.entry.seq>=${anchor.seq}`
      let order = direction == 'before'
        ? line`.order=-entry.seq`
        : line`.order=entry.seq`
      let rows = await g.read(
        line`${sub(bound)}&.fields=entry.session,entry.seq&${
          sub(order)
        }&.limit=${n - found.length}`,
      )
      found.push(...rows as Position[])
      if (found.length >= n) break
    }
    return found
  }
  let chosen: Position[], before: boolean, after: boolean
  if (anchor && request.before) {
    chosen = await positions('before', size + 1)
    before = chosen.length > size
    after = true
    chosen = chosen.slice(0, size).reverse()
  } else if (anchor) {
    let left = await positions('before', Math.floor(size / 2) + 1)
    let right = await positions(
      'after',
      size - Math.min(left.length, Math.floor(size / 2)) + 1,
    )
    // Near the end, use unused right-hand capacity for older entries.
    let leftSize = size -
      Math.min(
        right.length,
        size - Math.min(left.length, Math.floor(size / 2)),
      )
    if (leftSize > Math.floor(size / 2)) {
      left = await positions('before', leftSize + 1)
    }
    let rightSize = size - Math.min(left.length, leftSize)
    before = left.length > leftSize
    after = right.length > rightSize
    chosen = [
      ...left.slice(0, leftSize).reverse(),
      ...right.slice(0, rightSize),
    ]
  } else {
    let start = request.edge == 'start'
    chosen = await positions(start ? 'after' : 'before', size + 1)
    before = !start && chosen.length > size
    after = start && chosen.length > size
    chosen = chosen.slice(0, size)
    if (!start) chosen.reverse()
  }
  // Bound subscriptions to the page's entry intervals. Membership/updates still
  // travel through ordinary graph queries, API subscriptions and sync frames.
  let queries: Built[] = []
  for (let s of segments) {
    let own = chosen.filter((r) => r.entry.session == s.session)
    if (!own.length) continue
    let low = Number(own[0].entry.seq), high = Number(own.at(-1)!.entry.seq)
    queries.push(
      line`${
        sub(within(s))
      }&.entry.seq>=${low}&.entry.seq<=${high}&.order=entry.seq&.limit=${size}&*`,
    )
  }
  // Count metadata, not bodies. Fork segments are disjoint logical ranges.
  const counts = await Promise.all(
    segments.map(async (s) =>
      Number((await g.rows(line`${sub(within(s))}&.count`))[0]?.n ?? 0)
    ),
  )
  let offset = 0
  if (chosen.length) {
    const first = chosen[0]
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]
      if (segment.session == first.entry.session) {
        offset += Number(
          (await g.rows(
            line`${sub(within(segment))}&.entry.seq<${
              Number(first.entry.seq)
            }&.count`,
          ))[0]?.n ?? 0,
        )
        break
      }
      offset += counts[i]
    }
  }
  return {
    queries,
    before,
    after,
    total: counts.reduce((a, b) => a + b, 0),
    offset,
  }
}

export let transcriptWindow = async (
  g: Graph,
  session: Eid,
  request?: TranscriptWindow,
): Promise<TranscriptPage> => {
  let plan = await transcriptPlan(g, session, request)
  return {
    entries: (await Promise.all(plan.queries.map((q) => g.read(q)))).flat(),
    before: plan.before,
    after: plan.after,
    total: plan.total,
    offset: plan.offset,
  }
}

/** Latest reported usage in a logical fork transcript, without reading prose. */
export let transcriptUsage = async (
  g: Graph,
  session: Eid,
): Promise<Bundle[]> => {
  for (let segment of (await transcriptSegments(g, session)).reverse()) {
    let rows = await g.read(
      line`${
        sub(within(segment))
      }&.ask&.usage&.fields=ask.to,ask.through,usage.input_tokens,usage.output_tokens,usage.total_tokens,usage.cached_tokens,usage.reasoning_tokens,usage.context_tokens&.order=-entry.seq&.limit=1`,
    )
    if (rows.length) return rows
  }
  return []
}
