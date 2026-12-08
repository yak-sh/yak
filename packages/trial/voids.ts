/** Whether a summary left a void: a document that `summarizes` another
 * stands in for it where a persona carried it, and an agent that still
 * opens the original after the summary stood says the summary lacks
 * something it needed. Read from the tool calls the graph records, never
 * stored.
 *
 * A summary nobody has opened the original of since has held, so far; one
 * whose original is still opened has left a void, and the calls say who
 * opened it and when. Whether it held without regressing is the other half,
 * the behaviors the original `shapes` trialed with the summary in its place
 * (./bearing.ts).
 * @module
 */
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { and, eq, gt, list, present } from '@yaks/query'

/** One summary and its original: the names an agent may open the original
 * by, and when the summary began to stand in for it. */
export type Summary = {
  summary: Eid
  original: Eid
  names: string[]
  since: string
}

/** A recorded tool call: when, its arguments, and the session it came on. */
export type Opening = { at: string; args: unknown; via?: Eid }

export type Void = {
  summary: Eid
  original: Eid
  since: string
  /** how many calls since named the original */
  reads: number
  /** how many sessions they came on */
  sessions: number
  last?: string
  holds: 'void' | 'held'
}

/// names('fec5efd1-e002-4df9-9237-a238c7e86cf0', 'M-119') -> ['fec5efd1-e002-4df9-9237-a238c7e86cf0', 'fec5efd1e0', 'M-119']
/** What an agent opens an entity by: its eid, its short handle (bare or
 * after `#`) and its number. */
export let names = (eid: Eid, human?: string): string[] => [
  eid,
  eid.replace(/-/g, '').slice(0, 10),
  ...human ? [human] : [],
]

let escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/// let s = { summary: 's', original: 'o', names: ['M-1'], since: '2026-12-01' }
/// voids([s], [{ at: '2026-12-02', args: { id: 'M-1' }, via: 'x' }, { at: '2026-12-03', args: { ids: 'M-12' } }, { at: '2026-11-30', args: { id: 'M-1' } }]).map((v) => [v.reads, v.sessions, v.holds]) -> [[1, 1, 'void']]
/// voids([s], []).map((v) => v.holds) -> ['held']
/** Each summary's reads of its original since it stood. */
export let voids = (summaries: Summary[], calls: Opening[]): Void[] =>
  summaries.map((s) => {
    let named = new RegExp(
      `(^|[^A-Za-z0-9-])(${s.names.map(escape).join('|')})(?![A-Za-z0-9])`,
    )
    let reads = calls.filter((c) =>
      c.at > s.since && named.test(JSON.stringify(c.args ?? {}))
    )
    let last = reads.map((c) => c.at).sort().at(-1)
    return {
      summary: s.summary,
      original: s.original,
      since: s.since,
      reads: reads.length,
      sessions: new Set(reads.map((c) => c.via)).size,
      ...last ? { last } : {},
      holds: reads.length ? 'void' : 'held',
    }
  })

/** The tools an agent opens an entity's text with. */
export let OPENERS = ['graph_show', 'read_open', 'persona_read']

/** Every summary in the graph and the calls that opened an entity since
 * the earliest of them stood, read from the graph. */
export let gathered = async (
  g: Graph,
  human: (b: Bundle) => string,
): Promise<{ summaries: Summary[]; calls: Opening[] }> => {
  let edges = await g.read(and(present('summarizes')))
  let originals = edges.map((e) => String((e.edge as { to: unknown }).to))
  let rows = new Map(
    (originals.length ? await g.get(originals) : []).map((b) => [
      b.entity.eid,
      b,
    ]),
  )
  let summaries = edges.map((e) => {
    let { from, to } = e.edge as { from: Eid; to: Eid }
    let at = (e.created as { at?: string } | undefined)?.at ?? ''
    let o = rows.get(to)
    return {
      summary: from,
      original: to,
      names: names(to, o && human(o)),
      since: at,
    }
  })
  let since = summaries.map((s) => s.since).sort()[0]
  if (!since) return { summaries, calls: [] }
  let tools = await g.read(
    and(present('tool'), eq('tool.name', list(...OPENERS))),
  )
  let calls = tools.length
    ? await g.read(
      and(
        eq('call.to', list(...tools.map((t) => t.entity.eid))),
        gt('created.at', since),
      ),
    )
    : []
  return {
    summaries,
    calls: calls.map((c) => ({
      at: String((c.created as { at?: unknown }).at),
      args: (c.call as { args?: unknown }).args,
      via: (c.created as { via?: Eid }).via,
    })),
  }
}
