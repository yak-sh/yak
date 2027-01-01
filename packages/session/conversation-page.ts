// Bounded, fork-aware transcript pages and independent pages of task metadata.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { type Built, joined, line, sub } from '@yaks/query'
import { toldOf } from './told.ts'
import { transcriptSegments, within } from './window.ts'

let part = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
export let pageBytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length

export type PageSection = 'entries' | 'comments' | 'sessions'
export type PageOptions = {
  before?: string
  since?: string
  context?: boolean
  limit?: number
  maxBytes?: number
  section?: PageSection
}
type Oversized = { eid: string; bytes: number }
export type Earlier = { count: number; before: string }
export type ConversationPage = {
  task?: Bundle
  comments?: Bundle[]
  sessions?: Bundle[]
  entries?: Bundle[]
  /** with `context`, each text the entries name (`sending{told}`), by its sha */
  instructions?: Record<string, string>
  /** with `context`, the names of the tools in each offer the entries name
   * (`sending{offer}`), by its sha */
  offers?: Record<string, string[]>
  earlier?: Earlier
  commentsEarlier?: Earlier
  sessionsEarlier?: Earlier
  oversized?: Oversized
  commentsOversized?: Oversized
  sessionsOversized?: Oversized
}

export let pageLimits = (
  { limit = 64, maxBytes = 65536 }: PageOptions,
): { limit: number; maxBytes: number } => {
  if (!Number.isInteger(maxBytes) || maxBytes < 2048 || maxBytes > 10485760) {
    throw new Refused('maxBytes must be an integer from 2048 to 10485760')
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 256) {
    throw new Refused('limit must be an integer from 1 to 256')
  }
  return { limit, maxBytes }
}

let count = async (g: Graph, base: Built) =>
  Number((await g.rows(line`${sub(base)} .count`))[0]?.n ?? 0)
let at = (b: Bundle) => String(part(b, 'created').at)
let newest = (a: Bundle, b: Bundle) =>
  Date.parse(at(b)) - Date.parse(at(a)) ||
  (a.entity.eid < b.entity.eid ? 1 : a.entity.eid == b.entity.eid ? 0 : -1)
// An explicit eid tie-break makes both the window and the exact remaining
// count expressible as ordinary predicates, including when timestamps tie.
let sameTime = (at: string) =>
  line`.created.at>=${at} .created.at<${
    new Date(Date.parse(at) + 1).toISOString()
  }`
let tied = (anchor: Bundle) =>
  line`${sub(sameTime(at(anchor)))} .entity.eid<${anchor.entity.eid}`
let older = (anchor: Bundle) => line`.created.at<${at(anchor)}`
let remaining = (base: Built, anchor: Bundle) =>
  joined([base, joined([older(anchor), tied(anchor)], '|')], '&')
let positions = (g: Graph, base: Built, order: string, limit: number) =>
  g.read(line`${sub(base)} .order=${order} .limit=${limit} .fields=created.at`)

let window = async (g: Graph, base: Built, limit: number, anchor?: Bundle) => {
  let head = anchor
    ? await positions(
      g,
      joined([base, tied(anchor)], '&'),
      '-entity.eid',
      limit,
    )
    : []
  let room = limit - head.length
  if (!room) return head
  let rest = anchor ? joined([base, older(anchor)], '&') : base
  let sample = await positions(
    g,
    line`${sub(rest)} .created.at`,
    '-created.at',
    room,
  )
  if (sample.length < room) return [...head, ...sample.sort(newest)]
  // The sample's last timestamp may straddle the page. Seek that tie in eid
  // order rather than using the storage engine's implicit tie-break.
  let cutoff = at(sample.at(-1)!)
  let newer = sample.filter((b) => at(b) != cutoff).sort(newest)
  let tail = await positions(
    g,
    line`${sub(rest)} ${sub(sameTime(cutoff))}`,
    '-entity.eid',
    room - newer.length,
  )
  return [...head, ...newer, ...tail]
}

let commentsOf = (task: string) => line`.comment.target=${task} .created.at`

// Use bounded identity reads for membership; never load linked session bodies
// to plan a transcript page.
let linksOf = async function* (g: Graph, task: string) {
  if (!g.vocab.comp('contains')) return
  let last = ''
  for (;;) {
    let links = await g.read(
      line`.contains .edge.from=${task} ${
        sub(last ? line`.entity.eid>${last}` : line``)
      } .order=entity.eid .fields=edge.to .limit=64`,
    )
    let ids = links.map((b) => String(part(b, 'edge').to))
    if (ids.length) yield line`.entity.eid=${ids} .session`
    if (links.length < 64) return
    last = links.at(-1)!.entity.eid
  }
}

// One shared ancestor contributes its longest prefix once.
let transcriptQueries = async (g: Graph, roots: string[], since?: string) => {
  let ranges = new Map<string, number>()
  for (let id of roots) {
    for (let s of await transcriptSegments(g, id)) {
      ranges.set(
        s.session,
        Math.max(ranges.get(s.session) ?? -Infinity, s.through),
      )
    }
  }
  let arms = [...ranges].map(([session, through]) =>
    within({ session, through })
  )
  let queries = []
  // Keep predicates below the store's bind and expression limits.
  for (let i = 0; i < arms.length; i += 24) {
    queries.push(
      line`(${sub(joined(arms.slice(i, i + 24), '|'))}) .created.at ${
        sub(since ? line`.created.at>=${since}` : line``)
      }`,
    )
  }
  return queries
}

let heading = async (g: Graph, options: PageOptions) => {
  if (!options.before) return undefined
  let eid = (await g.address([options.before])).get(options.before) ??
    options.before
  let [row] = await g.get([eid], ['created'])
  if (row?.created) return row
  throw new Refused('before must name a row in this page’s section')
}

type Sent = Pick<ConversationPage, 'instructions' | 'offers'>

// What an ask names of what its model was sent that the page doesn't hold yet.
// Asks repeat the same texts, so a page holds each once.
let sentBy = async (g: Graph, row: Bundle, held: Sent): Promise<Sent> => {
  let { told, offer } = part(row, 'sending')
  let sent: Sent = {}
  if (typeof told == 'string' && held.instructions?.[told] == null) {
    let text = (await toldOf(g, [told])).get(told)
    if (text != null) sent.instructions = { [told]: text }
  }
  if (typeof offer == 'string' && !held.offers?.[offer]) {
    let [kept] = await g.get([offer], ['offer'])
    let tools = part(kept, 'offer').tools as { name: string }[] | undefined
    if (tools) sent.offers = { [offer]: tools.map((t) => t.name) }
  }
  return sent
}

let stub = (row: Bundle, extra = {}) => ({ entity: row.entity, ...extra })

let fill = async (
  g: Graph,
  answer: ConversationPage,
  queries: Built[],
  section: PageSection,
  options: PageOptions,
  reservedBytes = 0,
) => {
  let { limit = 64, maxBytes = 65536 } = options
  let anchor = await heading(g, options)
  if (anchor) {
    let matched = await Promise.all(
      queries.map((base) =>
        count(g, line`${sub(base)} .entity.eid=${anchor.entity.eid}`)
      ),
    )
    if (!matched.some(Boolean)) {
      throw new Refused('before must name a row in this page’s section')
    }
  }
  let rows: Bundle[] = []
  for (let base of queries) {
    rows = [...rows, ...await window(g, base, limit, anchor)].sort(newest)
      .slice(0, limit)
  }
  let accepted: Bundle[] = answer[section] = []
  let size = pageBytes(answer)
  for (let position of rows) {
    let [row] = await g.get([position.entity.eid])
    if (!row) continue
    let { sending: _, ...withoutSending } = row
    let full = section != 'entries' || options.context ? row : withoutSending
    let sent = section == 'entries' && options.context
      ? await sentBy(g, row, answer)
      : {}
    let extra = pageBytes(full) + Number(accepted.length > 0) +
      (Object.keys(sent).length ? pageBytes(sent) : 0)
    // Reserve continuation metadata so a byte-limited page can always advance.
    let cursor = pageBytes({
      earlier: { count: Number.MAX_SAFE_INTEGER, before: position.entity.eid },
    }) - 1
    if (size + extra + cursor + reservedBytes > maxBytes) {
      if (accepted.length) break
      let bare = pageBytes({ [section]: [] }) + extra + cursor + reservedBytes
      if (bare > maxBytes) {
        answer.oversized = { eid: position.entity.eid, bytes: bare }
        break
      }
      // A large first entry may use the whole page. The task's metadata is
      // still available in the comments and sessions sections.
      for (let key of Object.keys(answer)) {
        if (key != section) delete answer[key as keyof ConversationPage]
      }
      size = bare - extra - cursor - reservedBytes
    }
    size += extra
    accepted.push(full)
    if (sent.instructions) {
      answer.instructions = { ...answer.instructions, ...sent.instructions }
    }
    if (sent.offers) answer.offers = { ...answer.offers, ...sent.offers }
  }
  let last = accepted.at(-1)
  if (!last) return answer
  let n = 0
  for (let base of queries) n += await count(g, remaining(base, last))
  if (n) answer.earlier = { count: n, before: last.entity.eid }
  return answer
}

/** The cursor advances only past rows actually returned. A blocking row reports
 * the size needed to retry the same request; it never becomes the next cursor. */
export let conversationPage = async (
  g: Graph,
  row: Bundle,
  options: PageOptions = {},
  reservedBytes = 0,
): Promise<ConversationPage> => {
  let { maxBytes } = pageLimits(options)
  let section = options.section ?? 'entries'
  let task = row.entity.eid
  let answer: ConversationPage = {}
  if (!row.task) {
    if (section != 'entries') {
      throw new Refused('Name a task to page its comments or sessions')
    }
    answer.sessions = [
      pageBytes(row) <= maxBytes / 4
        ? row
        : stub(row, { session: {}, truncated: true }),
    ]
    return await fill(
      g,
      answer,
      await transcriptQueries(g, [task], options.since),
      section,
      options,
      reservedBytes,
    )
  }
  let comments = g.vocab.comp('comment') ? [commentsOf(task)] : []
  if (section == 'comments') {
    return await fill(g, answer, comments, section, options, reservedBytes)
  }
  let sessions: Built[] = []
  for await (let base of linksOf(g, task)) sessions.push(base)
  if (section == 'sessions') {
    return await fill(g, answer, sessions, section, options, reservedBytes)
  }
  let roots: string[] = []
  for (let base of sessions) {
    roots.push(
      ...(await g.read(line`${sub(base)} .fields=entity.eid`)).map((b) =>
        b.entity.eid
      ),
    )
  }
  answer.task = pageBytes(row) <= maxBytes / 4
    ? row
    : stub(row, { task: {}, truncated: true })
  // Metadata gets its own cursors; its bodies cannot crowd out the transcript.
  for (
    let [key, queries, cursor, oversized] of [
      ['comments', comments, 'commentsEarlier', 'commentsOversized'],
      ['sessions', sessions, 'sessionsEarlier', 'sessionsOversized'],
    ] as const
  ) {
    let page = await fill(g, {}, queries, key, {
      limit: 8,
      maxBytes: Math.floor(maxBytes / 4),
    })
    let part = { [key]: page[key], [cursor]: page.earlier }
    if (page.oversized) answer[oversized] = page.oversized
    Object.assign(answer, part)
  }
  return await fill(
    g,
    answer,
    await transcriptQueries(g, roots, options.since),
    section,
    options,
    reservedBytes,
  )
}
