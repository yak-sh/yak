// A structural walk shared by query interpreters. The mapper sees children
// before their parent; unchanged subtrees keep their identity.
import { type And, and, type Clause, fields, or, type Walk } from './ast.ts'
import { stringify } from './stringify.ts'

/** Map every clause, including boolean groups, reverse-association tests and
 * the queries a batch joins. */
export let map = <C extends Clause>(clause: C, f: (c: Clause) => Clause): C => {
  let next: Clause = clause
  if (clause.kind == 'and' || clause.kind == 'or') {
    let clauses: Clause[] | undefined
    for (let i = 0; i < clause.clauses.length; i++) {
      let was = clause.clauses[i]
      let c = map(was, f)
      if (c !== was) clauses ??= clause.clauses.slice(0, i)
      clauses?.push(c)
    }
    if (clauses) next = { ...clause, clauses }
  } else if (clause.kind == 'pred' && clause.where) {
    let where = map(clause.where, f)
    if (where !== clause.where) next = { ...clause, where }
  } else if (clause.kind == 'join') {
    let others = clause.with.map((w) => {
      let query = map(w.query, f)
      return query === w.query ? w : { ...w, query }
    })
    if (others.some((w, i) => w !== clause.with[i])) {
      next = { ...clause, with: others }
    }
  }
  return f(next) as C
}

/** The property paths a query's predicates, ordering and projection name,
 * dotted: what a store asks before working out a value too costly to read
 * unasked.
 *
 * ```ts
 * import { parse, paths } from '@yaks/query'
 * import { equal } from '@yaks/testing'
 *
 * equal(paths(parse('.build.cost>1 .order=-created.at .fields=doc.title')), [
 *   'build.cost',
 *   'created.at',
 *   'doc.title',
 * ])
 * ```
 */
export let paths = (clause: Clause): string[] => {
  let out: string[] = []
  map(clause, (c) => {
    if ('path' in c) out.push(c.path.join('.'))
    if (c.kind == 'order') out.push(c.value.replace(/^-/, ''))
    if (c.kind == 'fields') {
      for (let f of c.fields) out.push(f.path.join('.'))
    }
    return c
  })
  return out
}

/** The words a query searches for among the rows it selects: its text
 * clauses, alone or in groups, and not a reverse-association test's, whose
 * words are about other entities.
 *
 * ```ts
 * import { parse, words } from '@yaks/query'
 * import { equal } from '@yaks/testing'
 *
 * equal(words(parse('moss "the vale" (.task | crash)')), [
 *   'moss',
 *   'the vale',
 *   'crash',
 * ])
 * equal(words(parse('.task .limit=5')), [])
 * ```
 */
export let words = (clause: Clause): string[] =>
  clause.kind == 'text'
    ? [clause.value]
    : clause.kind == 'and' || clause.kind == 'or'
    ? clause.clauses.flatMap(words)
    : []

/** The query asking whether any walk of these was cut at `WALK_LIMIT`: it
 * selects the target of each one that was. Undefined where no walk could be,
 * since a walk with a depth cap has no such limit.
 *
 * ```ts
 * import { cutOf, parse, stringify } from '@yaks/query'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   stringify(cutOf(parse('.task&.requires->T-42'))!),
 *   '.requires[cut]->T-42&.fields=entity.eid',
 * )
 * equal(cutOf(parse('.task&.requires[<=3]->T-42')), undefined)
 * ```
 */
export let cutOf = (...queries: Clause[]): And | undefined => {
  let walks = new Map<string, Walk>()
  for (let q of queries) {
    map(q, (c) => {
      if (c.kind == 'walk' && c.depth == null && !c.cut) {
        let asks: Walk = { ...c, cut: true }
        walks.set(stringify(and(asks)), asks)
      }
      return c
    })
  }
  let all = [...walks.values()]
  if (!all.length) return
  return and(all.length == 1 ? all[0] : or(...all), fields('entity.eid'))
}
