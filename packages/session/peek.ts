// The end of a session as its graph holds it, for `session_peek`: where it
// stands and its newest entries, each a preview.
import {
  addressed,
  alive,
  type Bundle,
  type Comp,
  type Graph,
} from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { human } from '@yaks/id'
import { type Part, partWords } from '@yaks/markdown/structural'
import { line, whole } from '@yaks/query'
import { parse as asked, windowOf } from '@yaks/query/core'
import type { Registry } from '@yaks/render'
import { views } from '@yaks/render/views'
import { views as docViews } from '@yaks/doc/views'
import { views as taskViews } from '@yaks/task/views'
import { drawPart, plain, render, tree } from '@yaks/text'
import { CallError } from '@yaks/tools/errors'
import { SESSION } from './comp.ts'
import { sessionViews, shownIn } from './lines.ts'
import { ENTRY, OUTPUT } from './native.ts'
import { entryStatus } from './reach.ts'
import { ordered } from './state.ts'
import { parkedLine } from './wake.ts'
import { sessionFor } from './who.ts'

let str = (v: unknown): string => v == null ? '' : String(v)
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// How much of an entry a peek shows: what a session answered stays readable
// whole, and any other entry (an input that carries a whole persona, a tool's
// result) is a few lines that name the entry holding the rest.
let PREVIEW = {
  output: { maxChars: 16_384 },
  other: { maxLines: 4, maxChars: 480 },
}

let recent = async (graph: Graph, session: string, limit: number) =>
  ordered(
    await graph.read(
      line`.${ENTRY}.session=${session}&.order=-entry.seq&.limit=${limit}&*`,
    ),
  )

let registry = {
  renderers: [
    ...taskViews.renderers,
    ...docViews.renderers,
    ...views.renderers,
  ],
} as Registry

// How many rows a query's part lists when it names no limit (@yaks/ux `Part`).
let MOST = 20

// What a part names, read from the graph the session is in. A query the
// model wrote wrongly, an app's rows and an id nothing holds are no rows.
let named = async (graph: Graph, part: Part): Promise<Bundle[]> => {
  try {
    if ('id' in part) {
      let [eid] = await addressed(graph, [part.id])
      return (await graph.get([eid])).filter(alive)
    }
    if (!('query' in part) || part.app) return []
    return await graph.read(whole(
      windowOf(asked(part.query)).limit != null
        ? part.query
        : `${part.query}&.limit=${MOST}`,
    ))
  } catch {
    return []
  }
}

/** Each of `shown` in words, keyed by `partWords`: drawn by @yaks/text
 * through the registry a page draws a part with, an entity as its id, title
 * and status, a query as a list of them. A part that names nothing has no
 * key. */
export let partsSaid = async (
  graph: Graph,
  shown: Part[],
): Promise<Record<string, string>> => {
  let { vocab } = graph
  let ctx: Record<string, unknown> = {
    id: human(vocab),
    kind: (b: Bundle) => vocab.kindOf(b),
    name: (eid: string) => eid,
    when: (at: string) => at,
    show: (b: Bundle, view: string) => tree(registry, b, view, vocab, ctx),
  }
  let said = new Map<string, string>()
  await Promise.all(shown.map(async (part) => {
    let rows = 'bundle' in part ? [] : await named(graph, part)
    if (!rows.length && !('bundle' in part)) return
    said.set(
      partWords(part),
      plain(
        drawPart(registry, { ...part, view: 'Part' }, () => rows, vocab, ctx),
      ),
    )
  }))
  return Object.fromEntries(said)
}

/** What says a part `entries` show in words, for `entryBody`'s `ctx.part`. */
export let partsDrawn = async (
  graph: Graph,
  entries: Bundle[],
): Promise<(part: Part) => string | undefined> => {
  let said = await partsSaid(graph, shownIn(entries))
  return (part) =>
    Object.hasOwn(said, partWords(part)) ? said[partWords(part)] : undefined
}

let knockTargets = (row: Bundle): string[] => {
  let knock = comp(row, 'knock')
  return [knock?.target, knock?.about].filter((v) => typeof v == 'string')
}

let relatedSessions = async (graph: Graph, row: Bundle): Promise<string[]> => {
  let { vocab } = graph
  let targets = knockTargets(row)
  let tasks = targets.length
    ? await graph.read(line`.eid=${targets} .task ?claim ?created`)
    : []
  let ids = [
    ...new Set(
      [row, ...tasks].flatMap((b) =>
        vocab.refProps().map(([c, p]) => comp(b, c)?.[p])
      ).filter((v) => typeof v == 'string'),
    ),
  ]
  if (!ids.length) return []
  let sessions = await graph.read(line`.eid=${ids} .session .fields=entity`)
  return sessions.map(human(vocab)).sort()
}

let peekAt = async (call: Bundle, graph: Graph): Promise<Bundle> => {
  let id = str(argsOf(call).session)
  let session = await sessionFor(graph, id)
  if (session) return session
  let [eid] = await addressed(graph, [id])
  let row = (await graph.get([eid]))[0]
  let hint = 'Pass an S- session id.'
  if (!alive(row)) {
    throw new CallError('session', `not a session: ${id}. ${hint}`)
  }
  let name = human(graph.vocab)(row)
  let kind = row.knock ? 'knock' : graph.vocab.kindOf(row)
  let article = /^[aeiou]/.test(kind) ? 'an' : 'a'
  let related = await relatedSessions(graph, row)
  throw new CallError(
    'session',
    `not a session: ${name} is ${article} ${kind}. ` +
      (related.length ? `Related sessions: ${related.join(', ')}. ` : '') +
      hint,
  )
}

let count = (said: unknown): number => {
  let n = Number(said)
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new CallError('lines', 'lines must be a positive integer')
  }
  return Math.min(n, 256)
}

/** What a peek at the session `call` names says, `lines` entries of it where
 * the call says no number. */
export let peeked = async (
  call: Bundle,
  graph: Graph,
  lines = 40,
): Promise<string> => {
  let args = argsOf(call)
  let row = await peekAt(call, graph)
  let shown = await recent(graph, row.entity.eid, count(args.lines ?? lines))
  let status = await parkedLine(graph, row.entity.eid, row) ??
    (str(comp(row, SESSION)?.status) ||
      await entryStatus(graph, row.entity.eid))
  let part = await partsDrawn(graph, shown)
  return [
    `${human(graph.vocab)(row)} — ${status}`,
    ...shown.map((b) =>
      render(sessionViews, b, 'Line', graph.vocab, {
        full: true,
        part,
        ...OUTPUT in b ? PREVIEW.output : PREVIEW.other,
      }, 'plain')
        .trim()
    ),
  ].join('\n')
}
