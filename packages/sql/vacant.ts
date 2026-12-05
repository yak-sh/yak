// Whether a query answers no rows, proved by its shape alone: a filter the
// binder folded to false (a presence test no archetype passes, an id no row
// holds), a source that is itself vacant, a union of vacant parts. A compile
// that proves it answers without asking the engine (./kept.ts `compile`).
import type { Expr, Query, Source, Stmt } from './ast.ts'

// Functions that fold every row into one: over no rows they still answer a
// row, so a vacant source does not make a vacant answer.
let FOLDS = new Set([
  'count',
  'sum',
  'min',
  'max',
  'avg',
  'total',
  'group_concat',
  'string_agg',
  'json_group_array',
  'json_group_object',
  'jsonb_group_array',
  'jsonb_group_object',
])

/** Whether a filter folded to false: no row passes it. */
export let falsy = (e: Expr | undefined): boolean => {
  if (!e) return false
  if (e.t == 'lit') return e.v === false || e.v === 0
  if (e.t == 'raw') return !e.params.length && /^\s*0\s*$/.test(e.sql)
  if (e.t == 'op' && e.op == 'and') return e.parts.some(falsy)
  if (e.t == 'op' && e.op == 'or') return e.parts.every(falsy)
  return false
}

// Whether an expression may fold rows: an aggregate anywhere in it, or text
// this package cannot read.
let folds = (e: Expr): boolean => {
  switch (e.t) {
    case 'fn':
      return FOLDS.has(e.name.toLowerCase()) || e.args.some(folds)
    case 'raw':
      return e.sql.includes('(')
    case 'op':
      return e.parts.some(folds)
    case 'not':
    case 'neg':
    case 'null':
    case 'cast':
    case 'as':
    case 'desc':
      return folds(e.e)
    case 'case':
      return [e.of, ...e.arms.flat(), e.else].some((x) => !!x && folds(x))
    default:
      return false
  }
}

let isQuery = (s: Stmt): s is Query =>
  s.t == 'select' || s.t == 'compound' || s.t == 'values' || s.t == 'each' ||
  s.t == 'raw'

/** Whether `q` answers no rows whatever the tables hold. */
export let vacant = (
  q: Query,
  ctes: ReadonlyMap<string, boolean> = new Map(),
): boolean => {
  switch (q.t) {
    case 'raw':
      return !!q.origin && isQuery(q.origin) && vacant(q.origin, ctes)
    case 'each':
      return !q.list.length
    case 'values':
      return !q.rows.length
    case 'compound': {
      let scope = within(ctes, q.with)
      let parts = q.parts.map((p) => vacant(p, scope))
      return q.op == 'intersect'
        ? parts.some(Boolean)
        : q.op == 'except'
        ? parts[0]
        : parts.every(Boolean)
    }
    case 'select': {
      let scope = within(ctes, q.with)
      let empty = (s: Source): boolean =>
        s.t == 'from'
          ? vacant(s.q, scope)
          : s.t == 'table'
          ? !s.schema && scope.get(s.name) === true
          : vacant(s, scope)
      let sources = q.from == null ? [] : [q.from].flat()
      let none = falsy(q.where) ||
        (q.limit?.t == 'lit' && q.limit.v === 0) ||
        sources.some(empty) ||
        (q.joins ?? []).some((j) => j.how != 'left' && empty(j.src))
      if (!none) return false
      // Over no rows, a grouped select answers no groups; an ungrouped one
      // that folds answers its one row.
      if (q.group?.length) return true
      return !q.having && !(q.cols ?? []).some(folds)
    }
  }
}

let within = (
  ctes: ReadonlyMap<string, boolean>,
  more: { name: string; q: Query; recursive?: boolean }[] = [],
) => {
  if (!more.length) return ctes
  let scope = new Map(ctes)
  for (let c of more) scope.set(c.name, !c.recursive && vacant(c.q, scope))
  return scope
}
