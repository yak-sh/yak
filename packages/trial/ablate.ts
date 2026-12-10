/** Instruction pruning: a behavior round that sets a persona as worn against
 * the same persona with a group of its documents left out, one variant per
 * group (each document alone unless `groups` says otherwise: a bisection,
 * ./bearing.ts, leaves out halves), and, given a model's own guidance,
 * against the persona with the deletions and additions it names. The round's bar names the whole persona
 * as the current setup (./verdict.ts), so a deletion is kept only where its
 * variant is no worse.
 *
 * Each variant says what adopting it writes (`variant{sets}`): the whole
 * persona nothing, a variant without a document the `contains` taken off the
 * edge that includes it, and the guided variant those edges' and its added
 * text after the persona's own. The round names the suite's cases by key and
 * carries none of them.
 * @module
 */
import type { Bundle, Eid } from '@yaks/graph'
import type { Worn } from '@yaks/persona'
import type { RoundFile, Using } from './skill.ts'

/** What a model's migration guidance says of a persona: the documents it no
 * longer needs, by id, and text it asks to add. */
export type Guidance = { drop?: string[]; add?: string }

export type Ablation = {
  worn: Worn
  /** the persona as text (@yaks/persona `voice`) */
  say: (worn: Worn) => string
  /** a document's short id (@yaks/id `human`) */
  id: (b: Bundle) => string
  /** each contained document's eid → the `contains` edge that includes it,
   * from the persona or a persona it includes */
  edges: Map<Eid, Eid>
  /** the persona's id and a version of its text, keying every variant so
   * another persona's ablation never restates this one's */
  version: string
  /** the round file whose cases, model and skill the round reuses */
  suite: RoundFile
  /** the model asked, in place of the suite's: the one its cases tell parts
   * apart on (./calibrate.ts) */
  using?: Using
  /** the documents each variant leaves out, by eid; each contained
   * document alone where absent */
  groups?: Eid[][]
  key: string
  cases?: string[]
  runs?: number
  drop: number
  rise: number
  guided?: Guidance
  /** a bisection's step: its bar is a probe, so a win adopts nothing */
  probe?: boolean
}

/** A variant's key and title for the group it leaves out: its documents'
 * ids where they are few, else how many and a hash of them, so the key stays
 * short and the same group always has the same key. */
/// left(['M-1']) -> { key: '-M-1', title: 'M-1' }
/// left(['M-1', 'M-2']) -> { key: '-M-1+M-2', title: 'M-1, M-2' }
/// left(['a', 'b', 'c', 'd', 'e']).key -> '-5x5f9b6934'
export let left = (ids: string[]): { key: string; title: string } => {
  if (ids.length <= 3) {
    return { key: `-${ids.join('+')}`, title: ids.join(', ') }
  }
  let h = 0x811c9dc5
  for (let c of ids.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  return {
    key: `-${ids.length}x${(h >>> 0).toString(16).padStart(8, '0')}`,
    title: `${ids.length} documents: ${ids.join(', ')}`,
  }
}

let without = (worn: Worn, gone: (b: Bundle) => boolean): Worn => ({
  ...worn,
  contains: worn.contains.filter((b) => !gone(b)),
})

/// let doc = (eid: string, title: string) => ({ entity: { eid }, doc: { title, body: title } })
/// let worn = { persona: doc('p', 'P'), contains: [doc('a', 'A'), doc('b', 'B')], names: [], tools: [], queries: [], goals: [] } as never
/// let say = (w: { contains: { entity: { eid: string } }[] }) => w.contains.map((b) => b.entity.eid).join('')
/// let suite = { key: 's', title: 'S', skill: 'standing', output: ['behavior'], behavior: true, cases: [{ key: 'c', title: 'C', body: '' }] }
/// let edges = new Map([['a', 'ea'], ['b', 'eb']])
/// let file = ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2, guided: { drop: ['b'], add: 'Be brief.' } })
/// file.variants!.map((v) => [v.key, v.body]) -> [['N-1@x.whole', 'ab'], ['N-1@x.-a', 'b'], ['N-1@x.-b', 'a'], ['N-1@x.guided', 'a\n\nBe brief.']]
/// file.variants!.map((v) => v.sets) -> [[], [{ entity: { eid: 'ea' }, contains: null }], [{ entity: { eid: 'eb' }, contains: null }], [{ entity: { eid: 'eb' }, contains: null }, { entity: { eid: 'p' }, doc: { body: 'P\n\nBe brief.' } }]]
/// ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2, groups: [['a', 'b']], probe: true }).bar -> { against: 'N-1@x.whole', drop: 0.1, rise: 0.2, probe: true }
/// ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2, groups: [['a', 'b']] }).variants!.map((v) => [v.key, v.body]) -> [['N-1@x.whole', 'ab'], ['N-1@x.-a+b', '']]
/// ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite: { ...suite, using: { provider: 'codex', model: 'g' } }, key: 'r', drop: 0.1, rise: 0.2, using: { provider: 'claude', model: 'h' } }).using -> { provider: 'claude', model: 'h' }
/** The round file of one ablation: the whole persona, then one variant
 * without each group of documents it contains, then the guided variant. */
export let ablated = (o: Ablation): RoundFile => {
  let whole = `${o.version}.whole`
  let off = (docs: Bundle[]): Bundle[] =>
    docs.flatMap((b) => {
      let edge = o.edges.get(b.entity.eid)
      return edge ? [{ entity: { eid: edge }, contains: null }] : []
    })
  let own = String((o.worn.persona.doc as { body?: unknown })?.body ?? '')
  let guided = o.guided && {
    key: `${o.version}.guided`,
    title: `${o.version}, as the model's guidance prunes it`,
    body: [
      o.say(without(o.worn, (b) => (o.guided!.drop ?? []).includes(o.id(b)))),
      ...o.guided.add ? [o.guided.add] : [],
    ].join('\n\n'),
    from: whole,
    sets: [
      ...off(
        o.worn.contains.filter((b) => (o.guided!.drop ?? []).includes(o.id(b))),
      ),
      ...o.guided.add
        ? [{
          entity: { eid: o.worn.persona.entity.eid },
          doc: { body: [own, o.guided.add].filter(Boolean).join('\n\n') },
        }]
        : [],
    ],
  }
  let variants: NonNullable<RoundFile['variants']> = [
    {
      key: whole,
      title: `${o.version} as worn`,
      body: o.say(o.worn),
      sets: [],
    },
    ...(o.groups ?? o.worn.contains.map((b) => [b.entity.eid])).map((eids) => {
      let docs = o.worn.contains.filter((b) => eids.includes(b.entity.eid))
      let named = left(docs.map(o.id))
      return {
        key: `${o.version}.${named.key}`,
        title: `${o.version} without ${named.title}`,
        body: o.say(without(o.worn, (b) => docs.includes(b))),
        from: whole,
        sets: off(docs),
      }
    }),
    ...guided ? [guided] : [],
  ]
  // By default the behavior cases: a whole benchmark (the recall case) runs
  // only where it is named, as it costs as much as all of them many times
  // over, and a qualitative case is matched, never run. They are named, not
  // copied: each resolves to the suite's case as the graph holds it
  // (./skill.ts `rows`), so loading an ablation never writes over a case
  // the graph holds newer than this checkout's suite file.
  let cases = o.cases ??
    (o.suite.cases ?? []).filter((c) => c.behavior).map((c) => c.key)
  return {
    key: o.key,
    title: `Ablation of ${o.version}`,
    skill: o.suite.skill,
    output: o.suite.output,
    behavior: true,
    ...o.using ?? o.suite.using ? { using: o.using ?? o.suite.using } : {},
    bar: {
      against: whole,
      drop: o.drop,
      rise: o.rise,
      ...o.probe ? { probe: true } : {},
    },
    variants,
    plan: {
      variants: variants.map((v) => v.key),
      cases,
      personas: [false],
      runs: o.runs ?? 1,
    },
  }
}
