import { type Context, during, live as observed } from '@yaks/trace'
// The declarative way to extend a phase. A {@link Hook} is code that takes the
// bundles; a rule is a query over one bundle in the batch plus what the rule
// produces — and the query expresses both at once. `.entity, +!created` states
// what the rule needs (an entity the graph holds no `created` for) and what it
// does about it (add `created`, which is also what makes the rule fire exactly
// once, ever). A plugin declares rules beside its hooks, and the phase runs
// them.
//
// All rules in A phase see the same state. The bundles a phase's rules are
// evaluated against are composed once — what the graph holds for each entity,
// with this batch's patch folded in — before any rule fires. Two rules in one
// phase therefore see the same state and cannot react to each other's writes,
// which is exactly what the `created`/`updated` pair needs: creating an entity
// must not also count as updating it.
//
// The `*comp` write set is a rule's declaration of what it writes. The current
// version records it and refuses a `produce` or a `run` that writes outside
// it. In the effect phase it also names the writes that trigger the rule: at
// least one of them must appear in this batch, so the mere presence of a
// stored component cannot re-run an effect on an unrelated edit. A rule that
// declares no write set is unchecked — declaring one is opting in.
//
// Resources are the other half of a rule's match. `#Now` binds a singleton the
// phase provides — the batch's timestamp, its actor, the vocabulary, the
// calling program's environment — into the bundle under its own name, so `run`
// takes the bound bundle and nothing else: everything a rule reads, it named.
// Resources are built at most once per phase and are read-only; writing one is
// refused the same way a write outside the write set is. A resource is not part
// of the vocabulary, so a rule naming a resource nobody provides is an error,
// while a rule naming an undeclared component simply never matches.
//
// A resource name is capitalized — `#Actor`, `#Now` — because it is bound into
// the same bundle as the components, and a component name is lowercase. So
// `({ trashed, Actor, Now })` shows which is which, and a collision between
// the two is impossible rather than something to check for. A resource
// registered under a lowercase name is refused when the registry is built.
//
// A resource has the same shape as a component: an object of properties
// (`Now.at`, `Actor.by`) rather than a bare value. And like an entity written
// into a reference property, it converts to one value when a rule writes it
// into a property: `{ at: Now, by: Actor }` writes the timestamp and the
// actor's eid. That is not special-cased per resource — each resource declares
// what it converts to (see {@link stands}), a rule's patch resolves what it
// wrote, and a resource that converts to nothing writes nothing at all.
//
// What a resource is NOT is a value the match side can read:
// `expires.at<Now.at` would need a reference on the value side of a
// comparison, which the query grammar's values do not have (that is
// @yaks/logic's unification, planned). A rule that tries it is refused rather
// than silently compared against the literal text `Now.at`.

import { filter, index } from '@yaks/match'
import {
  type And,
  declared,
  parse,
  type Query as Ast,
  type Value,
} from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { after, each } from '@yaks/fp'
import type { Actor, Bundle, Comp, Eid } from './bundle.ts'
import { reserved } from './bundle.ts'
import { merged } from './gather.ts'
import { type Phase, PHASES } from './plugin.ts'
import type { Query, Tx } from './storage.ts'

/**
 * The context one phase's rules run in: the frozen state they are evaluated
 * against, and what they are built from. `bundles` is that state; the rest is
 * what the graph knows about the run.
 */
export type Tick = {
  /** An actual firing, not an evaluated match; never carry its match text. */
  tracing?: Context
  owner?: (rule: Rule) => string | undefined
  /** the component vocabulary this graph uses */
  vocab: Vocab
  /** the phase's transaction (a detached one outside the batch's own) */
  tx: Tx
  /** the moment a match compares relative times against, in ms (default:
   * the time the phase fires) */
  now?: number
  /** the phase running: what distinguishes a rule whose output still has to be
   * written from one whose output the `mutate` phase will write for it */
  phase: Phase
  /** the batch as this phase found it — what the rules are evaluated against.
   * An effect rule with a `*write` set requires one of those components to
   * appear in this batch for the matched entity, even when `of` supplies
   * more. */
  bundles: Bundle[]
  /** the singletons a rule may name with `#`, by name */
  resources: Record<string, Resource>
  /** The owning graph admits generated patches before they join the batch. */
  admit?: (bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>
  /** the graph as this batch found it, for the entities the batch names. A
   * rule asks about a component the batch does not carry — a condition on
   * `created`, say — through this; a phase with nothing gathered leaves it out,
   * and a rule then sees only the batch itself. */
  of?: (eid: Eid) => Bundle | undefined
}

/**
 * A resource: a singleton built from the phase context and bound into a rule's
 * bundle by `#Name`. It is built at most once per phase and only if a rule
 * asked for it, so an expensive one costs nothing until something names it.
 */
export type Resource = (tick: Tick) => unknown

/**
 * A resource's value: its properties, plus the one value it converts to when a
 * rule writes it into a property — the timestamp for `#Now`, the eid for
 * `#Actor`. It declares that the way any JavaScript value declares its
 * primitive conversion, so `${Now}` and a written `at: Now` agree by
 * construction.
 *
 * ```ts
 * import { stands } from '@yaks/graph'
 *
 * let Now = stands({ at: '2026-09-07T00:00:00.000Z' })
 * Now.at // '2026-09-07T00:00:00.000Z'
 * String(Now) // '2026-09-07T00:00:00.000Z'
 * ```
 *
 * The default is the component's first property, which is what a one-property
 * resource means and what both `{at}` and `{by, via}` want; a resource whose
 * first property is not the value it converts to passes that value explicitly.
 */
export let stands = <T extends Comp>(comp: T, value?: unknown): T => {
  // Set in place: an Object.assign from a literal holding the symbol is
  // several times slower, and every write stands its #Now and #Actor.
  ;(comp as Record<symbol, unknown>)[Symbol.toPrimitive] = () =>
    value === undefined ? Object.values(comp)[0] : value
  return comp
}

// What a resource written into a property converts to. Anything else is itself.
let worth = (v: unknown): unknown =>
  v && typeof v == 'object' && Symbol.toPrimitive in v
    ? (v as { [Symbol.toPrimitive]: () => unknown })[Symbol.toPrimitive]()
    : v

/**
 * The resources available to a phase, merged from what each provider offers —
 * the plugins first, then the graph's own, which take precedence. A name that
 * is not capitalized is refused here: the capital letter is the whole reason a
 * resource and a component can share one bundle without colliding.
 */
export let registry = (
  sets: (Record<string, Resource> | undefined)[],
): Record<string, Resource> => {
  let out: Record<string, Resource> = {}
  for (let set of sets) {
    for (let [name, make] of Object.entries(set ?? {})) {
      if (!/^[A-Z]/.test(name)) {
        throw new Error(
          `resource ${name} must be capitalized (#${
            name.slice(0, 1).toUpperCase() + name.slice(1)
          }): a lowercase name is a component`,
        )
      }
      out[name] = make
    }
  }
  return out
}

/**
 * What a rule's `run` is handed: the bundle it matched — the entity's
 * components, with the match's `+` components and its condition already
 * applied — plus the resources its `#names` referred to, under those names.
 * There is nothing else; a rule reads only what it declared.
 *
 * The resources @yaks/graph provides itself are typed here because the
 * core's own rules read them; a resource the calling program adds is reached by
 * name, like a component. The capital letter is what tells the two apart:
 * `({ trashed, Actor, Now })`.
 *
 * The bundle keeps the `$actor` the entity's own bundles named, where one did:
 * the writer of this entity when the batch carries more than one's work; and
 * likewise their `$at`, the moment it was written.
 */
export type Bound = Bundle & {
  /** `#Vocab` — the component vocabulary this graph uses */
  Vocab: Vocab
  /** `#Edits` — entities whose patches write content beyond marks */
  Edits: Set<Eid>
  /** `#Now` — the timestamp this transaction stamps with; `Now.at` reads it,
   * and a property written `at: Now` is given it */
  Now: { at: string }
  /** `#Actor` — who is writing this batch; a property written `by: Actor` is
   * given the eid, and nothing at all when no actor is named */
  Actor: Actor
}

/**
 * What a rule writes: components by name (or `null` to remove one), with no
 * identity of its own — the bundle it matched determines which entity it is
 * about. To write multiple entities use a declared rule's `emit` mapper.
 */
export type Patch = Record<string, Comp | null>

/**
 * A rule: a query over one bundle in the batch, plus what it produces.
 *
 * `produce` is the no-code case — a bundle template merged into the matched
 * bundle — and `run` covers everything else, as a function of the bound
 * bundle. The match's `+` components and its `!` condition are applied before
 * either, so the `run` of a rule that fires once already sees the component
 * that will stop it firing again.
 *
 * ```ts
 * import type { Rule } from '@yaks/graph'
 *
 * let dated: Rule = {
 *   name: 'trashed',
 *   phase: 'stamp',
 *   match: '*trashed, !trashed.at, #Now',
 *   run: ({ Now }) => ({ trashed: { at: Now } }),
 * }
 * ```
 */
export type Rule = {
  /** the phase it runs in */
  phase: Phase
  /** the query it matches, as text (parsed with bare-word text terms
   * disabled) or an already-parsed AST. `+comp` ensures the component exists,
   * `+!comp` also requires it did not already, so the rule fires once; `*comp`
   * declares the write set (and requires the component to be present);
   * `#Name` binds a resource; the rest filters. An effect rule with a write
   * set only runs when this batch writes one of those components on the
   * matched entity. */
  match: Query
  /** components to merge into the matched bundle, verbatim */
  produce?: Patch
  /** anything else: the bound bundle in, the patch to write out (or nothing) */
  run?: (bound: Bound) => Patch | undefined | Promise<Patch | undefined>
  /** a name, used by the refusal that reports which rule wrote outside its
   * write set */
  name?: string
}

// A rule's match, compiled: the test, plus the names its sigils referred to. A
// `test` of null means this graph's vocabulary declares none of the components
// the rule is about — the rule never fires, which is not an error.
type Ready = {
  query: And | null
  ensures: string[]
  gates: string[]
  resources: string[]
  writes: string[]
  requires: string[]
  cites: string[]
  allowed: Set<string>
  checked: boolean
}

// The capitalized names a match compares against: `expires.at<Now.at` parses
// as a comparison with the literal text `Now.at`, because a value in this
// grammar is always a literal. Only the running phase knows which of these
// names is a resource, so the names are carried along and `fire` refuses the
// ones the phase provides rather than comparing against their text.
let cited = (f: And): string[] =>
  f.clauses.flatMap((c) => c.kind == 'pred' ? raws(c.value) : [])
    .filter((raw) => /^[A-Z][A-Za-z_]*(\.|$)/.test(raw))
    .map((raw) => raw.split('.')[0])

// Every literal inside a value, in any of its forms — a single value, a list
// of them, or the two ends of a range.
let raws = (v: Value | null): string[] =>
  !v
    ? []
    : v.kind == 'scalar' || v.kind == 'time'
    ? [v.raw]
    : v.kind == 'list'
    ? v.items.flatMap(raws)
    : [...raws(v.lo), ...raws(v.hi)]

// Every component a match names, wherever it names it: the filter reads them,
// and the `+`/`!` parts write and test them. Which components a rule is about
// decides whether it can ever fire in a given graph — a store whose vocabulary
// has no `sweep` component cannot have a rule about one, and asking for it
// there is not an error.
let words = (f: And): string[] =>
  f.clauses.flatMap((c) => c.kind == 'pred' && c.path.length ? [c.path[0]] : [])

// What a rule's match says in any vocabulary: its declaration, the components
// it names outright, and the query it selects with. Rules are predicates:
// ordering and windowing do not decide which entities fire, so those clauses
// are dropped.
type Parsed = {
  match: Rule['match']
  key: string
  d: ReturnType<typeof declared>
  named: string[]
  query: And
  // What it compiled to in each vocabulary it has met.
  in: WeakMap<Vocab, Ready>
}

// A match written as text shares its parsed declaration and per-vocabulary
// compilation across rules. Factories make new rules for each graph, but their
// callbacks and templates do not change what the match selects. Trees remain
// per rule, and a changed match is read again, including a tree edited in place.
let cache = new WeakMap<Rule, Parsed>()
let strings = new Map<string, Parsed>()
let MATCHES = 1024

let parsed = (r: Rule): Parsed => {
  let key = typeof r.match == 'string' ? r.match : JSON.stringify(r.match)
  let hit = cache.get(r)
  if (hit && hit.match === r.match && hit.key == key) return hit
  if (typeof r.match == 'string') {
    hit = strings.get(key)
    if (hit) {
      strings.delete(key)
      strings.set(key, hit)
      cache.set(r, hit)
      return hit
    }
  }
  let ast: Ast = typeof r.match == 'string'
    ? parse(r.match, { text: false })
    : r.match
  let d = declared(ast)
  let made: Parsed = {
    match: r.match,
    key,
    d,
    named: [...d.gates, ...d.ensures, ...d.writes],
    query: {
      ...d.filter,
      clauses: d.filter.clauses.filter((c) =>
        !['order', 'limit', 'after'].includes(c.kind)
      ),
    },
    in: new WeakMap(),
  }
  cache.set(r, made)
  if (typeof r.match == 'string') {
    strings.set(key, made)
    if (strings.size > MATCHES) strings.delete(strings.keys().next().value!)
  }
  return made
}

let compile = (r: Rule, v: Vocab): Ready => {
  let p = parsed(r)
  let hit = p.in.get(v)
  if (hit) return hit
  let { d, named } = p
  let ready: Ready = {
    query: null,
    ensures: d.ensures,
    gates: d.gates,
    resources: d.resources,
    writes: d.writes,
    requires: d.writes.filter((c) =>
      !d.ensures.includes(c) && !d.gates.includes(c)
    ),
    cites: cited(d.filter),
    allowed: new Set(named),
    checked: d.writes.length > 0,
  }
  // A rule about a component this graph does not declare never fires, and
  // that is not an error: the stamp rules ship with the core, and a vocabulary
  // need not declare `created` at all. Every component the rule names counts.
  // The ones it gates, ensures and writes are named outright, and the test for
  // an absent component compiles whether or not it was declared, so they are
  // looked up here. The ones it only reads are found by compiling it — one
  // store's `schedule` is a component another store has never heard of, and
  // both hold the same rule list. A rule whose components all exist and still
  // will not compile is a mistake, and throws.
  if (named.every((c) => !!v.comp(c))) {
    try {
      // Validate once, but retain the tree rather than a predicate whose
      // relative-time literals would keep the first firing's clock. The
      // filter refuses whatever the matcher would (@yaks/match), and refreshes
      // time-dependent predicates for each phase's moment.
      filter(p.query, v)
      ready.query = p.query
    } catch (e) {
      if (words(d.filter).every((c) => !!v.comp(c))) throw e
    }
  }
  p.in.set(v, ready)
  return ready
}

// How a refusal identifies a rule: its name, or its query, which identifies it
// well enough.
let named = (r: Rule): string => r.name ?? String(r.match)

// A resource written into a property becomes the value it converts to — `at:
// Now` the timestamp, `by: Actor` the eid — and a resource that converts to
// nothing writes nothing, so a rule needs no `actor.by ? … : {}` around the
// property it wanted to write. A component containing one is rebuilt rather
// than edited in place, because a `produce` template is the rule's own object
// and a rule fires more than once.
let resolved = (p: Patch): Patch => {
  let out: Patch = {}
  for (let [name, comp] of Object.entries(p)) {
    if (!comp) {
      out[name] = comp
      continue
    }
    let made: Comp = {}
    let moved = false
    for (let [prop, v] of Object.entries(comp)) {
      let stood = worth(v)
      if (stood !== v) moved = true
      if (stood !== undefined) made[prop] = stood
    }
    out[name] = moved ? made : comp
  }
  return out
}

// The components a rule's patch writes, ignoring the identity and the `$`
// keys.
let wrote = (p: Patch): string[] => Object.keys(p).filter((k) => !reserved(k))

// An effect with a declared write set cannot observe an unrelated edit.
// This is only read planning: fire still validates every rule/resource and
// decides matches from its frozen view.
export let observes = (rule: Rule, vocab: Vocab, bundle: Bundle): boolean => {
  let ready = compile(rule, vocab)
  return !ready.checked || ready.writes.some((name) => name in bundle)
}

/** Every component a rule's match names that this vocabulary declares: what
 * a phase evaluating it must answer for each entity it sees (`Tick.of`),
 * beyond what the batch carries. Read planning for the gather; nothing for a
 * rule that cannot fire here. */
export let sees = (rule: Rule, vocab: Vocab): string[] => {
  let ready = compile(rule, vocab)
  if (!ready.query) return []
  return [...new Set([...ready.allowed, ...words(ready.query)])]
    .filter((c) => c != 'entity' && !!vocab.comp(c))
}

let wearing = (b: Bundle | undefined, name: string): boolean =>
  b?.[name] != null && typeof b[name] == 'object'

/**
 * Run the rules of one phase over a batch: the bundles in, the bundles plus
 * what the rules produced out.
 *
 * Every rule is matched against the same frozen state before any of them
 * writes. A phase that runs after `mutate` writes what its rules produced
 * through the transaction; before `mutate`, the patches simply join the batch
 * and `mutate` writes them like any other.
 */
export let fire = (
  rules: Rule[],
  tick: Tick,
): Bundle[] | Promise<Bundle[]> => {
  let { bundles } = tick
  // The rules that can match here, each compiled once. A phase none of whose
  // rules can match costs nothing more.
  let live: [Rule, Ready][] = []
  for (let r of rules) {
    let ready = compile(r, tick.vocab)
    // Checked before the match, and whether or not this rule could ever fire
    // here: a resource nobody provides means the rule asks for something that
    // does not exist, which should throw rather than silently do nothing.
    for (let name of ready.resources) {
      if (!(name in tick.resources)) {
        throw new Error(
          `rule ${named(r)} names #${name}, which nothing provides`,
        )
      }
    }
    for (let name of ready.cites) {
      if (name in tick.resources) {
        throw new Error(
          `rule ${
            named(r)
          } compares against #${name}, which the match cannot ` +
            `see: read it in run()`,
        )
      }
    }
    if (ready.query) live.push([r, ready])
  }
  // A component a rule requires, given by no patch and held by no entity here,
  // keeps that rule from matching: known before any view is built.
  let somewhere = (name: string): boolean =>
    name == 'entity' ||
    bundles.some((b) =>
      wearing(b, name) || wearing(tick.of?.(b.entity.eid), name)
    )
  live = live.filter(([, ready]) => ready.requires.every(somewhere))
  if (!live.length) return bundles
  // One view per entity, not per patch: the phases add bundles to the batch
  // as they go, and a rule is about the entity, so it must not fire once per
  // patch that mentions that entity.
  let watching = tick.phase == 'effect' && live.some(([, r]) => r.checked)
  let written = watching ? new Map<Eid, Set<string>>() : undefined
  let views: Bundle[]
  if (bundles.length == 1) {
    let b = bundles[0]
    let view = merged(tick.of?.(b.entity.eid) ?? null, b)
    if (b.$actor && !view.$actor) view = { ...view, $actor: b.$actor }
    if (b.$at && !view.$at) view = { ...view, $at: b.$at }
    views = [view]
    written?.set(b.entity.eid, new Set(Object.keys(b)))
  } else {
    let seen = new Map<Eid, Bundle>()
    for (let b of bundles) {
      let eid = b.entity.eid
      let view = merged(seen.get(eid) ?? tick.of?.(eid) ?? null, b)
      // The writer the entity's own bundles named, where one did: a batch can
      // carry more than one writer's work (./stamp.ts `writers`).
      if (b.$actor && !view.$actor) view = { ...view, $actor: b.$actor }
      // And the moment they named (./stamp.ts `moment`).
      if (b.$at && !view.$at) view = { ...view, $at: b.$at }
      seen.set(eid, view)
      if (written) {
        let names = written.get(eid) ?? new Set<string>()
        for (let name of Object.keys(b)) names.add(name)
        written.set(eid, names)
      }
    }
    views = [...seen.values()]
  }
  // Births and earlier phases add patches for the same entity. Selection is
  // over entities, so a one-entity view still needs only one predicate.
  let single = views.length == 1
  let among = single
    ? {
      list: views,
      of: (eid: Eid) => eid == views[0].entity.eid ? views[0] : undefined,
    }
    : index(views)
  // Built once, however many rules name it: `#Now` is a single timestamp for
  // the whole phase because the resource is called once for the whole phase.
  let held = new Map<string, unknown>()
  let hold = (name: string): unknown => {
    if (!held.has(name)) held.set(name, tick.resources[name](tick))
    return held.get(name)
  }
  // Every match is evaluated before any rule acts.
  let hits: [Rule, Ready, number][] = []
  // Every predicate shares the frozen reference index. Testing views directly
  // retains their positions without building a second selection and id map.
  let moment = { now: tick.now ?? Date.now() }
  for (let [r, ready] of live) {
    // A mutable component not added by this rule must already be present.
    // These are unconditional clauses of the rule's filter (declared()), so
    // no frozen view wearing them means no match, including across references.
    // Resources and literal citations were validated before narrowing here.
    if (ready.requires.length) {
      let possible = false
      for (let view of views) {
        let complete = true
        for (let name of ready.requires) {
          let c = view[name]
          if (name != 'entity' && (c == null || typeof c != 'object')) {
            complete = false
            break
          }
        }
        if (complete) {
          possible = true
          break
        }
      }
      if (!possible) continue
    }
    let test = filter(ready.query!, tick.vocab, moment)
    for (let i = 0; i < views.length; i++) {
      let v = views[i]
      if (!test(v, among)) continue
      if (
        tick.phase == 'effect' && ready.checked &&
        !ready.writes.some((name) => written!.get(v.entity.eid)?.has(name))
      ) continue
      hits.push([r, ready, i])
    }
  }
  if (!hits.length) return bundles
  let firing = (out: Bundle[], [r, ready, i]: [Rule, Ready, number]) => {
    let patch: Patch = {}
    // The match guarantees a `+!` component is absent; a `+` component may
    // already be present.
    for (let c of ready.gates) patch[c] = {}
    for (let c of ready.ensures) if (!views[i][c]) patch[c] = {}
    Object.assign(patch, r.produce)
    // What the rule sees: the entity's view, the components the `+` and `+!`
    // clauses just added, and the resources it named. The cast is
    // unavoidable — which resources are present depends on the rule's own
    // match, which no static type can express.
    let got: Record<string, unknown> = {}
    for (let name of ready.resources) got[name] = hold(name)
    let bound = { ...views[i], ...patch, ...got } as Bound
    return after(r.run?.(bound), (made) => {
      Object.assign(patch, made)
      patch = resolved(patch)
      let names = wrote(patch)
      let read = names.filter((c) => c in tick.resources)
      if (read.length) {
        throw new Error(
          `rule ${named(r)} wrote the resource ${
            read.map((c) => `#${c}`).join(', ')
          }: resources are read-only`,
        )
      }
      if (ready.checked) {
        let stray = names.filter((c) => !ready.allowed.has(c))
        if (stray.length) {
          throw new Error(
            `rule ${named(r)} wrote outside its *write set: ` +
              stray.join(', '),
          )
        }
      }
      if (!names.length) return out
      out.push({ entity: { eid: views[i].entity.eid }, ...patch })
      return out
    })
  }
  return after(
    each(
      hits,
      [] as Bundle[],
      tick.tracing && observed(tick.tracing)
        ? (out, hit) => {
          if (!tick.tracing || !observed(tick.tracing)) return firing(out, hit)
          let [r] = hit
          return during(
            tick.tracing!.channel.begin({
              kind: 'rule',
              name: r.name ?? 'rule',
              package: '@yaks/graph',
              parent: tick.tracing!.parent,
              plugin: tick.owner?.(r) ?? tick.tracing!.plugin,
            }),
            () => firing(out, hit),
          )
        }
        : firing,
    ),
    (made) => {
      if (!made.length) return bundles
      // A phase's rules run after its core work, so from `mutate` onwards the
      // batch has already been written and whatever a rule produced has to be
      // written here. Before `mutate`, it is still to come and will write it.
      let late = PHASES.indexOf(tick.phase) >= PHASES.indexOf('mutate')
      return after(
        tick.admit ? tick.admit(made) : made,
        (accepted) =>
          late
            ? after(tick.tx.patch(accepted), () => [...bundles, ...accepted])
            : [...bundles, ...accepted],
      )
    },
  )
}
