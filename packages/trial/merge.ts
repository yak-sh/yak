/** Tidying the behavior map (./map.ts): behaviors that name the same thing
 * become one, and a part keeps only the `shapes` links it plainly bears on.
 *
 * A cheap model proposes both; a plan is what it proposed, kept as data a
 * person or agent reads and edits before it is written. `sameAsk` and
 * `bearsAsk` say what the model is told, `same` and `bears` read its reply,
 * and `written` turns a checked plan into rows. Asking and writing are the
 * command's (./cli.ts `trial_merge`).
 * @module
 */
import type { Bundle, Eid } from '@yaks/graph'
import { link, type Relation, unlink } from '@yaks/edge'
import { type Known, parsed, type Part } from './map.ts'

/** A stored link of the map: `shapes` (part → behavior), `cites`
 * (behavior → correction) or `checks` (case → behavior). */
export type Link = { from: Eid; to: Eid; rel: 'shapes' | 'cites' | 'checks' }

/** What is to be written: each merge keeps its first behavior and folds the
 * rest into it; each drop removes one part's `shapes` link. */
export type Plan = { merge: Eid[][]; drop: { part: Eid; behavior: Eid }[] }

let numbered = (known: Known[]) =>
  known.map((k, i) => `${i + 1}. ${k.title}`).join('\n')

/** What the model is told to find: the listed behaviors that say the same
 * thing. */
/// sameAsk([{ eid: 'a', title: 'Forks' }]).text -> '1. Forks'
export let sameAsk = (known: Known[]) => ({
  instructions:
    'Each numbered line is a behavior an AI agent does or should not do. ' +
    'Find the lines that name the same behavior: one test case would check them all, and an agent doing one is doing the others. ' +
    'Lines on the same topic that ask for different things stay apart. ' +
    'Reply with only a JSON object: {"same": [[numbers of lines naming one behavior, the one that says it best and most broadly first], ...]}. ' +
    'Leave out every line that has no twin.',
  text: numbered(known),
})

/** The groups a reply names, each of two behaviors or more, none in two
 * groups. A behavior in `kept` (one a case checks) leads its group. */
/// let known = [{ eid: 'a', title: 'A' }, { eid: 'b', title: 'B' }, { eid: 'c', title: 'C' }]
/// same(known, '{"same": [[1, 2], [2, 3], [3]]}') -> [['a', 'b']]
/// same(known, '{"same": [[1, 3]]}', new Set(['c'])) -> [['c', 'a']]
/// same(known, 'no') -> []
export let same = (
  known: Known[],
  reply: string,
  kept: Set<Eid> = new Set(),
): Eid[][] => {
  let taken = new Set<Eid>()
  return (parsed(reply)?.same ?? []).flatMap((g) => {
    if (!Array.isArray(g)) return []
    let eids = [
      ...new Set(g.flatMap((n) => known[Number(n) - 1]?.eid ?? [])),
    ].filter((e) => !taken.has(e))
    if (eids.length < 2) return []
    eids.forEach((e) => taken.add(e))
    let lead = eids.find((e) => kept.has(e)) ?? eids[0]
    return [[lead, ...eids.filter((e) => e != lead)]]
  })
}

/** What the model is told to judge: one part, and the behaviors it is linked
 * to. */
/// bearsAsk({ eid: 'm', id: 'M-1', title: 'Fork', text: 'fork fork' }, [{ eid: 'b', title: 'Forks' }]).text.endsWith('1. Forks') -> true
export let bearsAsk = (part: Part, shaped: Known[]) => ({
  instructions:
    "You check links from one part of an AI agent's instructions to behaviors it is said to shape. " +
    "Keep a behavior only when the part's own words plainly aim at it: an agent reading the part would do it, or stop doing its opposite. " +
    'Drop a behavior the part touches only in passing, shares a topic with, or that needs a stretch to connect. ' +
    'Reply with only a JSON object: {"keep": [numbers of the behaviors the part plainly bears on]}.',
  text: [
    `# Part ${part.id}: ${part.title}`,
    part.text.length > 40_000 ? part.text.slice(0, 40_000) + ' …' : part.text,
    '## Behaviors it is linked to',
    numbered(shaped),
  ].join('\n\n'),
})

/** The links a reply drops: every listed behavior it does not keep. A reply
 * that is no JSON object with `keep` drops nothing. */
/// let shaped = [{ eid: 'a', title: 'A' }, { eid: 'b', title: 'B' }]
/// bears(shaped, '{"keep": [2]}') -> ['a']
/// bears(shaped, 'no') -> []
export let bears = (shaped: Known[], reply: string): Eid[] => {
  let keep = parsed(reply)?.keep
  if (!Array.isArray(keep)) return []
  let kept = new Set(keep.map((n) => shaped[Number(n) - 1]?.eid))
  return shaped.map((k) => k.eid).filter((e) => !kept.has(e))
}

// Where each behavior is once a plan's merges are made.
let into = (merge: Eid[][]) => {
  let lead = new Map(
    merge.flatMap(([first, ...rest]) => rest.map((e) => [e, first])),
  )
  return (e: Eid) => lead.get(e) ?? e
}

/** Where each behavior's links lead once a plan's merges are made: every
 * link to or from a folded behavior moves to the one it folds into. */
/// let ls = moved([['a', 'b']], [{ from: 'm', to: 'b', rel: 'shapes' }, { from: 'b', to: 'e', rel: 'cites' }])
/// ls.map((l) => `${l.from}>${l.to}`) -> ['m>a', 'a>e']
export let moved = (merge: Eid[][], links: Link[]): Link[] => {
  let at = into(merge)
  let seen = new Set<string>()
  return links.flatMap((l) => {
    let m = { ...l, from: at(l.from), to: at(l.to) }
    let key = `${m.from}|${m.rel}|${m.to}`
    if (m.from == m.to || seen.has(key)) return []
    seen.add(key)
    return [m]
  })
}

/** The rows a checked plan writes: each folded behavior's links remade on
 * the one it folds into (every citation kept), the folded behavior deleted
 * (its own links go with it), and each dropped `shapes` link, to a folded
 * behavior or the one it folds into alike, left unmade or removed. */
/// let rel = (label: string) => ({ label, id: label })
/// let rels = { shapes: rel('shapes'), cites: rel('cites'), checks: rel('checks') }
/// let rows = written({ merge: [['a', 'b']], drop: [{ part: 'n', behavior: 'a' }] }, [{ from: 'm', to: 'b', rel: 'shapes' }, { from: 'n', to: 'a', rel: 'shapes' }, { from: 'b', to: 'e', rel: 'cites' }], rels)
/// rows.map((r) => [r.edge ?? r.entity.eid, r.$delete ?? false]) -> [[{ from: 'm', to: 'a' }, false], [{ from: 'a', to: 'e' }, false], ['b', true], [{ from: 'n', to: 'a' }, true]]
/// written({ merge: [['a', 'b']], drop: [{ part: 'm', behavior: 'b' }] }, [{ from: 'm', to: 'b', rel: 'shapes' }], rels) -> [{ entity: { eid: 'b' }, $delete: true }]
export let written = (
  plan: Plan,
  links: Link[],
  rels: Record<Link['rel'], Relation>,
): Bundle[] => {
  let folded = new Set(plan.merge.flatMap(([, ...rest]) => rest))
  let at = into(plan.merge)
  let drop = plan.drop.map((d) => ({ ...d, behavior: at(d.behavior) }))
  let dropped = new Set(drop.map((d) => `${d.part}|${d.behavior}`))
  let touched = links.filter((l) => folded.has(l.from) || folded.has(l.to))
  let stored = new Set(
    links.filter((l) => l.rel == 'shapes').map((l) => `${l.from}|${l.to}`),
  )
  return [
    ...moved(plan.merge, touched)
      .filter((l) => !(l.rel == 'shapes' && dropped.has(`${l.from}|${l.to}`)))
      .map((l) => link(l.from, rels[l.rel], l.to)),
    ...[...folded].map((eid): Bundle => ({ entity: { eid }, $delete: true })),
    ...drop.filter((d) => stored.has(`${d.part}|${d.behavior}`))
      .map((d) => unlink(d.part, rels.shapes, d.behavior)),
  ]
}
