// Running the declared rules. A rule is a query (./join.ts parses one into a
// plan); a storage adapter evaluates that query against the graph with the
// pending batch folded in (its `bindings` method, over an overlay of the
// batch); and this file is the other half — what a matched row writes, and
// how the whole set of rules reaches a fixpoint.
//
// Each pattern writes exactly
// what its `+` and `*` clauses declared: a `+comp` or `+!comp` component
// arrives as an empty component, and `+result.call=$call` fills a property with
// whatever the variable was bound to. A pattern that only writes creates its
// entity, and that entity's id is derived from the rule's name and the
// entities it matched (./identity.ts `derivedEid`) — so the same rule on the
// same match always produces the same entity, in this batch or a later one,
// and a rule cannot create a second copy of what it already created.
//
// The fixpoint, and why it terminates quickly. What a rule produces joins the
// batch, the overlay is rebuilt, and every rule is evaluated again — so a rule
// can fire on what another rule just wrote. It terminates because a rule fires
// at most once per `(rule name, the entities it matched)`: a second firing with
// the same key is a mistake for a write clause, which must exclude its own
// output. An emit function can write entirely different entities, leaving
// the input untouched. Its first binding consumes the key for this batch.
//
// Nothing here writes rows. The patches join the batch and `mutate` writes
// them, so a rule's output is admitted, stamped, journaled, cascaded and
// returned exactly like anything a client sent.
//
// Which rules run is the graph's to choose (./graph.ts `runs`). A rule that
// writes only `sync: none` components is a page's own (`own`): only a page
// holds what it writes, so only a page runs it.

import { type Context, during, live } from '@yaks/trace'
import type { Bundle, Comp, Eid } from './bundle.ts'
import { derivedEid } from './identity.ts'
import {
  type Binding,
  filled,
  type Match,
  match,
  reads,
  writes,
} from './join.ts'
export * from './join.ts'
import type { Tx } from './storage.ts'
import { after } from '@yaks/fp'
import type { Clause, Value } from '@yaks/query'
import { type Prop, syncOf, type Vocab } from '@yaks/vocab'

/**
 * A rule as declared: a name, the query it matches, and the rules it runs
 * before. The name is not decoration — it is half of the key a rule may fire
 * only once per, and what a refusal names.
 */
export type Declared = {
  name: string
  /** the query, as text: `$call .call, results=; +result.call=$call` */
  match: string
  /** A pure mapping from the first match for each tuple of entities to
   * further patches, with identities chosen by the mapper. */
  emit?: (row: Binding) => Bundle[]
  /** rules this one runs before (their names) */
  before?: string[]
  /** a page runs it on its own copy as it writes, before its server has
   * (@yaks/client): what it adds shows at once, and what it refuses is never
   * sent */
  optimistic?: boolean
}

/** A declared rule with its match already parsed. */
export type Ready = { rule: Declared; plan: Match }

/**
 * Whether a rule is a page's own: everything it writes is `sync: none`, state
 * that never leaves the page holding it. A page runs it on every batch; a
 * graph that serves pages never holds what it writes, so it never runs one.
 */
export let own = ({ rule, plan }: Ready, vocab: Vocab): boolean => {
  if (rule.emit) return false
  let made = writes(plan)
  return made.length > 0 && made.every((c) => syncOf(vocab, c) == 'none')
}

/** Parse a set of declarations, in the order they should run. */
export let ready = (rules: Declared[]): Ready[] =>
  ordered(rules).map((rule) => ({ rule, plan: match(rule.match) }))

// The order rules run in: alphabetical by name, then adjusted by `before` —
// the same ordering a vocabulary uses for its kinds, so nothing depends on
// which plugin was registered first. `before` names the rules that come after
// this one, so it is read as those rules depending on this one, and each rule
// is emitted once every rule it depends on has been.
let ordered = (rules: Declared[]): Declared[] => {
  let by = new Map(rules.map((r) => [r.name, r]))
  let first = new Map<string, string[]>()
  for (let r of rules) {
    for (let name of r.before ?? []) {
      first.set(name, [...(first.get(name) ?? []), r.name])
    }
  }
  let out: Declared[] = []
  let done = new Set<string>()
  let open = new Set<string>()
  let visit = (r: Declared) => {
    if (done.has(r.name)) return
    if (open.has(r.name)) {
      throw new Error(`rules run before each other in a circle: ${r.name}`)
    }
    open.add(r.name)
    for (let name of [...(first.get(r.name) ?? [])].sort()) {
      let next = by.get(name)
      if (next) visit(next)
    }
    open.delete(r.name)
    done.add(r.name)
    out.push(r)
  }
  for (let r of [...rules].sort((a, b) => a.name < b.name ? -1 : 1)) visit(r)
  return out
}

// What a written value resolves to: a `$name` is whatever the match bound, a
// `#Name` is the value that resource converts to, and a literal is the raw
// token the grammar kept — parsed as the property's own type, because a query's
// values are text and a property's are not.
let worth = (
  value: Value,
  prop: Prop | undefined,
  row: Binding,
  made: Record<string, Eid>,
  resource: (name: string) => unknown,
): unknown => {
  if (value.kind != 'scalar') return value.kind == 'time' ? value.raw : null
  let raw = value.raw
  if (raw.startsWith('$')) {
    let name = raw.slice(1)
    return name in made ? made[name] : row.vars[name]
  }
  if (raw.startsWith('#')) {
    let held = resource(raw.slice(1))
    return held && typeof held == 'object' && Symbol.toPrimitive in held
      ? (held as { [Symbol.toPrimitive]: () => unknown })[Symbol.toPrimitive]()
      : held
  }
  if (prop?.scalar == 'number' || prop?.scalar == 'priority') {
    return Number(raw)
  }
  if (prop?.scalar == 'bool') return raw == 'true' || raw == '1'
  return raw
}

/** The key a rule may fire at most once per: its name, and the entities it
 * matched. */
export let firing = (rule: Declared, row: Binding): string =>
  `${rule.name}(${row.entities.map((e) => e ?? '·').join(', ')})`

/**
 * One matched row, as bundles. Every pattern writes what its own clauses
 * declared; a pattern that creates its entity derives that entity's id from
 * this key, so the same match always produces the same entity.
 */
export let emitted = (
  { rule, plan }: Ready,
  row: Binding,
  vocab: Vocab,
  resource: (name: string) => unknown = () => undefined,
): Bundle[] => {
  let key = firing(rule, row)
  // The entity each pattern is about. The ids of created entities are derived
  // first, so a `$name` written into a property can reference one.
  let at: Eid[] = plan.patterns.map((p, i) =>
    p.makes ? derivedEid(`${key}#${i}`) : row.entities[i]!
  )
  let made: Record<string, Eid> = {}
  plan.patterns.forEach((p, i) => {
    if (p.makes && p.entity) made[p.entity] = at[i]
  })
  let out: Bundle[] = []
  plan.patterns.forEach((p, i) => {
    let patch: Record<string, Comp> = {}
    for (let comp of [...p.gates, ...p.ensures]) patch[comp] ??= {}
    for (let s of p.sets) {
      patch[s.comp] ??= {}
      let v = worth(
        s.value,
        vocab.prop(s.comp, s.prop),
        row,
        made,
        resource,
      )
      // A resource that converts to nothing writes nothing —
      // `+created.by=#Actor` on a batch nobody signed leaves the property
      // alone rather than clearing it, so a rule needs no conditional around
      // the property it wanted to write.
      if (v !== undefined) patch[s.comp][s.prop] = v
    }
    if (Object.keys(patch).length) {
      out.push({ entity: { eid: at[i] }, ...patch })
    }
  })
  if (rule.emit) out.push(...rule.emit(row))
  return out
}

// A binding must touch an entity in this batch, not necessarily a component
// this batch changed. Every possible anchor pattern names the *presences* it
// needs, and the one entity it matches must wear them all, so a rule about
// proposed tasks asks nothing of a task that is not proposed; absence-only
// patterns stay in the fallback. Looking at the stored
// entities as well as the patches preserves rules triggered by unrelated edits.
// Nested collections are not anchors. A join with an unguarded outer pattern
// is always eligible, even if another pattern has a selective guard.
type Selection = {
  /** Each pattern's rule, and all it needs worn, under the first of them. */
  by: Map<string, { rule: number; worn: string[] }[]>
  always: number[]
  covers: string[][]
}
// Whether a rule can never fire in this vocabulary: it requires, or writes, a
// component nobody declares here. A package's rules travel with its words into
// graphs that load only some of its neighbours, so that is no error, as it is
// none for a rule written in code (./rules.ts).
let inert = ({ plan }: Ready, vocab: Vocab): boolean => {
  let lacks = (c: Clause): boolean =>
    c.kind == 'and'
      ? c.clauses.some(lacks)
      : c.kind == 'pred' && c.path.length == 1 && c.op == '!' && !c.value &&
        !vocab.comp(c.path[0]) && !vocab.assoc(c.path[0])
  return plan.patterns.some((p) => lacks(p.filter)) ||
    writes(plan).some((c) => !vocab.comp(c))
}

let selections = new WeakMap<Ready[], WeakMap<Vocab, Selection>>()
let selection = (rules: Ready[], vocab: Vocab): Selection => {
  let held = selections.get(rules)
  if (!held) selections.set(rules, held = new WeakMap())
  let known = held.get(vocab)
  if (known) return known
  let by: Selection['by'] = new Map()
  let always: number[] = []
  // Only an explicit component presence is used as a proof. Properties,
  // reverse paths, disjunctions and absence can all match without it, and a
  // computed component is on no bundle.
  let needs = (c: Clause): string[] => {
    if (c.kind == 'and') return c.clauses.flatMap(needs)
    if (c.kind == 'gone') return [c.comp]
    if (
      c.kind != 'pred' || c.path.length != 1 || c.op != '!' || c.value ||
      c.not || c.where
    ) return []
    let [name] = c.path
    let comp = vocab.comp(name)
    return comp && !comp.computed && !vocab.assoc(name) ? [name] : []
  }
  rules.forEach((rule, i) => {
    if (inert(rule, vocab)) return
    let { plan } = rule
    let anchors = plan.patterns.filter((p) => !p.makes)
    let needed = anchors.map((p) => needs(p.filter))
    if (!needed.length || needed.some((n) => !n.length)) always.push(i)
    else {
      for (let worn of needed) {
        let bucket = by.get(worn[0])
        if (!bucket) by.set(worn[0], bucket = [])
        bucket.push({ rule: i, worn })
      }
    }
  })
  let out = { by, always, covers: rules.map((r) => reads(r.plan, vocab)) }
  held.set(vocab, out)
  return out
}

/**
 * Run a set of declared rules over a batch until nothing new fires.
 *
 * `tx.bindings` is the storage adapter's method: it evaluates each match
 * against the graph with the pending batch folded in. A storage adapter
 * without it runs no declared rules — a rule is a query, and a store that
 * cannot evaluate one can say nothing about it.
 *
 * `admit` is the graph's own admission function, passed in so this file need
 * not know what a property is: whatever a rule wrote goes through it before it
 * joins the batch.
 */
export let settle = (
  rules: Ready[],
  bundles: Bundle[],
  tx: Tx,
  vocab: Vocab,
  resource: (name: string) => unknown = () => undefined,
  admit: (made: Bundle[]) => Bundle[] | Promise<Bundle[]> = (made) => made,
  tracing?: Context,
  eligible: (rule: Ready) => boolean = () => true,
): Bundle[] | Promise<Bundle[]> => {
  // An empty batch is about nothing, and a match with no batch under it is
  // asked of the whole graph (a template's invocation): the rules have
  // nothing to fire on.
  if (!rules.length || !bundles.length || !tx.bindings) return bundles
  let ask = tx.bindings
  let compiled = selection(rules, vocab)
  let fired = new Set<string>()
  let round = (bundles: Bundle[]): Bundle[] | Promise<Bundle[]> => {
    let ids = [...new Set(bundles.map((b) => b.entity.eid))]
    return after(tx.get(ids), (stored) => {
      let selected = new Set(compiled.always)
      // What each entity wears, stored or written here. One the batch removes
      // still counts: a rule may ask for what is gone.
      let wears = new Map<Eid, Set<string>>()
      for (let b of [...stored, ...bundles]) {
        let worn = wears.get(b.entity.eid)
        if (!worn) wears.set(b.entity.eid, worn = new Set())
        for (let name of Object.keys(b)) worn.add(name)
      }
      for (let worn of wears.values()) {
        for (let name of worn) {
          for (let need of compiled.by.get(name) ?? []) {
            if (need.worn.every((n) => worn.has(n))) selected.add(need.rule)
          }
        }
      }
      if (!selected.size) return bundles
      let indices = [...selected].filter((i) => eligible(rules[i])).sort((
        a,
        b,
      ) => a - b)
      if (!indices.length) return bundles
      let plans = indices.map((i) => rules[i].plan)
      let covers = [...new Set(indices.flatMap((i) => compiled.covers[i]))]
      return after(ask(plans, bundles, covers), (found) => {
        let made: Bundle[] = []
        indices.forEach((index, i) => {
          let r = rules[index]
          for (let row of found[i] ?? []) {
            let key = firing(r.rule, row)
            if (fired.has(key)) {
              if (r.rule.emit) continue
              throw new Error(
                `rule ${r.rule.name} fired twice on the same binding: ` +
                  `${key} — a rule that matches again after it has written ` +
                  `is a rule whose match does not exclude its own output`,
              )
            }
            fired.add(key)
            if (!tracing || !live(tracing)) {
              made.push(...emitted(r, row, vocab, resource))
            } else {
              let span = tracing.channel.begin({
                kind: 'rule',
                name: r.rule.name,
                package: '@yaks/graph',
                parent: tracing.parent,
                plugin: tracing.plugin,
              })
              made.push(
                ...during(
                  span,
                  () => emitted(r, row, vocab, resource),
                ) as Bundle[],
              )
            }
          }
        })
        if (!made.length) {
          return bundles
        }
        // Admitted like anything else that reaches the graph: a property this
        // vocabulary does not declare is dropped, and a value it rejects
        // refuses the whole batch. A rule is server code, so it is allowed to
        // write server-owned properties.
        return after(
          admit(made),
          (accepted) => round([...bundles, ...accepted]),
        )
      })
    })
  }
  return round(bundles)
}

/**
 * A template, invoked: the template's query merged with its arguments as a
 * bindings query (./join.ts `filled`), matched against the graph once, and the
 * bundles it emits — for the caller to apply as an ordinary batch.
 *
 * It is the same engine the `rules` phase runs, called directly instead of
 * being asked about a pending batch. That is all a template is: a rule with
 * its variables filled in.
 */
export let invoked = (
  tx: Tx,
  vocab: Vocab,
  template: string | Match,
  args: Record<string, unknown> | string,
  name = 'template',
  resource: (name: string) => unknown = () => undefined,
): Bundle[] | Promise<Bundle[]> => {
  if (!tx.bindings) return []
  let plan = filled(template, args)
  let rule: Ready = { rule: { name, match: '' }, plan }
  return after(
    tx.bindings([plan], [], reads(plan, vocab)),
    ([rows]) =>
      (rows ?? []).flatMap((row) => emitted(rule, row, vocab, resource)),
  )
}

/** The components a set of rules reads — what storage's overlay of the pending
 * batch has to cover. */
export let cover = (rules: Ready[], vocab: Vocab): string[] => [
  ...new Set(rules.flatMap((r) => reads(r.plan, vocab))),
]
