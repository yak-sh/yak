// Parsing the match half of a rule out of the query it is written as. A rule
// is not a second language: it is one or more ordinary @yaks/query patterns
// separated by `;`, one per entity; brackets collect nested patterns. The
// sigils express the rest — `+comp` ensures a component exists, `+!comp` also
// requires it did not already, `*comp` is the write set, `#Name` binds a
// resource, `$name` binds an entity, and a value written `$name` is that same
// variable used as a value.
//
//   $call .call; .result, result.call=$call
//
// Two patterns, joined by the variable they share. `parse()` keeps raw tokens
// and leaves their meaning to a downstream compiler, so a scalar whose raw
// text begins with `$` is read here
// as the variable it plainly is, exactly as a bare `$name` is read as the
// pattern's entity.
//
// What this file produces is a plan, not SQL. A storage adapter evaluates the
// flat part of the plan — @yaks/sqlite lowers it to a statement through
// @yaks/sql's path-to-join lowering, where `+!comp` becomes a
// `LEFT JOIN … IS NULL`; @yaks/ram joins it in memory — and this package
// remains the one that knows nothing about any backend. Nothing here
// enumerates candidate rows: a rule's match is a query, and evaluating a query
// is storage's job. What every backend shares is here instead: attaching a
// collection's members to the bindings they belong to (`collected`).
//
// A variable is a slot, and what fills it depends on where it is written: a
// bare `$name` is the pattern's entity, and a `$name` in a value position is
// that property. Two slots sharing a name hold the same value, which is what
// joins the patterns; a slot in a `+` clause supplies the value instead, which
// is how a template's arguments work (T-37570). Deciding which is which is the
// compiler's job, not the grammar's.

import { toBase64 } from '@yaks/fp'
import {
  type And,
  bare,
  type Clause,
  declared,
  eq,
  list,
  parse,
  parseMatch,
  type Pred,
  scalar,
  type Value,
} from '@yaks/query'
import type { Set as Sets } from '@yaks/query'
import { Unknown, type Vocab } from '@yaks/vocab'
import type { Eid } from './bundle.ts'

/** A property tied to a variable: the raw path as written, and the name. */
export type Bind = { path: string[]; name: string }

/** One result of a match: the entity each pattern bound, in the order the
 * patterns were written, and the value each variable took. A pattern that
 * creates an entity (one that only writes) binds nothing, so its slot is
 * `null`. */
export type Binding = {
  entities: (Eid | null)[]
  vars: Record<string, unknown>
  /** One self-described collection per bracket in the match, recursively. */
  collections?: Collection[]
}

export type Collection = {
  /** Every variable declared by the bracket, including shared parent vars. */
  vars: string[]
  /** The variables that bind its patterns' entities. */
  entityVars: string[]
  members: Binding[]
}

/** One entity's pattern — everything one `;`-separated section declares. */
export type Pattern = {
  /** a bare `$name`: the variable this pattern's entity binds to */
  entity?: string
  /** the clauses that filter, with every variable removed from them */
  filter: And
  /** `+!comp` — must be absent, and is added before the rule runs */
  gates: string[]
  /** `+comp` — added before the rule runs */
  ensures: string[]
  /** `*comp` — what the rule writes */
  writes: string[]
  /** `#Name` — the resources it reads */
  resources: string[]
  /** the properties a variable binds this pattern to */
  binds: Bind[]
  /** `+comp.prop=value` — the properties it writes */
  sets: Sets[]
  /** nothing to match on: every clause writes, so this pattern creates an
   * entity, one per result of the patterns that do match */
  makes: boolean
}

/** A rule's match, parsed: its patterns and every variable they name. */
export type Match = {
  patterns: Pattern[]
  collections: Match[]
  /** An impossible nested match still leaves its parent's collection empty. */
  empty?: boolean
  /** `![…]`: a collection that must stay empty, so a binding holds only
   * while none of its matches exist. */
  none?: boolean
  /** every variable, in the order it was first written */
  vars: string[]
}

/** Is this value a variable reference — a scalar whose text begins with `$`? */
export let variable = (v: Value | null): string | null =>
  v && v.kind == 'scalar' && v.raw.startsWith('$') && v.raw.length > 1
    ? v.raw.slice(1)
    : null

// One pattern, parsed. `declared()` separates the sigil clauses from the
// filter — the same reading every rule has always had — and then the variables
// are removed from the filter, because comparing a property against the literal
// text `$session` would match nothing.
let pattern = (query: And): Pattern => {
  let d = declared(query)
  let binds: Bind[] = []
  let clauses = d.filter.clauses.filter((c) => {
    if (c.kind != 'pred') return true
    let { path, op, value } = c as Pred
    let name = variable(value)
    if (!name) return true
    // A variable is a slot two places share, so it joins on `=` alone:
    // `.wake.at<$now` would otherwise read as `.wake.at=$now`.
    if (op != '=') {
      let written = `${path.join('.')}${op}$${name}`
      throw new Error(`a variable joins on =, not ${op}: ${written}`)
    }
    binds.push({ path, name })
    return false
  })
  if (d.vars.length > 1) {
    throw new Error(
      `a pattern names one entity, not ${d.vars.map((v) => `$${v}`).join(' ')}`,
    )
  }
  return {
    ...(d.vars.length ? { entity: d.vars[0] } : {}),
    filter: { kind: 'and', clauses },
    gates: d.gates,
    ensures: d.ensures,
    writes: d.writes,
    resources: d.resources,
    binds,
    sets: d.sets,
    // A pattern with no conditions is not a pattern that matches everything:
    // with no filter, no `+!` clause, no entity variable and no bound property,
    // the only thing it declares is what to write, so it creates the entity it
    // writes to.
    makes: !clauses.length && !d.gates.length && !d.vars.length &&
      !binds.length && !d.writes.length,
  }
}

// The plans already parsed, by text. A plan is a value nobody changes, so the
// same text hands back the same plan, and what compiles its filters (an
// in-memory store's matcher, keyed by the filter's tree) compiles them once
// rather than on every batch a rule is asked about. Bounded, since a caller
// may parse text it was handed.
let parsed = new Map<string, Match>()

/**
 * Parse a rule's match out of its source text. The same text hands back the
 * same plan, which nothing may change.
 *
 * ```ts
 * import { match } from '@yaks/graph'
 *
 * let m = match('$call .call; .result, result.call=$call')
 * m.vars // ['call']
 * m.patterns[1].binds // [{ path: ['result', 'call'], name: 'call' }]
 * ```
 */
export let match = (source: string): Match => {
  let held = parsed.get(source)
  if (held) return held
  if (parsed.size >= 1000) parsed.clear()
  let plan = fresh(source)
  parsed.set(source, plan)
  return plan
}

let fresh = (source: string): Match => {
  let parts = parseMatch(source)
  if (!parts.length) throw new Error('a rule needs a pattern')
  let build = (parts: ReturnType<typeof parseMatch>, inside = false): Match => {
    let patterns = parts.flatMap((p) =>
      p.kind == 'pattern' ? [pattern(p.query)] : []
    )
    let collections = parts.flatMap((p) =>
      p.kind == 'collection'
        ? [{ ...build(p.parts, true), ...(p.none ? { none: true } : {}) }]
        : []
    )
    if (
      inside &&
      patterns.some((p) =>
        p.makes || p.ensures.length || p.gates.length || p.writes.length ||
        p.sets.length || p.resources.length
      )
    ) {
      throw new SyntaxError('a collection contains matches, not rule writes')
    }
    let vars: string[] = []
    let see = (name: string) => {
      if (!vars.includes(name)) vars.push(name)
    }
    for (let p of patterns) {
      if (p.entity) see(p.entity)
      for (let b of p.binds) see(b.name)
    }
    return { patterns, collections, vars }
  }
  return build(parts)
}

/**
 * Every component a match reads — what storage's overlay of the pending batch
 * has to cover for the compiled statement to see that batch. `+!` clauses
 * count too: testing that a component is absent is still a read. A path is
 * resolved through the vocabulary, so a path through a reference reads the
 * component it names on either side.
 */
export let reads = (m: Match, v: Vocab): string[] => {
  let out = new Set<string>()
  let path = (p: string[], facet = false) => {
    // A reverse association names the component on the far side (`.reviews`
    // is `review.product` seen from the product), and that is the component
    // the overlay has to cover for the traversal to see the pending batch.
    let far = v.assoc(p[0])
    if (far) return void out.add(far.comp)
    try {
      for (let hop of v.aim(p.join('.'), facet)) out.add(hop.comp)
    } catch {
      // A name this vocabulary does not declare belongs to a rule that can
      // never fire here; covering the name itself costs nothing and loses
      // nothing.
      out.add(p[0])
    }
  }
  let walk = (clauses: And['clauses']) => {
    for (let c of clauses) {
      if (c.kind == 'and' || c.kind == 'or') walk(c.clauses)
      else if (c.kind == 'pred') path(c.path, bare(c))
      // `-comp` reads the batch's own component removals, which the overlay
      // carries only for the components it covers — so a removal is a read
      // too.
      else if (c.kind == 'gone') out.add(c.comp)
    }
  }
  for (let p of m.patterns) {
    if (p.makes) continue
    walk(p.filter.clauses)
    for (let b of p.binds) path(b.path)
    for (let c of [...p.gates, ...p.ensures, ...p.writes]) out.add(c)
  }
  for (let child of m.collections) {
    for (let comp of reads(child, v)) out.add(comp)
  }
  return [...out]
}

/**
 * The variable a match uses as an entity in one place and as a plain value in
 * another, or `undefined` where it uses none so. A pattern's own `$name` and a
 * property that references an entity hold an entity, and every other property
 * (an `entity.eid` path among them) a plain value; the two never compare, so
 * the matchers refuse such a match. Each level is held to this on its own, as
 * they evaluate it. A path the vocabulary cannot read is left to them.
 *
 * ```ts
 * import { match, mixed } from '@yaks/graph'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@std/assert'
 *
 * let v = loadVocab({
 *   $defs: {
 *     ask: {
 *       component: true,
 *       properties: { call: { type: 'string' }, job: { type: 'string', ref: 'entity' } },
 *     },
 *   },
 * })
 * equal(mixed(match('$a .ask.call=$c; $c .ask'), v), 'c')
 * equal(mixed(match('$a .ask.job=$c; $c .ask'), v), undefined)
 * ```
 */
export let mixed = (m: Match, v: Vocab): string | undefined => {
  let kinds = new Map<string, Kind>()
  let clash = (name: string, kind: Kind | undefined) => {
    if (!kind) return false
    if (kinds.has(name)) return kinds.get(name) != kind
    kinds.set(name, kind)
    return false
  }
  for (let p of m.patterns) {
    if (p.makes) continue
    if (p.entity && clash(p.entity, 'id')) return p.entity
    let bound = p.binds.find((b) => clash(b.name, kindOf(b.path, v)))
    if (bound) return bound.name
  }
  for (let child of m.collections) {
    let name = mixed(child, v)
    if (name) return name
  }
}

type Kind = 'id' | 'value'

// What a bound path holds: an entity where it ends at a reference, a plain
// value where it ends anywhere else, and nothing known where the vocabulary
// cannot read it.
let kindOf = (path: string[], v: Vocab): Kind | undefined => {
  let hops
  try {
    hops = v.aim(path.join('.'))
  } catch (e) {
    if (e instanceof Unknown) return undefined
    throw e
  }
  let leaf = hops.at(-1)
  if (!leaf?.prop) return undefined
  if (leaf.comp == 'entity' && leaf.prop == 'eid') return 'value'
  let prop = v.prop(leaf.comp, leaf.prop)
  return prop && (prop.category == 'ref' ? 'id' : 'value')
}

/**
 * Every component a match writes: what its `+`, `+!` and `*` clauses name, in
 * every pattern. Where a graph decides which rules to run (a page runs the
 * ones that write only its own components), this is what the rule is about.
 */
export let writes = (m: Match): string[] => [
  ...new Set(m.patterns.flatMap((p) => [
    ...p.gates,
    ...p.ensures,
    ...p.writes,
    ...p.sets.map((s) => s.comp),
  ])),
]

/**
 * A match's bindings with its collections attached, the half of evaluating a
 * match that no backend owns. `rows` answers one flat level: its patterns
 * joined, anchored to the batch when `anchored` is true. A collection level
 * is asked narrowed to the values its parents bound (`narrowed`) and never
 * anchored: it reads every member of an outer binding, including the ones the
 * batch did not touch. Each member is attached to the parent whose shared
 * variables it holds, and a parent with none keeps an empty collection. A
 * `none` collection keeps only the parents it has no member for: "each video
 * none of whose lines is still unvoiced" is how a step waits for a whole set.
 */
export let collected = (
  m: Match,
  rows: (flat: Match, anchored: boolean) => Binding[],
): Binding[] => {
  let level = (plan: Match, anchored: boolean): Binding[] =>
    plan.empty
      ? []
      : !plan.patterns.length
      ? [{ entities: [], vars: {} }]
      : rows(plan, anchored)
  let key = (names: string[], vars: Binding['vars']) =>
    JSON.stringify(names.map((name) => vars[name]))
  // Attach each child collection to the parents it belongs to, and answer
  // the parents that hold: all of them, but for a `none` child that matched.
  // A member is first held to its own collections, so nesting composes:
  // `![$l .line; ![$x .voicing.line=$l]]` is "no line without a voicing".
  let attach = (parents: Binding[], children: Match[]): Binding[] => {
    for (let child of children) {
      if (!parents.length) return parents
      let shared = child.vars.filter((name) => name in parents[0].vars)
      let choices = Object.fromEntries(shared.map((name) => [
        name,
        parents.map((row) => row.vars[name]),
      ]))
      let groups = new Map<string, Binding[]>()
      for (let member of level(narrowed(child, choices), false)) {
        let id = key(shared, member.vars)
        groups.set(id, [...(groups.get(id) ?? []), member])
      }
      let found = parents.map((parent) =>
        (groups.get(key(shared, parent.vars)) ?? []).map((member) => ({
          entities: member.entities,
          vars: { ...parent.vars, ...member.vars },
        }))
      )
      let held = new Set(attach(found.flat(), child.collections))
      parents = parents.flatMap((parent, i) => {
        let members = found[i].filter((member) => held.has(member))
        if (child.none && members.length) return []
        let collections = parent.collections ?? (parent.collections = [])
        collections.push({
          vars: child.vars,
          entityVars: child.patterns.flatMap((pattern) =>
            pattern.entity ? [pattern.entity] : []
          ),
          members,
        })
        return [parent]
      })
    }
    return parents
  }
  return attach(level(m, true), m.collections)
}

/**
 * A template invocation: the template's query merged with a bindings-only
 * query built from the call's arguments.
 *
 * Nothing new is introduced here, which is the whole point. A template is a
 * rule; its arguments are `$x=5`, which is a query; merging them is the
 * conjunction of two clause lists. Where a bound variable sits decides what it
 * does, and that was already how variables worked: in a match clause it
 * constrains (the property must equal the argument), in a `+` clause it
 * supplies (the property is written with it), and in both it does both.
 *
 * ```ts
 * import { filled, match } from '@yaks/graph'
 *
 * // `+foo.bar=$x` merged with `$x=5` writes a new entity with bar=5
 * filled(match('+foo.bar=$x'), { x: 5 }).patterns[0].sets
 * ```
 */
let operand = (value: unknown): string =>
  value instanceof Uint8Array ? toBase64(value) : String(value)

export let filled = (
  m: Match | string,
  args: Record<string, unknown> | string,
): Match => {
  let plan = typeof m == 'string' ? match(m) : m
  let values = typeof args == 'string' ? bound(args) : args
  let patterns = plan.patterns.map((p) => {
    let clauses = [...p.filter.clauses]
    // A bound variable in a match position is an ordinary predicate again:
    // the property must equal what the argument said.
    let binds = p.binds.filter((b) => {
      if (!(b.name in values)) return true
      clauses.push(eq(b.path.join('.'), operand(values[b.name])))
      return false
    })
    // In a write position it supplies the value instead.
    let sets = p.sets.map((s) => {
      let name = variable(s.value)
      return name && name in values
        ? { ...s, value: scalar(operand(values[name])) }
        : s
    })
    // Binding the pattern's entity variable pins it to one entity: the pattern
    // is about that row and no other.
    let entity = p.entity
    if (entity && entity in values) {
      clauses.push(eq('entity.eid', String(values[entity])))
      entity = undefined
    }
    return {
      ...p,
      ...(entity ? { entity } : { entity: undefined }),
      filter: { kind: 'and' as const, clauses },
      binds,
      sets,
      // A pattern that only wrote still only writes; one that gained a filter
      // clause now matches instead, which is what constraining it means.
      makes: p.makes && !clauses.length,
    }
  })
  return {
    ...plan,
    patterns,
    collections: plan.collections.map((child) => filled(child, values)),
    vars: plan.vars.filter((name) => !(name in values)),
  }
}

/** Limit a match to values held by its surrounding bindings, while keeping
 * those variables in the result so storage can attach each member to its
 * parent. A shared variable may occur in several patterns; their ordinary
 * equality join means narrowing one occurrence is enough. */
export let narrowed = (m: Match, choices: Record<string, unknown[]>): Match => {
  let patterns = [...m.patterns]
  for (let [name, values] of Object.entries(choices)) {
    let one = [...new Set(values.filter((v) => v != null).map(operand))]
    if (!one.length) return { ...m, empty: true }
    let i = patterns.findIndex((p) =>
      p.entity == name || p.binds.some((b) => b.name == name)
    )
    if (i < 0) continue
    let p = patterns[i]
    let path = p.entity == name
      ? 'entity.eid'
      : p.binds.find((b) => b.name == name)!.path.join('.')
    patterns[i] = {
      ...p,
      filter: {
        ...p.filter,
        clauses: [...p.filter.clauses, eq(path, list(...one))],
      },
    }
  }
  return { ...m, patterns }
}

/** The bindings a query carries: every `$name=value` in it, as plain values.
 * A query consisting of nothing but these is how a call's arguments are
 * written. */
export let bound = (source: string): Record<string, unknown> =>
  Object.fromEntries(
    declared(parse(source, { text: false })).values.map((
      [name, v],
    ) => [name, v.kind == 'scalar' || v.kind == 'time' ? v.raw : v]),
  )

// Both inputs are fixed values. Sharing the narrowed plan also lets storage
// reuse the filters it compiled for another graph with the same vocabulary.
let askedPlans = new WeakMap<Vocab, WeakMap<Match, Match | null>>()

/**
 * This match as this vocabulary can evaluate it, or `null` when it cannot be
 * evaluated at all.
 *
 * A component a vocabulary does not declare cannot be present on anything in
 * its graph. So a clause requiring that component to be absent holds for every
 * entity here and is dropped; one requiring it to be present holds for none,
 * and the pattern containing it can never fire. That is what lets one rule
 * text be correct in two different graphs: `!wake` constrains nothing in a
 * graph that never schedules anything, and constrains the result in one that
 * does.
 */
export let asked = (m: Match, v: Vocab): Match | null => {
  let plans = askedPlans.get(v)
  if (!plans) askedPlans.set(v, plans = new WeakMap())
  if (plans.has(m)) return plans.get(m)!
  let plan = asking(m, v)
  plans.set(m, plan)
  return plan
}

let asking = (m: Match, v: Vocab): Match | null => {
  // Does this vocabulary declare the name at all? Asked of its own tables
  // rather than through `aim`, which deliberately treats a bare name as a
  // possibly-undeclared component — a bundle may carry one before its schema
  // is loaded, and that tolerance is exactly what this question must not
  // inherit.
  let known = (path: string[]): boolean => {
    if (v.assoc(path[0])) return true
    if (v.comp(path[0])) {
      // A known reference can lead to a component only a different host
      // declares (e.g. `.created.by.person` in an app store).
      let back = v.turn(path)
      let forward = back < 0 ? path : path.slice(0, back)
      return forward.every((word, at) =>
        at % 2 != 0 || !!v.comp(word) ||
        word == 'entity' && forward[at + 1] == 'eid'
      )
    }
    // Only the intrinsic entity.eid path can route without a declaration.
    // An absent component is ordinary here, not an error to construct and catch.
    if (path[0] != 'entity' || path[1] != 'eid') return false
    try {
      v.aim(path.join('.'))
      return true
    } catch {
      return false
    }
  }
  // `!comp` and `!comp.prop`: the value-less `=` the grammar reads as "this is
  // absent".
  let absent = (c: Pred): boolean =>
    c.op == '=' && c.value?.kind == 'scalar' && c.value.raw === ''
  let prune = (c: Clause): Clause | boolean => {
    if (c.kind == 'and' || c.kind == 'or') {
      let kids = c.clauses.map(prune)
      let all = c.kind == 'and'
      if (kids.some((k) => k === !all)) return !all
      let kept = kids.filter((k) => k !== all) as Clause[]
      return kept.length ? { ...c, clauses: kept } : all
    }
    // A component this vocabulary never declared cannot be removed here
    // either, so a pattern requiring that never fires rather than being
    // dropped — the opposite of an absence test, which is trivially true when
    // the component cannot exist.
    if (c.kind == 'gone') return known([c.comp]) && c
    if (c.kind != 'pred' || known(c.path)) return c
    return absent(c)
  }
  let patterns: Pattern[] = []
  for (let p of m.patterns) {
    if (p.makes || !p.filter.clauses.length) {
      patterns.push(p)
      continue
    }
    if (p.binds.some((b) => !known(b.path))) return null
    let filter = prune(p.filter)
    if (filter === false) return null
    patterns.push({
      ...p,
      filter: filter === true ? { kind: 'and', clauses: [] } : filter as And,
    })
  }
  let collections: Match[] = []
  for (let child of m.collections) {
    let found = asked(child, v)
    if (found) collections.push(found)
    else {
      collections.push({
        patterns: [],
        collections: [],
        vars: [],
        empty: true,
        ...(child.none ? { none: true } : {}),
      })
    }
  }
  return { ...m, patterns, collections }
}
