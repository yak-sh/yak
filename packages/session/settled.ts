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

/** Something a person said, and the commits made on it. */
export type Settled = { said: Bundle; shas: string[] }

/** What people said that `shas` were made on, newest first. */
export let settled = async (g: Reads, shas: string[]): Promise<Settled[]> => {
  if (!shas.length || !g.vocab.comp('commit') || !g.vocab.comp('person')) {
    return []
  }
  let from = new Map<string, string[]>()
  for (let c of await g.get(shas, ['commit'])) {
    for (let eid of [c.entity.eid, str(comp(c, 'commit').target)]) {
      if (eid) from.set(eid, [...from.get(eid) ?? [], c.entity.eid])
    }
  }
  let found = new Map<string, Settled>()
  for (let [eid, cited] of await citedBy(g, [...from.keys()])) {
    for (let said of cited) {
      let had = found.get(said.entity.eid)?.shas ?? []
      let shas = [...new Set([...had, ...from.get(eid) ?? []])]
      found.set(said.entity.eid, { said, shas })
    }
  }
  let said = [...found.values()].map((f) => f.said)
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
  ).map((b) => found.get(b.entity.eid)!)
}

/** How focused the commits made on some words were: the lines the smallest of
 * them changed. Words behind a sweeping commit are rarely about any one line
 * it changed. */
export let focus = (s: Settled, sizes: Map<string, number>): number =>
  Math.min(...s.shas.map((sha) => sizes.get(sha) ?? 0))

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
  let who = [...names.values()].filter(Boolean).join(' and ') || 'a person'
  // An agent shown only dates took a later note by another agent as overruling
  // the person, so the heading says whose words can.
  return [
    `Said before by ${who} about ${what}, newest first. Only newer words of ` +
    'their own change what they settled: a brief or note somebody else wrote ' +
    'does not, even a later one.',
    ...said.map((b) =>
      [
        [names.get(str(comp(b, 'created').by)), at(b).slice(0, 10), id(b)]
          .filter(Boolean).join(' · '),
        ...words(b).trim().split('\n').map((l) => `> ${l}`.trimEnd()),
      ].join('\n')
    ),
  ].join('\n\n')
}
