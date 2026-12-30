// Structural SQL observations. Lowered SQL retains its origin, so observers
// inspect the statement's nodes without parsing its text.
import {
  type Expr,
  lit,
  type Query,
  raw,
  type Select,
  type Source,
  type Stmt,
} from './ast.ts'
import type { Row } from './driver.ts'
import { vacant } from './vacant.ts'

let source = (s?: Source | Source[]): string => {
  if (!s) return ''
  if (Array.isArray(s)) return source(s[0])
  if (s.t == 'table') return s.name
  if (s.t == 'from') return relation(s.q)
  return s.table ?? (s.origin ? relation(s.origin) : '')
}

let relation = (s: Stmt): string => {
  switch (s.t) {
    case 'raw':
      return s.table ?? (s.origin ? relation(s.origin) : '')
    case 'select':
      return source(s.from)
    case 'compound':
      return s.parts.length ? relation(s.parts[0]) : ''
    case 'insert':
      return s.into
    case 'update':
    case 'alter table':
      return s.table
    case 'analyze':
      return s.table ?? ''
    case 'delete':
      return s.from
    case 'create index':
    case 'create trigger':
      return s.on
    case 'create table':
    case 'create virtual table':
    case 'create view':
    case 'drop':
      return s.name
    case 'explain query plan':
      return relation(s.of)
    default:
      return ''
  }
}

export let statement = (s: Stmt): string => {
  if (s.t == 'raw' && s.origin) return statement(s.origin)
  if (s.t == 'pragma') return `${s.name} pragma`
  let verb = s.t == 'raw' || s.t == 'compound' ? 'select' : s.t
  let table = relation(s)
  return table ? `${table} ${verb}` : verb
}

export let writing = (s: Stmt): boolean =>
  s.t == 'raw' && s.origin
    ? writing(s.origin)
    : s.t == 'insert' || s.t == 'update' || s.t == 'delete'

// A direct, named COUNT(*): the rows its selection matched.
let tally = (e: Expr): boolean =>
  e.t == 'fn' && e.name.toLowerCase() == 'count' && !e.distinct &&
  e.args.length == 1 && e.args[0].t == 'star'

// A scalar subquery that answers one COUNT(*) of its own selection.
let counted = (q: Query): boolean =>
  q.t == 'select' && !q.group?.length && q.cols?.length == 1 &&
  tally(q.cols[0].t == 'as' ? q.cols[0].e : q.cols[0])

// What a FROM-less select's column counts: a COUNT(*), a scalar subquery of
// one, or a CASE whose every outcome is one of those. A store's count in a
// time window chooses its road that way (bind.ts `countInRange`); a day's
// count of the tracker's turn parts read 103,564 rows for its answer and was
// told as a scan that returned 1 (bug 0916f0d9).
let measures = (e: Expr): boolean =>
  tally(e) ||
  e.t == 'sub' && counted(e.q) ||
  e.t == 'case' && e.else != null &&
    e.arms.every(([, then]) => measures(then)) &&
    measures(e.else)

let alone = (s: Select): boolean =>
  s.from == null || Array.isArray(s.from) && !s.from.length

// The columns of a select that count the rows it matched.
let counting = (s: Select): string[] =>
  (s.cols ?? []).flatMap((c) =>
    c.t == 'as' && (alone(s) ? measures(c.e) : tally(c.e)) ? [c.name] : []
  )

/** Rows represented by an answer, including each group's COUNT(*) inputs.
 * Only a direct, named COUNT(*) qualifies: nullable/distinct counts, windows
 * and scalar subqueries do not measure the outer selection's cardinality. A
 * select that reads no table answers one row, so there a scalar subquery's
 * COUNT(*), or a CASE choosing among such counts, is what it represents. An
 * `ANALYZE` answers nothing, but its statistics count every row it `read`, so
 * it represents them all; so does a `CREATE INDEX`, which weighs every row of
 * its table for the index, though a partial one keeps few of them. */
export let cardinality = (s: Stmt, rows: Row[], read = 0): number => {
  if (s.t == 'raw' && s.origin) return cardinality(s.origin, rows, read)
  if (s.t == 'analyze' || s.t == 'create index') {
    return Math.max(rows.length, read)
  }
  if (s.t != 'select') return rows.length
  let counts = counting(s)
  return Math.max(
    rows.length,
    ...counts.map((name) =>
      rows.reduce((sum, row) => {
        let n = Number(row[name])
        return sum + (Number.isFinite(n) && n >= 0 ? n : 0)
      }, 0)
    ),
  )
}

/** What the observers here and `vacant` read of a query, without its tree: its
 * verb, its table, the columns that count rows, and whether it is vacant. A
 * statement kept for its next call (./kept.ts) keeps this as its origin, since
 * the whole tree weighs many times its text. */
export let outline = (s: Stmt): Stmt => {
  if (s.t != 'select' && s.t != 'compound') return s
  let name = relation(s)
  let slim: Select = {
    t: 'select',
    cols: s.t == 'select'
      ? counting(s).map((name) => ({
        t: 'as',
        e: { t: 'fn', name: 'count', args: [{ t: 'star' }] },
        name,
      }))
      : [],
    from: s.t == 'select' && alone(s) ? undefined : raw(name, [], name),
  }
  // Nothing is selected of a vacant query, so no fold answers a row over it.
  if (vacant(s)) slim = { ...slim, cols: [], where: lit(0) }
  return s.t == 'select'
    ? slim
    : { t: 'compound', op: 'union all', parts: [slim] }
}
