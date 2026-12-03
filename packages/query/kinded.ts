// A kind named where a component goes. The kinds index an agent is given
// lists each kind by name (`- app: app{slug} doc{title}`), and a kind is often
// a name no component has, so `.app` is what the agent writes for "the apps".
import type { Clause } from './ast.ts'
import { map } from './map.ts'

/** What `kinded` asks of a vocabulary. */
export type Kinds = {
  comp: (name: string) => unknown
  assoc: (name: string) => unknown
  kind: (name: string) => { is: string[] } | undefined
  prop?: (comp: string, name: string) => unknown
}

let slug = (c: Clause) =>
  c.kind == 'pred' && c.path.length == 1 && c.path[0] == 'slug' && !c.where

// A selector can establish a kind for its conjunction. Across an alternation
// it must establish the same kind in every arm to apply outside that group.
export let selects = (v: Kinds, c: Clause, comp: string): boolean => {
  if (c.kind == 'and') return c.clauses.some((x) => selects(v, x, comp))
  if (c.kind == 'or') return c.clauses.every((x) => selects(v, x, comp))
  if (c.kind != 'pred' || c.not || c.where) return false
  if (c.op == '!' && c.path.length == 1) return c.path[0] == comp
  if (c.op != '=' || c.value?.kind != 'scalar' || !c.value.raw) return false
  if (c.path.length == 1 && c.path[0] == 'kind') {
    return v.kind(c.value.raw)?.is.includes(comp) ?? false
  }
  return c.path.length == 2 && c.path[0] == comp &&
    !!v.prop?.(comp, c.path[1])
}

// Resolve the short spelling within its own entity scope. Each reverse
// association's child predicate selects a different entity.
let slugs = (v: Kinds, c: Clause, kinds: string[] = []): Clause => {
  if (c.kind == 'and' || c.kind == 'or') {
    let scope = c.kind == 'and'
      ? [
        ...new Set([
          ...kinds,
          ...['app', 'space'].filter((k) =>
            v.prop?.(k, 'slug') && selects(v, c, k)
          ),
        ]),
      ]
      : kinds
    let clauses = c.clauses.map((x) => slugs(v, x, scope))
    return clauses.some((x, i) => x !== c.clauses[i]) ? { ...c, clauses } : c
  }
  if (c.kind != 'pred') return c
  if (c.where) {
    let where = slugs(v, c.where)
    return where === c.where ? c : { ...c, where }
  }
  return kinds.length == 1 && slug(c) ? { ...c, path: [kinds[0], 'slug'] } : c
}

/**
 * A query with each presence test of a kind's name, where no component or
 * reverse association has that name, read as the presence of every component
 * the kind is: `.app` is the entities wearing what makes an app, as `.task`
 * is the entities wearing a task, and `?app` asks for those components.
 * A bare `.slug` in a query selecting apps or spaces reads that kind's slug.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { kinded, parse } from '@yaks/query'
 *
 * let v = {
 *   comp: (n: string) => ['seat', 'venue', 'doc'].includes(n) || undefined,
 *   assoc: () => undefined,
 *   kind: (n: string) => n == 'booking' ? { is: ['seat', 'venue'] } : undefined,
 * }
 * assertEquals(kinded(v, parse('.booking ?doc')), parse('.seat .venue ?doc'))
 * assertEquals(kinded(v, parse('.seat')), parse('.seat'))
 * ```
 */
export let kinded = <C extends Clause>(v: Kinds, c: C): C => {
  let made = new WeakSet<Clause>()
  let hasSlug = false
  let out = map(c, (c) => {
    hasSlug ||= slug(c)
    // A conjunction holds the kind's components beside its other clauses, so
    // `.app ?doc` reads as `.app_part ?doc` and not as a group.
    if (c.kind == 'and' && c.clauses.some((x) => made.has(x))) {
      return {
        ...c,
        clauses: c.clauses.flatMap((x) =>
          made.has(x) && x.kind == 'and' ? x.clauses : [x]
        ),
      }
    }
    if (
      c.kind != 'pred' || c.path.length != 1 || c.op != '!' && c.op != '?' ||
      c.value != null || c.not || c.where
    ) return c
    let [name] = c.path
    let k = !v.comp(name) && !v.assoc(name) ? v.kind(name) : undefined
    if (!k?.is.length) return c
    let out: Clause = {
      kind: 'and',
      clauses: k.is.map((comp) => ({ ...c, path: [comp] })),
    }
    made.add(out)
    return out
  }) as C
  return hasSlug && v.prop && !v.comp('slug') && !v.assoc('slug') &&
      !v.kind('slug')?.is.length
    ? slugs(v, out) as C
    : out
}
