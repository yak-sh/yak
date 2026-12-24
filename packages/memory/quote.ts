// What an agent handed work reads of the words the work came from. A task, a
// comment, a knock or a brief derived from what somebody said carries a `cites`
// edge to the memory marking those words (@yaks/kernel `cites`), or to the
// person's transcript entry itself, so the graph holds the words once, where
// they were said. Whoever is handed the work is handed the words too, rendered
// here at delivery: each one whole, with who said it, when and where, the line
// of context it was kept with, and what it answers. A person's entry carries
// `answers` edges to the replies it answered (@yaks/session ./answering.ts),
// so "those sound good" is read after the proposal it approved.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import { MEMORY } from './comp.ts'
import { words } from './recall.ts'

/** The relation from a person's words to a reply they answer
 * (@yaks/kernel). */
export let ANSWERS = 'answers'

type Reads = Pick<Graph, 'vocab' | 'read' | 'get'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] && typeof b[name] == 'object' ? b[name] : {}) as Comp

let str = (v: unknown): string => typeof v == 'string' ? v : ''

// Of `bs`, the eids of those a person wrote: the writers that are people.
let persons = async (g: Reads, bs: Bundle[]): Promise<Set<Eid>> => {
  let by = [...new Set(bs.map((b) => str(comp(b, 'created').by)))]
    .filter(Boolean)
  return new Set(
    (by.length ? await g.get(by) : []).filter((b) => b.person)
      .map((b) => b.entity.eid),
  )
}

// A person's own words, cited without being marked: a transcript entry with
// words, written by a person, that is no model's reply, or their comment.
let spoken = (b: Bundle, people: Set<Eid>): boolean =>
  !!(b.entry || b.comment) && !b.output && !b.result && !!words(b).trim() &&
  people.has(str(comp(b, 'created').by))

/** What each of `eids` answers (`answers` edges), oldest first, by eid. */
export let answersOf = async (
  g: Reads,
  eids: Eid[],
): Promise<Map<Eid, Bundle[]>> => {
  let out = new Map<Eid, Bundle[]>()
  if (!eids.length || !g.vocab.comp(ANSWERS) || !g.vocab.comp('edge')) {
    return out
  }
  let links = await g.read(line`.edge.from=${eids} .${ANSWERS} *`)
  let replies = new Map(
    (await g.get([...new Set(links.map((l) => str(comp(l, 'edge').to)))]))
      .filter((b) => !b.tombstone).map((b) => [b.entity.eid, b]),
  )
  for (let l of links) {
    let r = replies.get(str(comp(l, 'edge').to))
    let on = str(comp(l, 'edge').from)
    if (r) out.set(on, [...out.get(on) ?? [], r])
  }
  let seq = (b: Bundle) => Number(comp(b, 'entry').seq ?? 0)
  for (let rs of out.values()) rs.sort((a, b) => seq(a) - seq(b))
  return out
}

/** The memories each of `from` cites, by citing entity, oldest said first. */
export let citedBy = async (
  g: Reads,
  from: Eid[],
): Promise<Map<Eid, Bundle[]>> => {
  let out = new Map<Eid, Bundle[]>()
  if (!from.length || !g.vocab.comp('cites') || !g.vocab.comp('edge')) {
    return out
  }
  let links = await g.read(line`.edge.from=${from} .cites *`)
  let to = await g.get([...new Set(links.map((l) => str(comp(l, 'edge').to)))])
  let people = await persons(g, to)
  let held = new Map(
    to.filter((b) => b[MEMORY] || spoken(b, people))
      .map((b) => [b.entity.eid, b]),
  )
  for (let l of links) {
    let m = held.get(str(comp(l, 'edge').to))
    let on = str(comp(l, 'edge').from)
    if (m) out.set(on, [...out.get(on) ?? [], m])
  }
  let at = (b: Bundle) => str(comp(b, 'created').at)
  for (let ms of out.values()) ms.sort((a, b) => at(a).localeCompare(at(b)))
  return out
}

/** When words were said, to the minute. */
let when = (at: string): string =>
  at ? `${at.slice(0, 10)} ${at.slice(11, 16)} UTC` : ''

/**
 * Memories as an agent handed the work reads them, or '' for none: under one
 * line saying what they are, each memory's id, who said it, when, and where
 * (the session or the record it was said on), its context, each reply it
 * answers ({@link answersOf}), then the words whole, quoted line by line.
 *
 * ```ts
 * // The words this comes from, verbatim (memory_around <id> reads the turns around one):
 * //
 * // M-136 · Jeff · 2026-12-10 14:58 UTC · in S-2491
 * // Follows M-135, which asked for a Goals page.
 * // In answer to #11d35ec949 · S-2491 · 2026-12-10 14:57 UTC:
 * // > > The Goals page lists each goal with its measure.
 * // > let's drop the goals page for the moment
 * ```
 */
export let quoting = async (g: Reads, memories: Bundle[]): Promise<string> => {
  let said = memories.filter((m) => words(m).trim())
  if (!said.length) return ''
  let answers = await answersOf(g, said.map((m) => m.entity.eid))
  let replies = [...answers.values()].flat()
  let pointed = [
    ...new Set(
      [...said, ...replies].flatMap((m) => [
        str(comp(m, 'created').by),
        str(comp(m, 'entry').session),
        str(comp(m, 'comment').target),
      ]).filter(Boolean),
    ),
  ]
  let names = new Map(
    (await g.get(pointed)).map((b) => [
      b.entity.eid,
      (b.person && str(comp(b, 'doc').title)) || human(g.vocab)(b),
    ]),
  )
  let name = (eid: string) => names.get(eid) ?? eid
  // A reply the words answer, before them: where and when it was said, then
  // its words whole, quoted a level deeper.
  let reply = (r: Bundle) => [
    `In answer to ${
      [
        human(g.vocab)(r),
        name(str(comp(r, 'entry').session)),
        when(str(comp(r, 'created').at)),
      ].filter(Boolean).join(' · ')
    }:`,
    ...words(r).trim().split('\n').map((l) => `> > ${l}`.trimEnd()),
  ]
  let one = (m: Bundle) => {
    let session = str(comp(m, 'entry').session)
    let target = str(comp(m, 'comment').target)
    let by = str(comp(m, 'created').by)
    let head = [
      human(g.vocab)(m),
      by && name(by),
      when(str(comp(m, 'created').at)),
      session ? `in ${name(session)}` : target ? `on ${name(target)}` : '',
    ].filter(Boolean).join(' · ')
    let context = str(comp(m, MEMORY).context).trim()
    let quote = words(m).trim().split('\n').map((l) => `> ${l}`.trimEnd())
    return [
      head,
      ...context ? [context] : [],
      ...(answers.get(m.entity.eid) ?? []).flatMap(reply),
      ...quote,
    ].join('\n')
  }
  return [
    'The words this comes from, verbatim (memory_around <id> reads the turns around one):',
    ...said.map(one),
  ].join('\n\n')
}

/** What each of `from` cites, rendered ({@link quoting}): only those that
 * cite a memory are in the map. */
export let quotes = async (
  g: Reads,
  from: Eid[],
): Promise<Map<Eid, string>> => {
  let out = new Map<Eid, string>()
  for (let [eid, ms] of await citedBy(g, from)) {
    let text = await quoting(g, ms)
    if (text) out.set(eid, text)
  }
  return out
}

/** The memories named by `ids`, rendered ({@link quoting}); '' where none is
 * a memory. */
export let quoted = async (g: Reads, ids: string[]): Promise<string> =>
  ids.length
    ? await quoting(g, (await g.get(ids)).filter((b) => b[MEMORY]))
    : ''
