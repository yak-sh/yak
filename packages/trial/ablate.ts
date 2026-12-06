/** Instruction pruning: a behavior round that sets a persona as worn against
 * the same persona with one of its documents left out, one variant per
 * document, and, given a model's own guidance, against the persona with the
 * deletions and additions it names. The round's bar names the whole persona
 * as the current setup (./verdict.ts), so a deletion is kept only where its
 * variant is no worse.
 * @module
 */
import type { Bundle } from '@yaks/graph'
import type { Worn } from '@yaks/persona'
import type { RoundFile } from './skill.ts'

/** What a model's migration guidance says of a persona: the documents it no
 * longer needs, by id, and text it asks to add. */
export type Guidance = { drop?: string[]; add?: string }

export type Ablation = {
  worn: Worn
  /** the persona as text (@yaks/persona `voice`) */
  say: (worn: Worn) => string
  /** a document's short id (@yaks/id `human`) */
  id: (b: Bundle) => string
  /** the persona's id and a version of its text, keying every variant so
   * another persona's ablation never restates this one's */
  version: string
  /** the round file whose cases, model and skill the round reuses */
  suite: RoundFile
  key: string
  cases?: string[]
  runs?: number
  drop: number
  rise: number
  guided?: Guidance
}

let without = (worn: Worn, gone: (b: Bundle) => boolean): Worn => ({
  ...worn,
  contains: worn.contains.filter((b) => !gone(b)),
})

/// let doc = (eid: string, title: string) => ({ entity: { eid }, doc: { title, body: title } })
/// let worn = { persona: doc('p', 'P'), contains: [doc('a', 'A'), doc('b', 'B')], names: [], tools: [], queries: [] } as never
/// let say = (w: { contains: { entity: { eid: string } }[] }) => w.contains.map((b) => b.entity.eid).join('')
/// let suite = { key: 's', title: 'S', skill: 'standing', output: ['behavior'], behavior: true, cases: [{ key: 'c', title: 'C', body: '' }] }
/// ablated({ worn, say, id: (b) => b.entity.eid, version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2 }).variants!.map((v) => [v.key, v.body]) -> [['N-1@x.whole', 'ab'], ['N-1@x.-a', 'b'], ['N-1@x.-b', 'a']]
/** The round file of one ablation: the whole persona, then one variant
 * without each document it contains, then the guided variant. */
export let ablated = (o: Ablation): RoundFile => {
  let whole = `${o.version}.whole`
  let guided = o.guided && {
    key: `${o.version}.guided`,
    title: `${o.version}, as the model's guidance prunes it`,
    body: [
      o.say(without(o.worn, (b) => (o.guided!.drop ?? []).includes(o.id(b)))),
      ...o.guided.add ? [o.guided.add] : [],
    ].join('\n\n'),
    from: whole,
  }
  let variants: NonNullable<RoundFile['variants']> = [
    { key: whole, title: `${o.version} as worn`, body: o.say(o.worn) },
    ...o.worn.contains.map((doc) => ({
      key: `${o.version}.-${o.id(doc)}`,
      title: `${o.version} without ${o.id(doc)}`,
      body: o.say(without(o.worn, (b) => b.entity.eid == doc.entity.eid)),
      from: whole,
    })),
    ...guided ? [guided] : [],
  ]
  // By default the behavior cases: a whole benchmark (the recall case) runs
  // only where it is named, as it costs as much as all of them many times
  // over, and a qualitative case is matched, never run.
  let cases = o.cases ??
    (o.suite.cases ?? []).filter((c) => c.behavior).map((c) => c.key)
  return {
    key: o.key,
    title: `Ablation of ${o.version}`,
    skill: o.suite.skill,
    output: o.suite.output,
    behavior: true,
    ...o.suite.using ? { using: o.suite.using } : {},
    bar: { against: whole, drop: o.drop, rise: o.rise },
    variants,
    cases: (o.suite.cases ?? []).filter((c) => cases.includes(c.key)),
    plan: {
      variants: variants.map((v) => v.key),
      cases,
      personas: [false],
      runs: o.runs ?? 1,
    },
  }
}
