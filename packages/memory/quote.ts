// What an agent handed work reads of the words the work came from. A task, a
// comment, a knock or a brief derived from what somebody said carries a `cites`
// edge to the memory marking those words (@yaks/kernel `cites`), so the graph
// holds the words once, where they were said. Whoever is handed the work is
// handed the words too, rendered here at delivery: each one whole, with who
// said it, when and where, and the line of context it was kept with.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import { MEMORY } from './comp.ts'
import { words } from './recall.ts'

type Reads = Pick<Graph, 'vocab' | 'read' | 'get'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] && typeof b[name] == 'object' ? b[name] : {}) as Comp

let str = (v: unknown): string => typeof v == 'string' ? v : ''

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
  let held = new Map(
    (await g.get([...new Set(links.map((l) => str(comp(l, 'edge').to)))]))
      .filter((b) => b[MEMORY]).map((b) => [b.entity.eid, b]),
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
 * (the session or the record it was said on), its context, then the words
 * whole, quoted line by line.
 *
 * ```ts
 * // The words this comes from, verbatim (memory_around <id> reads the turns around one):
 * //
 * // M-136 · Jeff · 2026-12-10 14:58 UTC · in S-2491
 * // Follows M-135, which asked for a Goals page.
 * // > let's drop the goals page for the moment
 * ```
 */
export let quoting = async (g: Reads, memories: Bundle[]): Promise<string> => {
  let said = memories.filter((m) => words(m).trim())
  if (!said.length) return ''
  let pointed = [
    ...new Set(
      said.flatMap((m) => [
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
    return [head, ...context ? [context] : [], ...quote].join('\n')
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
