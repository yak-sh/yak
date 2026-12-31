// What a person said that commits were made on: the words each commit, or the
// task it is for, cites (@yaks/kernel `cites`). Said beside an edit to the
// lines those commits wrote, it tells whoever is changing them what was already
// asked of them. Only a person's own words are said, whole, never the replies
// they answered or an agent's account of them.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { citedBy, words } from '@yaks/memory'

type Reads = Pick<Graph, 'vocab' | 'read' | 'get'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let at = (b: Bundle) => str(comp(b, 'created').at)

/** Newest said first. */
export let newest = (said: Bundle[]): Bundle[] =>
  said.toSorted((a, b) => at(b).localeCompare(at(a)))

/** What people said that `shas` were made on, newest first. */
export let settled = async (g: Reads, shas: string[]): Promise<Bundle[]> => {
  if (!shas.length || !g.vocab.comp('commit') || !g.vocab.comp('person')) {
    return []
  }
  let commits = await g.get(shas, ['commit'])
  let from = commits.flatMap((c) => [
    c.entity.eid,
    str(comp(c, 'commit').target),
  ]).filter(Boolean)
  let cited = [...(await citedBy(g, [...new Set(from)])).values()].flat()
  let said = [...new Map(cited.map((b) => [b.entity.eid, b])).values()]
  let by = [...new Set(said.map((b) => str(comp(b, 'created').by)))]
    .filter(Boolean)
  let people = new Set(
    (by.length ? await g.get(by, ['person']) : []).filter((b) => b.person)
      .map((b) => b.entity.eid),
  )
  return newest(
    said.filter((b) =>
      people.has(str(comp(b, 'created').by)) && words(b).trim()
    ),
  )
}

/** Those words as an agent reads them: each whole, under who said it, when and
 * its id. '' for none. */
export let settledSaid = async (
  g: Reads,
  said: Bundle[],
  what = 'the lines you changed',
): Promise<string> => {
  if (!said.length) return ''
  let id = human(g.vocab)
  let by = [...new Set(said.map((b) => str(comp(b, 'created').by)))]
  let names = new Map(
    (await g.get(by, ['doc'])).map((
      b,
    ) => [b.entity.eid, str(comp(b, 'doc').title)]),
  )
  return [
    `Said before about ${what}, newest first` +
    (said.length > 1 ? ' (where two differ, the newer one holds):' : ':'),
    ...said.map((b) =>
      [
        [names.get(str(comp(b, 'created').by)), at(b).slice(0, 10), id(b)]
          .filter(Boolean).join(' · '),
        ...words(b).trim().split('\n').map((l) => `> ${l}`.trimEnd()),
      ].join('\n')
    ),
  ].join('\n\n')
}
