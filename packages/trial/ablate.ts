/** Instruction pruning: a behavior round that sets a persona as worn against
 * the same persona edited (./edit.ts), one variant per group of edits (each
 * document left out alone unless `groups` says otherwise: a bisection,
 * ./bearing.ts, leaves out halves), and, given a model's own guidance,
 * against the persona with the deletions and additions it names. The round's bar names the whole persona
 * as the current setup (./verdict.ts), so a deletion is kept only where its
 * variant is no worse.
 *
 * Each variant says what adopting it writes (`variant{sets}`): the whole
 * persona nothing, a variant without a document the `contains` taken off each
 * edge that includes it, one with a document's text replaced a new document in
 * its place that cites it (`instead`), and
 * the guided variant those edges' and its added
 * text after the persona's own. The round names the suite's cases by key and
 * carries none of them.
 * @module
 */
import { link, type Relation } from '@yaks/edge'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { bodyIn, type Worn } from '@yaks/persona'
import { docOf, type Edit, edited } from './edit.ts'
import { type RoundFile, runnable, type Using } from './skill.ts'

/** What a model's migration guidance says of a persona: the documents it no
 * longer needs, by id, and text it asks to add. */
export type Guidance = { drop?: string[]; add?: string }

export type Ablation = {
  worn: Worn
  /** the persona as text (@yaks/persona `voice`) */
  say: (worn: Worn) => string
  /** a document's short id (@yaks/id `human`) */
  id: (b: Bundle) => string
  /** each contained document's eid → every `contains` edge that includes it,
   * from the persona, its bases or a persona it includes */
  edges: Map<Eid, Bundle[]>
  /** the `cites` relation as the graph's vocabulary declares it (@yaks/edge
   * `relationIn`), whose identity its links' ids derive from */
  cites: Relation
  /** the persona's id and a version of its text, keying every variant so
   * another persona's ablation never restates this one's */
  version: string
  /** the round file whose cases, model and skill the round reuses */
  suite: RoundFile
  /** the model asked, in place of the suite's: one its cases are critical
   * on (./cases.ts) */
  using?: Using
  /** the edits each variant makes; each contained document left out alone
   * where absent */
  groups?: Edit[][]
  key: string
  cases?: string[]
  drop: number
  rise: number
  guided?: Guidance
  /** a bisection's step: its bar is a probe, so a win adopts nothing */
  probe?: boolean
}

let hashed = (text: string): string => {
  let h = 0x811c9dc5
  for (let c of text) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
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
  return {
    key: `-${ids.length}x${hashed(ids.join('|'))}`,
    title: `${ids.length} documents: ${ids.join(', ')}`,
  }
}

// The same for a group of edits: a replaced document by its id and a hash of
// its new text, so two texts tried in one place are two variants.
let called = (edits: { id: string; with?: string }[]) => {
  let gone = edits.filter((e) => e.with == null).map((e) => e.id)
  let put = edits.filter((e) => e.with != null)
  return {
    key: [
      ...gone.length ? [left(gone).key] : [],
      ...put.map((e) => `=${e.id}@${hashed(e.with!)}`),
    ].join(''),
    title: [
      ...gone.length ? [`without ${left(gone).title}`] : [],
      ...put.length ? [`with ${put.map((e) => e.id).join(', ')} replaced`] : [],
    ].join(', '),
  }
}

/// let old = { entity: { eid: 'm' }, doc: { title: 'Say less', body: 'His words, at length.' }, memory: {} }
/// let rows = instead(old, 'Say less.', [{ entity: { eid: 'e' }, edge: { from: 'p', to: 'm', ord: 2 } }, { entity: { eid: 'f' }, edge: { from: 'q', to: 'm' } }], 'cites')
/// rows[0].doc -> { title: 'Say less', body: 'Say less.' }
/// rows.slice(1).map((r) => [r.cites ? 'cites' : 'contains', r.edge.from == rows[0].entity.eid ? 'new' : r.edge.from, r.edge.to == rows[0].entity.eid ? 'new' : r.edge.to, r.edge.ord]) -> [['cites', 'new', 'm', undefined], ['contains', 'p', 'new', 2], ['contains', 'q', 'new', undefined]]
/** The rows that put `text` where the document `b` stood in each persona its
 * `edges` include it from: a new document that cites `b`, whose own words are
 * a record and stay as they were said. */
export let instead = (
  b: Bundle,
  text: string,
  edges: Bundle[],
  cites: Relation,
): Bundle[] => {
  let eid = derivedEid(`instead|${b.entity.eid}|${text}`)
  let title = (b.doc as Comp | undefined)?.title
  return [
    { entity: { eid }, doc: { ...title ? { title } : {}, body: text } },
    link(eid, cites, b.entity.eid),
    ...edges.map((e) => {
      let { from, ord } = e.edge as { from: Eid; ord?: number }
      return link(from, 'contains', eid, ord ?? undefined)
    }),
  ]
}

let without = (worn: Worn, gone: (b: Bundle) => boolean): Worn => ({
  ...worn,
  contains: worn.contains.filter((b) => !gone(b)),
})

/// let doc = (eid: string, title: string) => ({ entity: { eid }, doc: { title, body: title } })
/// let worn = { persona: doc('p', 'P'), contains: [doc('a', 'A'), doc('b', 'B')], names: [], topics: [], tools: [], queries: [], goals: [] } as never
/// let say = (w: { contains: { entity: { eid: string } }[] }) => w.contains.map((b) => b.entity.eid).join('')
/// let suite = { key: 's', title: 'S', skill: 'standing', output: ['behavior'], behavior: true, cases: [{ key: 'c', title: 'C', body: '' }] }
/// let edges = new Map(['a', 'b'].map((to) => [to, [{ entity: { eid: `e${to}` }, edge: { from: 'p', to } }]]))
/// let file = ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2, guided: { drop: ['b'], add: 'Be brief.' } })
/// file.variants!.map((v) => [v.key, v.body]) -> [['N-1@x.whole', 'ab'], ['N-1@x.-a', 'b'], ['N-1@x.-b', 'a'], ['N-1@x.guided', 'a\n\nBe brief.']]
/// file.variants!.map((v) => v.sets) -> [[], [{ entity: { eid: 'ea' }, contains: null }], [{ entity: { eid: 'eb' }, contains: null }], [{ entity: { eid: 'eb' }, contains: null }, { entity: { eid: 'p' }, doc: { body: 'P\n\nBe brief.' } }]]
/// ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2, groups: [[{ part: 'a' }, { part: 'b' }]], probe: true }).bar -> { against: 'N-1@x.whole', drop: 0.1, rise: 0.2, probe: true }
/// ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2, groups: [[{ part: 'a' }, { part: 'b' }]] }).variants!.map((v) => [v.key, v.body]) -> [['N-1@x.whole', 'ab'], ['N-1@x.-a+b', '']]
/// let words = (w: { contains: { doc: { body: string } }[] }) => w.contains.map((b) => b.doc.body).join('')
/// let { key: _, ...swap } = ablated({ worn, say: words as never, id: (b) => b.entity.eid, edges, cites: 'cites', version: 'N-1@x', suite, key: 'r', drop: 0.1, rise: 0.2, groups: [[{ part: 'a', with: 'C' }]] }).variants![1]
/// let { sets, ...rest } = swap
/// rest -> { title: 'N-1@x with a replaced', body: 'CB', from: 'N-1@x.whole', edits: [{ part: 'a', with: 'C' }] }
/// sets!.map(({ entity: _, ...row }) => row)[0] -> { contains: null }
/// sets!.some((row) => row.entity.eid == 'a') -> false
/// ablated({ worn, say, id: (b) => b.entity.eid, edges, version: 'N-1@x', suite: { ...suite, using: { provider: 'codex', model: 'g' } }, key: 'r', drop: 0.1, rise: 0.2, using: { provider: 'claude', model: 'h' } }).using -> { provider: 'claude', model: 'h' }
/** The round file of one ablation: the whole persona, then one variant
 * for each group of edits, then the guided variant. */
export let ablated = (o: Ablation): RoundFile => {
  let whole = `${o.version}.whole`
  let served = [o.worn.persona, ...o.worn.contains]
  let off = (docs: Bundle[]): Bundle[] =>
    docs.flatMap((b) =>
      (o.edges.get(b.entity.eid) ?? []).map((e) => ({
        entity: { eid: e.entity.eid },
        contains: null,
      }))
    )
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
    ...(o.groups ?? o.worn.contains.map((b) => [{ part: b.entity.eid }])).map(
      (group: Edit[]) => {
        // In served order, so one group always has one key.
        let made = group.map((edit) => ({ edit, b: docOf(o.worn, edit.part) }))
          .sort((x, y) => served.indexOf(x.b) - served.indexOf(y.b))
        let named = called(
          made.map(({ edit, b }) => ({ id: o.id(b), with: edit.with })),
        )
        return {
          key: `${o.version}.${named.key}`,
          title: `${o.version} ${named.title}`,
          ...edited(
            { handed: o.worn, from: whole, say: o.say },
            made.map((m) => m.edit),
          ).variant,
          sets: made.flatMap(({ edit, b }): Bundle[] =>
            b == o.worn.persona || b.skill && edit.with != null
              ? [{
                entity: { eid: b.entity.eid },
                [bodyIn(b)]: { body: edit.with ?? '' },
              }]
              : [
                ...off([b]),
                ...edit.with == null ? [] : instead(
                  b,
                  edit.with,
                  o.edges.get(b.entity.eid) ?? [],
                  o.cites,
                ),
              ]
          ),
        }
      },
    ),
    ...guided ? [guided] : [],
  ]
  // By default the behavior cases: a whole benchmark (the recall case) runs
  // only where it is named, as it costs as much as all of them many times
  // over, and a qualitative case is matched, never run. They are named, not
  // copied: each resolves to the suite's case as the graph holds it
  // (./skill.ts `rows`), so loading an ablation never writes over a case
  // the graph holds newer than this checkout's suite file.
  // A case held out of tuning is never among them: an ablation tunes a text.
  let cases = o.cases ?? runnable(o.suite)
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
    },
  }
}
