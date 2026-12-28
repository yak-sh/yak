import { Unknown } from '@yaks/vocab/runtime'
/**
 * @yaks/render selects which renderer draws a bundle, and lists the actions a
 * bundle offers. A view name is tried from the right (Board.List.Tile →
 * List.Tile → Tile), applying any alias at each step; within one step, the
 * registration whose query has the most clauses wins, and registration order
 * breaks ties. A catch-all `true` scores 0.5. No rendering backend is imported
 * here.
 *
 * Editors use this same registry. Pass {comp, prop} to resolve and it matches
 * against a bundle-shaped projection of that property's declared schema rather
 * than against the entity: parse('.prop.type=string') selects a string
 * editor. The renderer still receives the original bundle and that context, so
 * it knows both the value and where a patch belongs. Property queries and
 * entity queries describe different subjects; register them under separate
 * view names. See prop.ts for the four queryable schema fields; @yaks/ux
 * registers its `Edit` controls this way.
 *
 * A missing view returns undefined unless a matching JSON view is registered.
 * An unnamed request considers the configured views (all by default).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { parse } from '@yaks/query'
 * import { loadVocab } from '@yaks/vocab/runtime'
 * import { define, resolve, type H } from '@yaks/render'
 *
 * let vocab = loadVocab([{ $defs: { doc: {
 *   component: true, properties: { title: { type: 'string' } },
 * } } }])
 * let bundle = { entity: { eid: 'a' }, doc: { title: 'A page' } }
 * let registry = define([{
 *   view: 'Tile', match: parse('.doc'),
 *   render: (b, h) => h('h2', null, String((b.doc as {title: string}).title)),
 * }])
 * let calls: unknown[] = []
 * let h: H<number> = (tag, props, ...children) =>
 *   calls.push({ tag, props, children })
 * let renderer = resolve(registry, bundle, 'Board.Tile', vocab)!
 * assertEquals(renderer.render(bundle, h, {}), 1)
 * assertEquals(calls, [{ tag: 'h2', props: null, children: ['A page'] }])
 * ```
 *
 * @module
 */

import type { Bundle, Filter } from '@yaks/match'
import type { Query } from '@yaks/query'
import type { Vocab } from '@yaks/vocab/runtime'
import { type ArchetypeLookup, archetypeMatch, drawable } from './archetype.ts'
export type { ArchetypeLookup } from './archetype.ts'
import { matchIn } from './namespace.ts'
export { contributed, needsIn, viewIn } from './namespace.ts'
import { projection, propVocab } from './prop.ts'
import type {
  Action,
  Context,
  Contributor,
  Options,
  Registration,
  Registry,
  Renderer,
  Selection,
} from './types.ts'

export { edit, type EditOptions } from './edit.ts'

export type { Bundle } from '@yaks/match'
export type { Query } from '@yaks/query'
export type {
  Action,
  Child,
  Context,
  Contributor,
  H,
  Options,
  Patch,
  Registration,
  Registry,
  RenderContext,
  Renderer,
  Rendering,
  Selection,
} from './types.ts'

/** Build an independent registry; earlier registrations win equal scores. */
export function define<R extends Renderer = Renderer, A = Action, E = Bundle>(
  renderers: readonly R[],
  options?: Options<NoInfer<A>, E>,
): Registry<R & Renderer, A, E>
export function define<R extends Registration, A = Action, E = Bundle>(
  renderers: readonly R[],
  options?: Options<NoInfer<A>, E>,
): Registry<R, A, E>
export function define<R extends Registration, A = Action, E = Bundle>(
  renderers: readonly R[],
  options: Options<NoInfer<A>, E> = {},
): Registry<R, A, E> {
  return { ...options, renderers: [...renderers] }
}

/** Prepend an overlay of renderers to this registry; earlier rows win equal
 * scores. */
export let extend = <R extends Registration>(
  registry: Selection<R>,
  renderers: readonly R[],
): void => {
  registry.renderers = [...renderers, ...registry.renderers]
}

// Selection asks the same registered queries again on every resolve, so
// compiling one per test made matching, not rendering, the cost of a view — a
// property row resolves its editor on each paint. The AST and the vocabulary
// are stable objects, so key the compiled predicate on the pair: each compiles
// once and a registry that is replaced drops its entries with it.
let cache = new WeakMap<Query, WeakMap<Vocab, Filter>>()
// A refused word stays unavailable for this query and immutable vocabulary.
let unavailable = new WeakMap<Query, WeakSet<Vocab>>()
let predicate = (match: Query, vocab: Vocab): Filter => {
  let byVocab = cache.get(match)
  if (!byVocab) cache.set(match, byVocab = new WeakMap())
  let f = byVocab.get(vocab)
  if (!f) byVocab.set(vocab, f = drawable(match, vocab))
  return f
}

let matches = (
  match: Registration['match'],
  bundle: Bundle,
  vocab: Vocab,
  archetypes?: ArchetypeLookup,
): boolean => {
  if (match === true) return true
  if (unavailable.get(match)?.has(vocab)) return false
  try {
    return archetypeMatch(match, bundle, vocab, archetypes) ??
      predicate(match, vocab)(bundle)
  } catch (error) {
    // Registrations travel between hosts. A host not speaking a view's words
    // cannot select it; even a bare absent component may be a property name
    // here. Query doors still refuse such a question, but selection skips it.
    if (error instanceof Unknown) {
      let absent = unavailable.get(match)
      if (!absent) unavailable.set(match, absent = new WeakSet())
      absent.add(vocab)
      return false
    }
    throw error
  }
}

let best = <R extends Registration>(
  pool: readonly R[],
  bundle: Bundle,
  vocab: Vocab,
  archetypes?: ArchetypeLookup,
): R | undefined => {
  let top: R | undefined
  let max = -Infinity
  for (let r of pool) {
    if (!matches(matchIn(r, vocab), bundle, vocab, archetypes)) continue
    // Shift the whole query tier so an empty conjunction beats the catch-all
    // while still ranking below every query with clauses.
    let score = r.match === true ? 0.5 : 1 + r.match.clauses.length
    if (score > max) {
      max = score
      top = r
    }
  }
  return top
}

// Only registration metadata is indexed. A new array (extend, preparation or
// host replacement) gets new pools; every selection still tests its bundle.
let pools = new WeakMap<
  readonly Registration[],
  Map<string, readonly Registration[]>
>()
let byView = <R extends Registration>(renderers: readonly R[]) => {
  let found = pools.get(renderers)
  if (!found) {
    let grouped = new Map<string, R[]>()
    for (let r of renderers) {
      let rows = grouped.get(r.view)
      if (rows) rows.push(r)
      else grouped.set(r.view, [r])
    }
    pools.set(renderers, found = grouped)
  }
  return found as Map<string, readonly R[]>
}

let walk = <R extends Registration>(
  registry: Selection<R>,
  bundle: Bundle,
  view: string | undefined,
  vocab: Vocab,
): R | undefined => {
  let { renderers, views, archetypes } = registry
  let named = byView(renderers)
  let pick = (name: string) =>
    best(named.get(name) ?? [], bundle, vocab, archetypes)
  if (!view) {
    return best(
      renderers.filter((r) => !views || views.includes(r.view)),
      bundle,
      vocab,
      archetypes,
    ) ?? pick('JSON')
  }
  for (let v = view; v; v = v.replace(/^[^.]+\.?/, '')) {
    let found = pick(v)
    if (found) return found
  }
  return pick('JSON')
}

// A property ask throws the entity away — the projection is the declaration, so
// the chosen control depends only on the registry, the vocabulary and the
// property's address, while a property row asks again on every paint. Remember
// the pick, and drop the whole memo when any of those three moves: define and
// extend assign the lists rather than splice them, so a re-registration (or a
// second vocabulary through the same registry) is honoured at once.
type Memo = {
  renderers: unknown
  views: unknown
  vocab: Vocab
  picks: Map<string, Registration | undefined>
}
let memos = new WeakMap<object, Memo>()
let memo = <R extends Registration>(registry: Selection<R>, vocab: Vocab) => {
  let m = memos.get(registry)
  let { renderers, views } = registry
  if (
    !m || m.renderers !== renderers || m.views !== views || m.vocab !== vocab
  ) {
    memos.set(registry, m = { renderers, views, vocab, picks: new Map() })
  }
  return m.picks as Map<string, R | undefined>
}

/**
 * Resolve the closest view, then its most specific renderer: the walk strips
 * the leftmost role at each step, so a short registration serves every longer
 * ask.
 */
export let resolve = <R extends Registration>(
  registry: Selection<R>,
  bundle: Bundle,
  view: string | undefined,
  vocab: Vocab,
  ctx: Context = {},
): R | undefined => {
  if (ctx.prop == null) return walk(registry, bundle, view, vocab)
  let picks = memo(registry, vocab)
  let key = `${view ?? ''}|${ctx.comp}|${ctx.prop}`
  if (picks.has(key)) return picks.get(key)
  // An undeclared property throws out of projection(); nothing is remembered.
  let found = walk(registry, projection(vocab, ctx), view, propVocab)
  picks.set(key, found)
  return found
}

/** Exact, matching tab views in configured order, without JSON fallback. */
export let applicable = <R extends Registration>(
  registry: Selection<R>,
  bundle: Bundle,
  vocab: Vocab,
  ctx: Context = {},
): string[] => {
  let archetypes = ctx.prop == null ? registry.archetypes : undefined
  if (ctx.prop != null) {
    bundle = projection(vocab, ctx)
    vocab = propVocab
  }
  let named = byView(registry.renderers)
  let views = registry.views ?? [...named.keys()]
  return views.filter((view) =>
    named.get(view)?.some((r) => matches(r.match, bundle, vocab, archetypes))
  )
}

/**
 * All matching contributions, preserving duplicates and registration order.
 * Static offerings are keyed by the component an entity carries; dynamic
 * contributors receive
 * the source supplied by the caller, while their queries read the bundle.
 * Conditions use the supplied vocabulary or define's default; run is never called.
 */
export function actions<R extends Registration, A>(
  registry: Registry<R, A>,
  bundle: Bundle,
  vocab?: Vocab,
): A[]
export function actions<R extends Registration, A, E>(
  registry: Registry<R, A, E>,
  bundle: Bundle,
  vocab: Vocab | undefined,
  source: E,
): A[]
export function actions<R extends Registration, A, E>(
  registry: Registry<R, A, E>,
  bundle: Bundle,
  vocab: Vocab | undefined = registry.vocab,
  source?: E,
): A[] {
  let test = (match: Registration['match']) => {
    if (match === true) return true
    if (!vocab) throw new Error('action conditions need a vocabulary')
    return matches(match, bundle, vocab, registry.archetypes)
  }
  let offered: readonly (A & { when?: Query })[]
  if (Array.isArray(registry.actions)) {
    // The three-argument overload accepts Bundle sources only.
    let input = (source === undefined ? bundle : source) as E
    offered = (registry.actions as readonly Contributor<A, E>[])
      .filter((c) => test(c.match)).flatMap((c) => c.acts(input))
  } else {
    offered = Object.entries(registry.actions ?? {}).flatMap(([comp, acts]) =>
      !comp.startsWith('$') && bundle[comp] && typeof bundle[comp] == 'object'
        ? acts
        : []
    )
  }
  return offered.filter((action) => !action.when || test(action.when))
}

export { type Prepared, prepared, rendering } from './prepare.ts'

/** The renderers of a view that say what they draw: their description, and
 * what they take, for a model to choose a view by. */
export let described = (
  registry: { renderers: readonly Registration[] },
  view: string,
): { description: string; schema?: unknown }[] =>
  registry.renderers.flatMap((r) =>
    r.view == view && r.description
      ? [{ description: r.description, schema: r.schema }]
      : []
  )
