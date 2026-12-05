// SQL as data. Every statement a package sends to SQLite is a value built from
// these nodes — a select, an insert, a trigger, a pragma — and ./render.ts is
// the one place a value becomes text. A package that needs a statement builds
// the node; it never writes the text.
//
// The shape follows SQLite's own grammar, one node per construct: expressions
// (a column, a bound value, a call, an operator, a subquery), queries (a
// select, a compound, a values list), the writes, and the schema statements.
// A statement is a plain object carrying a `t` tag, so a caller writes it as a
// literal and a pass can look inside it before it is rendered:
//
// ```ts
// import { col, eq, render, val } from '@yaks/sql'
//
// render({ t: 'select', cols: [col('v')], from: { t: 'table', name: 'meta' },
//   where: eq(col('k'), val('epoch')) })
// // { sql: 'select "v" from "meta" where "k" = ?', params: ['epoch'] }
// ```
//
// Names are identifiers, always quoted; a value is a bound parameter, or, where
// SQLite binds none (a trigger, a view, a default) or a bounded collection
// needs no virtual rows, a literal the renderer
// quotes. A function, an operator, a type and a pragma are checked against
// what a name can be, so no string a caller holds becomes SQL text by passing
// through here.
//
// One node cannot be built outside this package: `Raw`, SQL this package
// already wrote — what `render` returns, and the lowerings the query compiler
// makes. A rendered statement can therefore sit inside another (a compiled
// query as a subquery), and nothing else can.

/** A value bound to a statement: what a driver hands the engine. */
export type Param = string | number | bigint | boolean | null | Uint8Array

// The mark only this package can put on a node. A caller cannot name it, so it
// cannot build a `Raw` — the one node that carries text.
const RAW: unique symbol = Symbol('raw')

/** SQL this package wrote, with the parameters it binds, in order — a rendered
 * statement, or a fragment the compiler lowered. */
export type Raw = {
  t: 'raw'
  physical?: boolean
  sql: string
  params: Param[]
  /** Structural origin retained by rendering, for observers that must never
   * infer code names from SQL text or bound values. */
  origin?: Stmt
  /** The logical table of a compiler-lowered source or statement. */
  table?: string
  /** A complete relation whose identifiers are local to its own query. */
  closed?: boolean
  [RAW]: true
}

/** A fragment this package wrote, marked as such. Not exported from the
 * package: every caller outside it builds nodes instead. */
export let raw = (
  sql: string,
  params: Param[] = [],
  table?: string,
  origin?: Stmt,
): Raw => ({
  t: 'raw',
  sql,
  params,
  table,
  origin,
  [RAW]: true,
})

/** Whether a value is a {@link Raw} this package made. */
export let isRaw = (x: unknown): x is Raw =>
  !!x && typeof x == 'object' && RAW in x

// The query compiler's own lowering: a piece of SQL and what it binds, before
// it is marked. A value from the filter grammar is text or a number.
export type Bind = string | number
export type Frag = { sql: string; params: Param[] }

/** A lowered fragment as a node. */
export let cond = (f: Frag): Raw => raw(f.sql, f.params)

/** An expression: a value in a column list, a condition, an argument. */
export type Expr =
  | Raw
  | { t: 'col'; name: string; of?: string }
  | { t: 'val'; v: Param }
  | { t: 'lit'; v: string | number | boolean | null }
  | { t: 'fn'; name: string; args: Expr[]; distinct?: boolean }
  | { t: 'star'; of?: string }
  | { t: 'op'; op: Op; parts: Expr[] }
  | { t: 'not'; e: Expr }
  | { t: 'neg'; e: Expr }
  | { t: 'null'; e: Expr; not?: boolean }
  | { t: 'in'; e: Expr; set: Query | Expr[] }
  | { t: 'exists'; q: Query }
  | { t: 'sub'; q: Query }
  | { t: 'case'; of?: Expr; arms: [Expr, Expr][]; else?: Expr }
  | { t: 'cast'; e: Expr; as: string }
  | { t: 'as'; e: Expr; name: string }
  | { t: 'desc'; e: Expr }
  | { t: 'over'; fn: Expr; partition?: Expr[]; order?: Expr[] }
  | { t: 'raise'; how: Refusal; msg?: string }
  | { t: 'interval'; n: number; unit: Unit }

/** A span of time an `interval` counts in. SQLite has none; Analytics Engine
 * SQL writes one as `INTERVAL '7' DAY` (./analytics.ts). */
export type Unit = 'YEAR' | 'MONTH' | 'DAY' | 'HOUR' | 'MINUTE' | 'SECOND'

/** How a trigger's `raise` ends the statement that fired it. */
export type Refusal = 'ignore' | 'rollback' | 'abort' | 'fail'

/** The infix operators an `op` node joins its parts with. */
export type Op =
  | 'and'
  | 'or'
  | '='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'is'
  | 'is not'
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '||'
  | 'like'
  | 'glob'
  | 'match'
  | '->'
  | '->>'

/** A query: what a subquery, a CTE, an `in` and an `insert … select` take. */
export type Query = Select | Compound | Values | Raw | Each

export type Select = {
  t: 'select'
  with?: Cte[]
  distinct?: boolean
  /** the projected expressions; none selects `*` */
  cols?: Expr[]
  /** one source, or several joined by commas (the planner picks the order) */
  from?: Source | Source[]
  joins?: Join[]
  where?: Expr
  group?: Expr[]
  having?: Expr
  order?: Expr[]
  limit?: Expr
  offset?: Expr
}

export type Compound = {
  t: 'compound'
  with?: Cte[]
  op: 'union' | 'union all' | 'intersect' | 'except'
  parts: Query[]
  order?: Expr[]
  limit?: Expr
  offset?: Expr
}

export type Values = { t: 'values'; rows: Expr[][] }

/** A collection, written the way its host reads one cheapest ({@link each}). */
export type Each = { t: 'each'; list: readonly Param[] }

/** What a query reads from: a table (a table-valued function when it has
 * `args`), or a query of its own. */
export type Source =
  | Raw
  | {
    t: 'table'
    name: string
    /** The database it is in, where an unqualified name would find another:
     * `main` beside a temporary view of the same name. */
    schema?: string
    /** This name and its columns already describe physical storage. */
    physical?: boolean
    args?: Expr[]
    as?: string
    /** Require a named index, or disable secondary indexes when false. */
    indexed?: string | false
    /** Read only to choose between plans whose answers agree, such as
     * whether a table holds any row at all: a reader's scope leaves it
     * unscreened (bind.ts `visibleDerived`), since what it finds never
     * reaches the answer. Read for anything else, it would show a reader
     * rows their scope hides. */
    gate?: boolean
  }
  | { t: 'from'; q: Query; as?: string }

export type Join = {
  how: 'join' | 'left' | 'cross'
  src: Source
  on?: Expr
}

/** A common table expression. `materialized` states the hint either way;
 * left out, the planner decides. A `shared` one reads nothing from the scope
 * it is written in, so it is the same relation wherever it stands: a
 * statement too long for its engine writes it once at its top rather than in
 * every scope holding it (./render.ts `LENGTH`). */
export type Cte = {
  name: string
  cols?: string[]
  q: Query
  recursive?: boolean
  materialized?: boolean
  shared?: boolean
}

/** What a write does on a constraint failure, spelled `insert or …`. */
export type Conflict = 'ignore' | 'replace' | 'abort' | 'fail' | 'rollback'

/** `on conflict (…) do …`: `set` is the update; left out, it does nothing. */
export type Upsert = {
  on?: Expr[]
  where?: Expr
  set?: Record<string, Expr>
  when?: Expr
}

export type Insert = {
  t: 'insert'
  with?: Cte[]
  or?: Conflict
  into: string
  cols?: string[]
  /** the rows, or the query the rows come from */
  rows?: Expr[][]
  q?: Query
  upsert?: Upsert[]
  returning?: Expr[]
}

export type Update = {
  t: 'update'
  with?: Cte[]
  or?: Conflict
  table: string
  as?: string
  set: Record<string, Expr>
  from?: Source | Source[]
  where?: Expr
  returning?: Expr[]
}

export type Delete = {
  t: 'delete'
  with?: Cte[]
  from: string
  as?: string
  where?: Expr
  returning?: Expr[]
}

/** A write: what a trigger's body holds. */
export type Write = Insert | Update | Delete | Select

/** A foreign key's target. */
export type Ref = {
  table: string
  cols?: string[]
  onDelete?: 'cascade' | 'set null' | 'restrict' | 'no action'
}

export type Column = {
  name: string
  type?: string
  pk?: boolean
  /** a rowid key that never hands out a number a deleted row held */
  autoincrement?: boolean
  notNull?: boolean
  unique?: boolean
  default?: Expr
  check?: Expr
  ref?: Ref
}

/** A table constraint. */
export type Key =
  | { pk: string[] }
  | { unique: string[] }
  | { check: Expr }
  | { fk: string[]; ref: Ref }

export type CreateTable = {
  t: 'create table'
  name: string
  /** This connection's alone, gone when it closes. */
  temp?: boolean
  ifNot?: boolean
  cols: Column[]
  keys?: Key[]
  /** Its rows kept in its primary key's order, with no rowid beside it. */
  withoutRowid?: boolean
}

export type CreateIndex = {
  t: 'create index'
  name: string
  on: string
  cols: Expr[]
  unique?: boolean
  ifNot?: boolean
  where?: Expr
}

export type CreateView = {
  t: 'create view'
  name: string
  /** Seen by this connection alone, ahead of a table of the same name. */
  temp?: boolean
  ifNot?: boolean
  cols?: string[]
  q: Query
}

/** A virtual table: its module, and the arguments it is declared with — a
 * column name, or a `key = value` option. */
export type CreateVirtual = {
  t: 'create virtual table'
  name: string
  ifNot?: boolean
  using: string
  args: (string | [string, string | number])[]
}

export type CreateTrigger = {
  t: 'create trigger'
  name: string
  ifNot?: boolean
  timing: 'before' | 'after'
  event: 'insert' | 'update' | 'delete'
  /** the columns an update trigger watches */
  of?: string[]
  on: string
  when?: Expr
  body: Write[]
}

/** `alter table`: add or drop a column, or rename a table or column. */
export type Alter =
  & { t: 'alter table'; table: string }
  & (
    | { add: Column }
    | { drop: string }
    | { rename: string | { column: string; to: string } }
  )

export type Drop = {
  t: 'drop'
  kind: 'table' | 'index' | 'view' | 'trigger'
  name: string
  ifExists?: boolean
}

/** `pragma name`, `pragma name = value` or `pragma name(arg)`. A string value
 * is a keyword (`wal`, `on`); a string arg is a name (`table_info("book")`),
 * a number a count (`incremental_vacuum(100)`). */
export type Pragma = {
  t: 'pragma'
  name: string
  schema?: string
  value?: string | number
  arg?: string | number
}

/** Rebuild the database, optionally into another file. */
export type Vacuum = { t: 'vacuum'; into?: string }

/** Collect planner statistics for the database or one named table. */
export type Analyze = { t: 'analyze'; table?: string }
/** A schema object's statement as `sqlite_schema` keeps it, run again to make
 * the same object in another file. It is the catalogue's text, never a caller's:
 * only a physical copy (@yaks/durable-object `copy`) has one to hand. */
export type Catalogued = { t: 'catalogued'; sql: string }

/** How SQLite would run a statement, one row per step of its plan. */
export type Explain = { t: 'explain query plan'; of: Stmt }

export type Tx =
  | { t: 'begin'; mode?: 'deferred' | 'immediate' | 'exclusive' }
  | { t: 'commit' }
  | { t: 'rollback'; to?: string; ifActive?: true }
  | { t: 'savepoint'; name: string }
  | { t: 'release'; name: string }

/** Any statement. */
export type Stmt =
  | Query
  | Insert
  | Update
  | Delete
  | CreateTable
  | CreateIndex
  | CreateView
  | CreateVirtual
  | CreateTrigger
  | Alter
  | Drop
  | Pragma
  | Vacuum
  | Analyze
  | Explain
  | Tx
  | Catalogued

// ---- expression builders ----

export let col = (name: string, of?: string): Expr => ({ t: 'col', name, of })

/** Columns of one table or alias: `let e = at('e')`, then `e('eid')`. */
export let at = (of: string) => (name: string): Expr => col(name, of)

export let val = (v: Param): Expr => ({ t: 'val', v })
export let lit = (v: string | number | boolean | null): Expr => ({
  t: 'lit',
  v,
})
export let fn = (name: string, ...args: Expr[]): Expr => ({
  t: 'fn',
  name,
  args,
})
export let star = (of?: string): Expr => ({ t: 'star', of })
/** `count(*)` */
export let count = (): Expr => fn('count', star())

export let op = (o: Op, ...parts: Expr[]): Expr => ({ t: 'op', op: o, parts })
export let eq = (a: Expr, b: Expr): Expr => op('=', a, b)
export let ne = (a: Expr, b: Expr): Expr => op('!=', a, b)
export let lt = (a: Expr, b: Expr): Expr => op('<', a, b)
export let le = (a: Expr, b: Expr): Expr => op('<=', a, b)
export let gt = (a: Expr, b: Expr): Expr => op('>', a, b)
export let ge = (a: Expr, b: Expr): Expr => op('>=', a, b)

/** The current instant, as SQLite formats it: the ISO form every `at`
 * property carries, so a time the engine writes reads like one a server
 * wrote. */
export let NOW: Expr = fn('strftime', lit('%Y-%m-%dT%H:%M:%fZ'), lit('now'))

export let TRUE: Expr = lit(true)
export let FALSE: Expr = lit(false)
/** A condition's constant value, or null for one a row decides. */
export let truth = (e: Expr): boolean | null => e.t == 'lit' ? !!e.v : null

/** AND, with its identity folded away: none is TRUE, one is itself, and a
 * FALSE among them is FALSE. */
export let and = (...parts: Expr[]): Expr => {
  if (parts.some((e) => truth(e) === false)) return FALSE
  let kept = parts.filter((e) => truth(e) !== true)
  return kept.length == 0 ? TRUE : kept.length == 1 ? kept[0] : op(
    'and',
    ...kept,
  )
}

/** OR, folded the same way: none is FALSE, and a TRUE among them is TRUE. */
export let or = (...parts: Expr[]): Expr => {
  if (parts.some((e) => truth(e) === true)) return TRUE
  let kept = parts.filter((e) => truth(e) !== false)
  return kept.length == 0 ? FALSE : kept.length == 1 ? kept[0] : op(
    'or',
    ...kept,
  )
}

export let not = (e: Expr): Expr => ({ t: 'not', e })
export let neg = (e: Expr): Expr => ({ t: 'neg', e })
export let isNull = (e: Expr): Expr => ({ t: 'null', e })
export let notNull = (e: Expr): Expr => ({ t: 'null', e, not: true })

/** `e in (…)`: a list of expressions, or a query. */
export let among = (e: Expr, set: Query | Expr[]): Expr => ({
  t: 'in',
  e,
  set,
})
export let exists = (q: Query): Expr => ({ t: 'exists', q })
export let sub = (q: Query): Expr => ({ t: 'sub', q })

/** `case when … then … else … end`; `of` makes it `case of when …`. */
export let when = (
  arms: [Expr, Expr][],
  otherwise?: Expr,
  of?: Expr,
): Expr => ({ t: 'case', of, arms, else: otherwise })

/** One condition, two outcomes. */
export let iff = (cond: Expr, then: Expr, otherwise: Expr): Expr =>
  when([[cond, then]], otherwise)

export let cast = (e: Expr, as: string): Expr => ({ t: 'cast', e, as })
export let as = (e: Expr, name: string): Expr => ({ t: 'as', e, name })
export let desc = (e: Expr): Expr => ({ t: 'desc', e })

/** A window function: `fn over (partition by … order by …)`. */
export let over = (
  f: Expr,
  partition?: Expr[],
  order?: Expr[],
): Expr => ({ t: 'over', fn: f, partition, order })

/** `n` of a unit of time: `interval(7, 'DAY')`. */
export let interval = (n: number, unit: Unit): Expr => ({
  t: 'interval',
  n,
  unit,
})

/** A trigger's refusal: `raise(abort, 'why')`. `ignore` carries no message. */
export let raise = (how: Refusal, msg?: string): Expr => ({
  t: 'raise',
  how,
  msg,
})

// ---- query builders ----

export let select = (s: Omit<Select, 't'>): Select => ({ t: 'select', ...s })
export let table = (
  name: string,
  as?: string,
  indexed?: string | false,
): Source => ({
  t: 'table',
  name,
  as,
  indexed,
})
/** A table-valued function as a source: `json_each(?)`. */
export let call = (name: string, args: Expr[], as?: string): Source => ({
  t: 'table',
  name,
  args,
  as,
})
export let from = (q: Query, as?: string): Source => ({ t: 'from', q, as })
/** A table read only to choose a plan (`gate` on a source). */
export let gate = (name: string, as?: string): Source => ({
  t: 'table',
  name,
  as,
  gate: true,
})

/** Rewrite the named relations inside an expression, including its nested
 * subqueries. Raw compiler fragments and table-valued functions stay intact.
 * `source` is also handed the node it replaces, which tells apart two
 * mentions of one table under one alias. */
export let sources = <T extends Expr | Query>(
  node: T,
  source: (name: string, as: string | undefined, node: Source) => Source,
): T => {
  let walk = (value: unknown, bound: ReadonlySet<string>): unknown => {
    if (Array.isArray(value)) return value.map((node) => walk(node, bound))
    if (!value || typeof value != 'object' || isRaw(value)) return value
    let obj = value as Record<string, unknown>
    if (
      obj.t == 'table' && !obj.args &&
      (obj.schema || obj.physical || !bound.has(obj.name as string))
    ) {
      return source(
        obj.name as string,
        obj.as as string | undefined,
        obj as Source,
      )
    }
    let names = obj.t == 'select' || obj.t == 'compound'
      ? obj.with as Cte[] | undefined
      : undefined
    let inside = names?.length
      ? new Set([...bound, ...names.map((cte) => cte.name)])
      : bound
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, walk(v, inside)]),
    )
  }
  return walk(node, new Set()) as T
}
export let join = (src: Source, on: Expr): Join => ({ how: 'join', src, on })
export let left = (src: Source, on: Expr): Join => ({ how: 'left', src, on })
export let cross = (src: Source): Join => ({ how: 'cross', src })
export let union = (...parts: Query[]): Compound => ({
  t: 'compound',
  op: 'union',
  parts,
})
export let unionAll = (...parts: Query[]): Compound => ({
  t: 'compound',
  op: 'union all',
  parts,
})

/** A collection as one JSON parameter, a query with one `value` column. Its
 * text is the same whatever its members, so a host keeps one prepared
 * statement for all of them, and it is cheap to prepare however many times a
 * statement names it. A Durable Object bills each member as a row read.
 *
 * ```ts
 * import { array, render } from '@yaks/sql'
 *
 * render(array([1, 2])).sql // 'select "value" from "json_each"(?)'
 * ```
 */
export let array = (list: readonly Param[]): Query =>
  select({
    cols: [col('value')],
    from: call('json_each', [val(JSON.stringify(list))]),
  })

// The most text one JSON array of rows holds: well inside the largest string
// a Durable Object binds (2 MB), however its characters encode.
let PART = 512 * 1024

/** Rows as JSON arrays of at most 512 Ki characters each, a row longer than
 * that alone in its own: one bound string per statement however many rows it
 * writes, read back through `json_each` and {@link cell}. Its text is the same
 * whatever the rows, so a host keeps one prepared statement for all of them,
 * and no host's ceiling on bound parameters is reached. A value must be one
 * JSON carries as a bind would ({@link jsonable}); a string that is not
 * well-formed UTF-16 goes in as a bind encodes it, each lone surrogate a U+FFFD.
 *
 * ```ts
 * import { call, cell, parts, render, select, val } from '@yaks/sql'
 *
 * parts([[1, 'a'], [2, 'b']]) // ['[[1,"a"],[2,"b"]]']
 * render(select({
 *   cols: [cell(0), cell(1)],
 *   from: call('json_each', [val(parts([[1, 'a']])[0])]),
 * })).sql
 * // `select json_extract("value", '$[0]'), json_extract("value", '$[1]') from "json_each"(?)`
 * ```
 */
export let parts = (rows: readonly (readonly Param[])[]): string[] => {
  let out: string[] = [], held: string[] = [], size = 0
  let close = () => {
    if (held.length) out.push(`[${held.splice(0).join(',')}]`)
    size = 0
  }
  for (let row of rows) {
    let text = JSON.stringify(row.map(formed))
    if (size + text.length > PART) close()
    held.push(text)
    size += text.length + 1
  }
  close()
  return out
}

// A value as a bind would hand it to SQLite: a lone surrogate, a high one
// with no low after it or a low one with no high before it, is U+FFFD.
let LONE =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g
let formed = (v: Param): Param =>
  typeof v == 'string' ? v.replace(LONE, '\ufffd') : v

/** The `i`th cell of a row {@link parts} wrote, read from `json_each`. */
export let cell = (i: number): Expr =>
  fn('json_extract', col('value'), lit(`$[${i}]`))

/** Whether JSON carries a value to SQLite as a bind would: a string, a finite
 * number, a boolean or null. A double makes the trip exactly; a blob, a
 * bigint and an infinity do not.
 *
 * ```ts
 * import { jsonable } from '@yaks/sql'
 *
 * jsonable(0.1) // true
 * jsonable(new Uint8Array(1)) // false
 * ```
 */
export let jsonable = (v: unknown): v is string | number | boolean | null =>
  v == null || typeof v == 'string' || typeof v == 'boolean' ||
  typeof v == 'number' && Number.isFinite(v)

/** A collection as a query with one `value` column, written the way its host
 * reads one cheapest. A bounded collection is literal VALUES, costing a
 * host that bills rows read (D1) no virtual rows, and any other is an
 * {@link array},
 * respecting a host's bound-parameter ceiling. A host that keeps prepared
 * statements by their text renders with `renderStable`, and every collection
 * is an array: written out, each different set of members is a statement to
 * prepare. SQLite copies literal VALUES into every reference
 * while it prepares, so a collection a statement names many times is an
 * {@link array} on any host.
 *
 * ```ts
 * import { each, render, renderStable } from '@yaks/sql'
 *
 * render(each(['a', 'b'])).sql
 * // `select "column1" as "value" from (values ('a'), ('b'))`
 * renderStable(each(['a', 'b'])).sql
 * // 'select "value" from "json_each"(?)'
 * ```
 */
export let each = (list: readonly Param[]): Each => ({ t: 'each', list })

let encoder = new TextEncoder()

/** Whether a finite collection fits in literal SQL without changing the
 * values JSON would supply. Larger collections and strings containing NUL
 * remain one JSON bind, respecting hosts' parameter ceilings. */
export let bounded = (
  list: readonly Param[],
): list is readonly (string | number | boolean | null)[] => {
  if (spelled(list)) return true
  if (!list.length || list.length > 64) return false
  let bytes = (list.length - 1) * 2
  for (let v of list) {
    if (typeof v == 'string') {
      if (v.length > 4096 || v.includes('\0')) return false
      bytes += encoder.encode(v).length + 4 +
        (v.match(/'/g)?.length ?? 0)
    } else if (
      v == null || typeof v == 'boolean' ||
      typeof v == 'number' && Number.isFinite(v)
    ) {
      bytes += (v == null ? 4 : typeof v == 'boolean' ? 1 : String(v).length) +
        2
    } else return false
  }
  return bytes <= 4096
}

/** Whether a list is written into the statement rather than bound as JSON:
 * integers, as few as keep the statement short. Written out as rows of a
 * `values` clause, its members cost no binds, and testing a row against them
 * reads none, where testing it against a JSON array reads every member first.
 * SQLite plans either as a list subquery.
 *
 * ```ts
 * import { spelled } from '@yaks/sql'
 *
 * spelled([3, 5]) // true
 * spelled(['a', 'b']) // false
 * spelled([]) // false
 * ```
 */
export let spelled = (list: readonly unknown[]): list is number[] =>
  list.length > 0 && list.length <= 512 &&
  list.every((v) => Number.isSafeInteger(v))

/** `e` is one of `list`: one value is an equality, and any other list is a
 * collection ({@link each}).
 *
 * ```ts
 * import { col, oneOf, render, select, table } from '@yaks/sql'
 *
 * let ids = (list: (string | number)[]) =>
 *   render(select({ cols: [col('eid')], from: table('entity'), where: oneOf(col('id'), list) })).sql
 * ids(['a']) // 'select "eid" from "entity" where "id" = ?'
 * ids([1, 2]) // 'select "eid" from "entity" where "id" in (values (1), (2))'
 * ids(['a', 'b']) // `select "eid" from "entity" where "id" in (values ('a'), ('b'))`
 * ```
 */
export let oneOf = (e: Expr, list: readonly Param[]): Expr =>
  list.length == 1 ? eq(e, val(list[0])) : among(e, each(list))

/** Rows written as objects, each value bound: the first row's keys are the
 * columns.
 *
 * ```ts
 * import { insert, render } from '@yaks/sql'
 *
 * render(insert('entity', { id: 1, eid: 'a' }, { id: 2, eid: 'b' })).sql
 * // 'insert into "entity" ("id", "eid") values (?, ?), (?, ?)'
 * ```
 */
export let insert = (
  into: string,
  ...rows: Record<string, Param>[]
): Insert => {
  let cols = Object.keys(rows[0] ?? {})
  return {
    t: 'insert',
    into,
    cols,
    rows: rows.map((r) => cols.map((c) => val(r[c] ?? null))),
  }
}

/** The rows whose columns hold these values, a null one null. */
export let by = (fields: Record<string, Param>): Expr =>
  and(
    ...Object.entries(fields).map(([k, v]) =>
      v === null ? isNull(col(k)) : eq(col(k), val(v))
    ),
  )
