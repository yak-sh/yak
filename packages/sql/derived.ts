// The derived-property hook. Some properties are declared in a vocabulary but
// never stored — a vocabulary marks them `computed: true` — because their value
// is computed from other rows by the application. @yaks/sql cannot know those
// formulas (they belong to the application, not to the schema), so the caller
// passes them in: a `Derived` map from `comp.prop` to the SQL expression that
// reads the value. This is what lets a computed property be filtered in SQL,
// through an index, instead of scanning every row in JavaScript.
//
// A `Derived` entry also works as a plain read override for a stored property
// that is read differently from how it is stored — for instance a property that
// falls back to another one when it was never written. The binder consults this
// map before the dialect's own lowering, so an override wins whether or not
// the property is `computed: true`.
//
// Example — a computed `order.total`, summed from the order's line items:
//
//   let total: DerivedProp = {
//     tag: 'number',
//     deps: [], // extra component tables the expression reads
//     expr: (owner) =>
//       sub(select({
//         cols: [fn('coalesce', fn('sum', col('amount', 'line')), lit(0))],
//         from: table('line'),
//         where: eq(col('order', 'line'), owner),
//       })),
//   }
//   compile(ast, vocab, { derived: { 'order.total': total } })

import type { Vocab } from '@yaks/vocab'
import {
  as,
  col,
  type Cte,
  eq,
  exists,
  type Expr,
  fn,
  lit,
  notNull,
  op,
  type Select,
  select,
  sub,
  table,
  val,
  when,
} from './ast.ts'
import { type Tag, tagOf } from './sqlite.ts'
import type { Stmt } from './ast.ts'
import type { Row } from './driver.ts'
import type { Versions } from './statements.ts'

// A stored archetype proves physical presence, not membership after a component
// mask. Expressions using that shortcut can select their ordinary table reads.
export type DerivedScope = { masked: string[] }

// One derived property. `expr(owner)` builds the read expression, given the
// expression naming this entity's integer id (the row being selected, or the
// integer id a path dereferenced to); `tag` is the type a value is coerced to
// before it is compared; `values` optionally lists the enum members; `deps`
// names extra component tables the expression reads, which the binder must
// therefore left join.
export type DerivedProp = {
  // This expression changes only when SQL state on its owning connection
  // changes. Admission may reuse it under that connection's DML/schema/
  // rollback/external-commit revision. Omitted means dynamic (clock, random,
  // outside state); no inferred stability from a property's vocabulary.
  stable?: boolean
  tag: Tag
  values?: string[]
  deps?: string[]
  expr: (owner: Expr, scope?: DerivedScope) => Expr
  // Exact integer owners whose value equals any supplied literal operand.
  // Operands have the same tag coercion as scalar equality; implementations may
  // decline unsupported operands.
  // Undefined declines this optimization; projection and other operators keep
  // using expr. The binder retains the owning-component presence guard.
  select?: (values: Expr[], scope?: DerivedScope) => Select | undefined
  // The values whose owners `select` finds are few, however large the store:
  // a query that requires one of them drives from that selection and tests
  // each of its other clauses on the owners it names.
  few?: string[]
  // Exact equality for one owner. Bounded and correlated reads use this
  // instead of a global selector; undefined falls back to expr.
  test?: (owner: Expr, values: Expr[], scope?: DerivedScope) => Expr | undefined
  // Reads a value that is being replaced, without looking up the owner row.
  // Full-text-search triggers have to read the old and new values, and by then
  // the owner row may already have changed or been deleted, so an expression
  // that starts from the owner cannot safely maintain their index.
  text?: (stored: Expr) => Expr
  // Whether the entity must have the component for this expression to return a
  // value. A qualified path names its component as much as its property, so by
  // default the binder reads this property as NULL for an entity without the
  // component — the same answer every stored property gives through its left
  // join. `false` means this expression returns a value for such an entity as
  // well: `updated.at` falling back to `created.at`, because being created is
  // the last time an untouched row changed. Defaults to true.
  worn?: boolean
  // Whether a whole-component gather includes this property. Expensive
  // aggregates can opt out; an explicit property query still reads them.
  whole?: boolean
  // An expression so long that compiling it costs more than running a
  // statement. A store reading whole entities gives its component a statement
  // of its own, compiled once, instead of copying it into the one statement
  // for each set of components an entity wears.
  apart?: boolean
}

// The registry a caller passes to `compile`, keyed by `comp.prop`. `compile`
// has no derived properties by default; an application with computed properties
// passes its own in.
export type Derived = Record<string, DerivedProp>

/** The physical sources of a structured expression. Opaque SQL declines the
 * dependency proof. Bound and literal values are data, not expression trees. */
export let tablesOf = (expr: Expr): string[] | undefined => {
  let tables = new Set<string>()
  let visit = (node: unknown): boolean => {
    if (!node || typeof node != 'object') return true
    if (Array.isArray(node)) return node.every(visit)
    let n = node as Record<string, unknown>
    if (n.t == 'val' || n.t == 'lit') return true
    if (n.t == 'raw') return false
    if (n.t == 'table' && !n.args) tables.add(String(n.name))
    return Object.values(n).every(visit)
  }
  return visit(expr) ? [...tables] : undefined
}
/** A stable read of its stored value through auxiliary tables only. The
 * owning component's visibility decides whether that value may be returned;
 * no other graph relation contributes to it. A read asks this of every
 * provider, and the answer is the prop's and the vocabulary's alone, so it is
 * worked out once for each pair. */
export let storedOnly = (prop: DerivedProp, vocab: Vocab): boolean => {
  let byVocab = stored.get(prop)
  if (!byVocab) stored.set(prop, byVocab = new WeakMap())
  let known = byVocab.get(vocab)
  if (known === undefined) {
    let sources = prop.stable && prop.text
      ? tablesOf(prop.text(col('__stored')))
      : undefined
    known = !!sources && sources.every((name) => !vocab.comp(name))
    byVocab.set(vocab, known)
  }
  return known
}
let stored = new WeakMap<DerivedProp, WeakMap<Vocab, boolean>>()

// ---- status ladders ----
//
// A component whose vocabulary declares a `status` ladder (@yaks/vocab
// ./status.ts) has a computed `status` no caller registers: it is read here,
// from the declaration, for every store. The value is a `case` over an
// `exists` per rung, in ladder order, falling through to the default; the
// binder's guard (./bind.ts `guarded`) makes it NULL for an entity without the
// component, as every read through a left join is.

// Does the entity `owner` names wear `comp`?
let wears = (comp: string, owner: Expr): Expr =>
  exists(select({
    cols: [lit(1)],
    from: table(comp, '__s'),
    where: eq(col('entity', '__s'), owner),
  }))

let laddered = new WeakMap<Vocab, Derived>()

/**
 * The status each ladder in this vocabulary gives, as SQL: one entry per
 * component declaring `status`, keyed `comp.status`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * import { col, render } from '@yaks/sql'
 *
 * let v = loadVocab({ $defs: {
 *   job: { component: true, type: 'object',
 *     status: { failed: 'failed', default: 'pending' } },
 *   failed: { component: true, type: 'object' },
 * } })
 * let read = ladders(v)['job.status']
 * assertEquals(read.values, ['failed', 'pending'])
 * assertEquals(
 *   render(read.expr(col('entity', 'job'))).sql,
 *   'case when exists (select 1 from "failed" as "__s" where ' +
 *     `"__s"."entity" = "job"."entity") then 'failed' else 'pending' end`,
 * )
 * ```
 */
export let ladders = (v: Vocab): Derived => {
  let got = laddered.get(v)
  if (got) return got
  got = {}
  for (let comp of v.all) {
    let l = v.comp(comp)?.ladder
    let p = v.prop(comp, 'status')
    if (!l || !p) continue
    got[`${comp}.status`] = {
      tag: tagOf(p),
      values: p.values?.map(String),
      expr: (owner) =>
        when(
          l.rungs.map((
            r,
          ): [Expr, Expr] => [wears(r.comp, owner), lit(r.status)]),
          lit(l.default),
        ),
    }
  }
  laddered.set(v, got)
  return got
}

let merged = new WeakMap<Vocab, WeakMap<Derived, Derived>>()
let made = new WeakSet<Derived>()
let empty: Derived = {}

/** `to`, a registry wherever `from` is one: what rewrites a store's registry
 * (./absent.ts) holds its ladders already, and is read through as it is. */
export let alike = (from: Derived, to: Derived): Derived => {
  if (made.has(from)) made.add(to)
  return to
}

/**
 * The registry a store reads through: every ladder the vocabulary declares
 * ({@link ladders}), then the caller's own expressions, which win where both
 * name a property. The same object for the same two, so a cache keyed on the
 * registry keeps hitting.
 */
export let derivedOf = (v: Vocab, derived: Derived = empty): Derived => {
  if (made.has(derived)) return derived
  let byVocab = merged.get(v)
  if (!byVocab) merged.set(v, byVocab = new WeakMap())
  let got = byVocab.get(derived)
  if (!got) {
    got = { ...ladders(v), ...derived }
    for (let [path, expr] of Object.entries(got)) {
      let [comp, prop] = path.split('.')
      let declared = v.def(comp)?.properties?.[prop]
      if (
        expr.whole == null && declared?.computed && declared.whole === false
      ) {
        got[path] = { ...expr, whole: false }
      }
    }
    byVocab.set(derived, got)
    made.add(got)
  }
  return got
}

/**
 * Whether a value a store reads for `comp.prop` means its entity wears `comp`:
 * a stored property's does, a derived one's does unless its expression answers
 * without the component (`worn: false`), and a computed property no
 * expression reads has no value to go by.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * import { lit } from '@yaks/sql'
 *
 * let vocab = loadVocab({ $defs: { page: { component: true, properties: {
 *   title: { type: 'string' },
 *   views: { type: 'number' },
 *   rank: { type: 'number', computed: true },
 *   seen: { type: 'number', computed: true },
 * } } } })
 * let wears = worn(vocab, {
 *   'page.rank': { tag: 'number', expr: () => lit(1) },
 *   'page.title': { tag: 'text', worn: false, expr: () => lit('') },
 * })
 * assertEquals(
 *   ['views', 'rank', 'title', 'seen'].map((p) => wears('page', p)),
 *   [true, true, false, false],
 * )
 * ```
 */
export let worn =
  (vocab: Vocab, derived: Derived = {}) =>
  (comp: string, prop: string): boolean => {
    let d = derivedOf(vocab, derived)[`${comp}.${prop}`]
    let p = vocab.prop(comp, prop)
    return d ? d.worn !== false : !!p && !p.computed
  }

// ---- whole components ----
//
// A component can be derived whole: a vocabulary marks it `computed: true`,
// and no table of its own holds it. Its rows are another package's (the
// journal's `_tx` and `_change` are its transactions and its changes), so that
// package supplies them as a `Backing`: one row per entity wearing the
// component, keyed by an integer `entity` column, a column per property —
// exactly the shape of a component table, so the binder and a gather read it
// the way they read a table.
//
// Its entities have no row in the entity table. A query that asks for the
// component therefore reads its rows as the spine instead (./spine.ts), and
// each entity's eid is its integer id written out ahead of the backing's
// `tag`: the eid is a function of the id, so nothing stores it and reading one
// back is arithmetic. The tag names the store and the component (@yaks/sqlite
// derives it from the store's epoch), so a record's eid names that record in
// that store and in no other.
//
//   id 42, tag 3f1c…(32 hex)   eid 0000002a3f1c…   40 hex characters
//
// The id leads, in at least eight hex digits, so the short handle a person
// reads (@yaks/id `short`, the first ten) tells two records apart, and the
// eid has the shape of a content address, which every door takes as an eid.

/** The rows a computed component is read from. The package that owns the
 * rows supplies them; the store that reads them supplies the tag its entities'
 * eids end with, apart from them ({@link Tags}), so one registry, and every
 * statement compiled through it, serves each store of a vocabulary. */
export type Backing = {
  /** one row per entity: its integer id as `entity`, a column per property */
  rows: Select
  /** The entities each row tells of, so that a scoped read sees only rows
   * about entities it may see: one row per pair, the backed row's id as
   * `entity`, an entity-table id as `about`, and as `component` the name of
   * the component whose values the row tells, or null. A scoped read sees a
   * row when its scope admits an entity the row tells of, under that
   * component's own scope where it has one. A backing without `about` has no
   * row any scoped read sees. */
  about?: Select
  /** Where the rows are a history: component `comp` as it last told each
   * entity held it, one row per entity whose last change to `comp` wrote it
   * rather than removed it, its integer id as `entity` and a column per
   * property of `props` as the component's own table keeps it, a reference
   * as the referent's integer id. A scoped read judges a deleted entity by
   * what it held last: it sees one its scope would have seen then
   * (./bind.ts `ghostly`). */
  held?: (comp: string, props: Held[]) => Select
  /** With `held`, more entities it speaks for than `about` names, as `about`
   * and `component` columns: a deleted entity neither names could have held
   * anything, and no scope sees it. */
  told?: Select
  /** By property, the rows whose value equals any of some literal values:
   * their ids as one column, exactly those rows. A column the backing reads
   * through an expression compares row by row, so a filter on it walks every
   * row; its selector finds them through an index instead, as
   * {@link DerivedProp.select} does for a derived property. */
  select?: Record<string, (values: Expr[]) => Select>
  /** What these rows hold that only the store's versions can say, by row id,
   * laid over each row as it is gathered. Asked of a store that keeps
   * versions; a filter or projection reads `rows` alone. */
  fill?: (
    ids: number[],
    query: (s: Stmt) => Row[],
    versions: Versions,
  ) => Map<number, Record<string, unknown>>
}

/** A property a history is asked to tell (`Backing.held`): its name, the
 * column it is read into, and whether it is a reference. */
export type Held = { name: string; as: string; ref: boolean }

/** Every computed component a store reads, keyed by component name. */
export type Backings = Record<string, Backing>

/** What each backed component's eids end with in one store ({@link eidOf}):
 * 32 hex characters, keyed by component name. */
export type Tags = Record<string, string>

/** The eid of the backed entity `id` names under `tag`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let tag = '3f1c9e0d7b5a4c2e8f6d1b3a5c7e9f0a'
 * assertEquals(eidOf(tag, 42), '0000002a3f1c9e0d7b5a4c2e8f6d1b3a5c7e9f0a')
 * assertEquals(idOf(tag, eidOf(tag, 42)), 42)
 * assertEquals(idOf(tag, eidOf(tag, 2 ** 40)), 2 ** 40)
 * assertEquals(idOf(tag, '4f0e2c1a-9b7d-4e3f-8a6b-5c4d3e2f1a0b'), null)
 * ```
 */
export let eidOf = (tag: string, id: number): string =>
  id.toString(16).padStart(8, '0') + tag

/** The integer id an eid names under `tag`, or null when it names none. Only
 * the one spelling {@link eidOf} writes is read, so an id has one eid. */
export let idOf = (tag: string, eid: string): number | null => {
  if (!eid.endsWith(tag)) return null
  let head = eid.slice(0, -tag.length)
  return /^[0-9a-f]{8,}$/.test(head) && (head.length == 8 || head[0] != '0')
    ? parseInt(head, 16)
    : null
}

/** {@link eidOf} in SQL, over the expression holding the id: null for a null
 * id, as a reference that names nothing reads. */
export let eidAt = (tag: Expr, id: Expr): Expr =>
  when([[notNull(id), op('||', fn('printf', lit('%08x'), id), tag)]])

// The relation a statement binds a component's tag in.
let tagTable = (comp: string) => `__tag_${comp}`

/** A backed component's tag as a statement reads it: from the relation
 * {@link tagged} binds it in, never written into the text, so the statement
 * is the same in every store, and is compiled and prepared once for all. */
export let tagIn = (comp: string): Expr =>
  sub(select({ cols: [col('tag')], from: table(tagTable(comp)) }))

/** The CTEs binding `comps`' tags, which {@link tagIn} reads: first in a
 * statement's `with`, so its other CTEs read them too. */
export let tagged = (tags: Tags, comps: Iterable<string>): Cte[] =>
  [...comps].map((comp) => ({
    name: tagTable(comp),
    q: select({ cols: [as(val(tags[comp]), 'tag')] }),
  }))
