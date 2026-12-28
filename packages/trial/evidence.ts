/** Every graded attempt in the graph, by the text, the case and the model with
 * its effort, whichever round ran it, and what each edited text changed of the
 * one it is from. ./bearing.ts and ./cases.ts read what texts hold up from it.
 * @module
 */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import type { Runs } from './count.ts'
import type { Edit } from './edit.ts'

/** One text's runs at one case on one model, and the rounds they ran in. */
export type Cell = {
  variant: Eid
  case: Eid
  /** the model's name, then its effort where one was set */
  model: string
  runs: Runs
  rounds: Set<Eid>
}

/** What an edited text changed: the parts it left out or gave other text, and
 * of those the ones given other text. */
export type Edited = { from: Eid; parts: string[]; swapped: string[] }

export type Evidence = {
  cells: Cell[]
  edits: Map<Eid, Edited>
  /** the variants that hand an agent no instructions */
  bare: Set<Eid>
  /** each case's behaviors, by its `checks` edges */
  checks: Map<Eid, Eid[]>
  /** each part's behaviors, by its `shapes` edges */
  shapes: Map<Eid, Eid[]>
  /** the models an agent may still be given */
  offered: Set<string>
  /** the skill each round develops */
  skills: Map<Eid, Eid>
}

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)

let fromTo = (edges: Bundle[]): Map<Eid, Eid[]> => {
  let by = new Map<Eid, Eid[]>()
  for (let e of edges) {
    let { from, to } = e.edge as { from: Eid; to: Eid }
    by.set(from, [...by.get(from) ?? [], to])
  }
  return by
}

/// editOf({ entity: { eid: 'v' }, variant: { from: 'w', edits: [{ part: 'a' }, { part: 'tool:x', with: 'X' }] } }) -> { from: 'w', parts: ['a', 'tool:x'], swapped: ['tool:x'] }
/// editOf({ entity: { eid: 'v' }, variant: { from: 'w', sets: [{ entity: { eid: 'e' }, contains: null }, { entity: { eid: 'd' }, doc: { body: 'D' } }] } }, new Map([['e', 'a']])) -> { from: 'w', parts: ['a', 'd'], swapped: ['d'] }
/** What a variant changed of the one it is `from`: its `edits`, or, on a row
 * older than those, what its `sets` take off or rewrite, `to` naming the
 * document at the end of each `contains` edge. */
export let editOf = (
  b: Bundle,
  to: Map<Eid, Eid> = new Map(),
): Edited | undefined => {
  let { from, edits, sets } = comp(b, 'variant') as {
    from?: Eid
    edits?: Edit[]
    sets?: Bundle[]
  }
  let made = edits ?? (sets ?? []).flatMap((s): Edit[] => {
    let { eid } = s.entity
    if ('contains' in s) {
      return s.contains == null ? [{ part: to.get(eid) ?? eid }] : []
    }
    let text = str(comp(s, 'doc').body ?? comp(s, 'content').body)
    return text ? [{ part: eid, with: text }] : []
  })
  if (!from || !made.length) return
  return {
    from,
    parts: made.map((e) => e.part),
    swapped: made.filter((e) => e.with != null).map((e) => e.part),
  }
}

/** Reads it all. An attempt that carried a persona beside its text is left
 * out, since it read two texts. One that names no model ran on its variant's
 * or round's. */
export let evidence = async (
  g: Pick<Graph, 'read' | 'get'>,
): Promise<Evidence> => {
  let [attempts, variants, bare, checks, shapes] = await Promise.all([
    g.read(
      line`.writing.variant .writing.output .fields=writing.case,writing.variant,writing.model,writing.round,writing.persona,writing.output`,
    ),
    g.read(
      line`.variant ?using .fields=variant.from,variant.edits,variant.sets,using`,
    ),
    g.read(line`.variant !variant.body .fields=variant.body`),
    g.read(line`.checks .edge .fields=edge`),
    g.read(line`.shapes .edge .fields=edge`),
  ])
  let graded = attempts.filter((b) => {
    let w = comp(b, 'writing')
    return (w.output as Comp | undefined)?.behavior != null && !w.persona
  })
  let ids = (prop: string) => [
    ...new Set(
      graded.map((b) => str(comp(b, 'writing')[prop])).filter(Boolean),
    ),
  ]
  let off = variants.flatMap((v) =>
    ((comp(v, 'variant').sets ?? []) as Bundle[])
      .filter((s) => 'contains' in s && s.contains == null)
      .map((s) => s.entity.eid)
  )
  let get = (eids: Eid[], comps: string[]) =>
    eids.length ? g.get(eids, comps) : Promise.resolve([])
  let [rounds, edges] = await Promise.all([
    get(ids('round'), ['round', 'using']),
    get([...new Set(off)], ['edge']),
  ])
  let asked = [...variants, ...rounds].map((b) => str(comp(b, 'using').model))
  let models = await get(
    [...new Set([...ids('model'), ...asked])].filter(Boolean),
    ['model'],
  )
  let by = new Map(
    [...variants, ...rounds, ...models].filter(Boolean)
      .map((b) => [b.entity.eid, b]),
  )
  let to = new Map(
    edges.filter((e) => e?.edge)
      .map((e) => [e.entity.eid, str(comp(e, 'edge').to)]),
  )
  let offered = new Set<string>()
  let cells = new Map<string, Cell>()
  for (let b of graded) {
    let w = comp(b, 'writing')
    let round = str(w.round), variant = str(w.variant), kase = str(w.case)
    let own = by.get(variant)
    let using = comp(own?.using ? own : by.get(round), 'using')
    let row = by.get(str(w.model ?? using.model))
    let name = str(comp(row, 'model').name)
    let model = [name || 'no model named', str(using.effort)]
      .filter(Boolean).join(' ')
    if (name && comp(row, 'model').offered !== false) offered.add(model)
    let key = [variant, kase, model].join('|')
    let cell = cells.get(key) ??
      { variant, case: kase, model, runs: [0, 0], rounds: new Set() }
    cells.set(key, cell)
    cell.runs[0] += (w.output as Comp).behavior == 'pass' ? 1 : 0
    cell.runs[1]++
    cell.rounds.add(round)
  }
  return {
    cells: [...cells.values()],
    edits: new Map(variants.flatMap((v) => {
      let e = editOf(v, to)
      return e ? [[v.entity.eid, e] as const] : []
    })),
    // One with no body at all records a setup whose text was not kept.
    bare: new Set(
      bare.filter((b) => comp(b, 'variant').body === '')
        .map((b) => b.entity.eid),
    ),
    checks: fromTo(checks),
    shapes: fromTo(shapes),
    offered,
    skills: new Map(
      rounds.filter((r) => comp(r, 'round').skill).map((r) => [
        r.entity.eid,
        str(comp(r, 'round').skill),
      ]),
    ),
  }
}
