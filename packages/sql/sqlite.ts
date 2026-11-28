import { stored } from './layout.ts'
// The SQLite dialect: the one place that knows how the data is laid out in
// SQLite, and how a value lowers to a comparison there. Everything above it
// (the binder, the relational representation) works in terms of a component and
// a property plus a condition tree; this module turns those into the table
// names, join keys and column expressions the database actually has, and into
// the `cast`/`instr`/`between` comparisons whose semantics match the JavaScript
// matcher exactly.
//
// A second backend (D1 is byte for byte this one; a Postgres port would not be)
// is another object of this shape. The representation does not change — only
// these lowerings.
//
// The layout, in one paragraph: every component has a table named for it, keyed
// by an integer `entity` column pointing at `entity(id)`. A reference column
// stores the referent's integer id, so reading it back as an eid is a
// correlated lookup in the entity table, and comparing an eid to it is an
// integer comparison after one lookup of the operand. A deleted entity keeps
// its row in the entity table — its eid, number and integer id, which a write
// that brings it back keeps — and is listed in the `tombstone` table, so every
// query excludes it.

import { groupBy } from '@yaks/fp'
import type { Prop, Scalar, Vocab } from '@yaks/vocab'
import { binaryOperand, timeEdges, type Value } from '@yaks/query/core'
import { bounded, type Frag, spelled } from './ast.ts'
import { literal, nest, q, relationOf, tableOf } from './render.ts'
import { unicode } from './unicode.ts'

// The type a value is coerced to before comparison — the vocabulary's property
// category flattened to the one name the lowerings switch on.
export type Tag = Scalar | 'enum' | 'eid'
export let tagOf = (c: Prop): Tag =>
  c.category == 'ref' ? 'eid' : c.category == 'enum' ? 'enum' : c.scalar!

// What the binder asks a dialect for. Everything is a pure function of the
// schema; nothing here reads global state.
export type Dialect = {
  name: string
  // A query selects from the entity table and returns one `eid` column.
  spine: string
  membership: string
  // The condition excluding deleted entities, ANDed into every query.
  live: (owner?: string) => Frag
  /** `live` already leaves out the store's bookkeeping (./bind.ts
   * `BindOpts.bookkeeping`), which a dialect made from this one inherits. */
  discreet?: boolean
  // The join source for a component and the on key. `cols` names every
  // column a statement reads of it beside its owner, where its relation may
  // list only those.
  table: (comp: string, cols?: readonly string[]) => string
  // The bare table expression for a component, with no alias — what a
  // correlated subquery refers to. A dialect that reads a component from
  // somewhere else (the CTEs @yaks/sqlite overlays a pending transaction with)
  // declares that here, and every subquery in the binder follows it.
  source?: (comp: string) => string
  /** A scoped dialect's relation for a component before its scope narrows
   * it: the base dialect's `source`. */
  unscoped?: (comp: string) => string
  /** Scoped relations retain ordinary keyed component selection. */
  scoped?: boolean
  // A spine lookup for keys already selected by this dialect's scoped
  // relations. Omitted when the spine also transforms visible values.
  admitted?: string
  // Components joined to an owner the spine already admitted, as `table`.
  joined?: (comp: string, cols?: readonly string[]) => string
  // A declared ordinary index, used to drive a required scalar selection.
  indexed?: (comp: string, index: string) => string
  // A component keyed by its owner: disable secondary-index scans while
  // retaining SQLite's integer-primary-key lookup for a finite owner set.
  owned?: (comp: string) => string
  ownerKey: (base: string) => string
  joinOn: (comp: string, base: string) => string
  // A column read expression. A reference column is projected to an eid; `eid`
  // reads the owner column; a column of `entity` is read from the entity table
  // directly. `null` if the schema has no such property.
  col: (comp: string, prop: string, v: Vocab) => string | null
  // JSON crosses as text, without a subtype that could make the driver
  // decode it before the storage adapter.
  project: (expr: string, tag: Tag) => string
  // The stored reference column, before it is projected to an eid. An equality
  // test can look the operand up once and then compare this indexed integer
  // column.
  refCol?: (comp: string, prop: string) => string
  presence: (comp: string) => Frag
  // The owner's archetype column; omitted by layouts that have no archetypes.
  // Passing an owner explicitly means a correlated child or dereference target
  // rather than the row being selected.
  archetype?: (owner?: string) => string
  /** Physical owner selection by a held archetype set; `keyed` when the
   * owners are sought by their keys, so no archetype index is walked. */
  archetypeSource?: (v: Vocab, keyed?: boolean) => string
  /** The index {@link archetypeSource} walks when its owners are not keyed. */
  archetypeIndex?: (v: Vocab) => string
  // Value lowerings. Each returns a fragment, or null when it cannot be
  // expressed with exactly the semantics the JavaScript matcher has (the caller
  // then declines the whole compilation — exact or nothing).
  eq: (
    colExpr: string,
    value: Value,
    tag: Tag,
    textAffinity?: boolean,
  ) => Frag | null
  ne: (
    colExpr: string,
    value: Value,
    tag: Tag,
    textAffinity?: boolean,
  ) => Frag | null
  cmp: (
    colExpr: string,
    op: string,
    value: string,
    tag: Tag,
    textAffinity?: boolean,
  ) => Frag | null
  contains: (colExpr: string, value: string) => Frag | null
  time: (
    colExpr: string,
    op: string,
    value: Value,
    now: number,
    tag?: 'time' | 'number',
  ) => Frag | null
  refEq: (colExpr: string, eids: string[], negate: boolean) => Frag
  refPresent: (colExpr: string, negate: boolean) => Frag
  // Membership in a list of any length. A host caps the parameters one
  // statement binds (a Durable Object's SQLite takes 100), and a list of eids
  // is as long as its caller made it, so a list of more than one value binds
  // as one parameter, unless its integers are spelled out (`spelled`).
  among: (colExpr: string, vals: (string | number)[]) => Frag
}

// Component owners use `entity`; a property with that name keeps a distinct
// physical column. The wire and vocabulary always keep the person's name.
export let field = (prop: string): string => prop == 'entity' ? '$entity' : prop

// Every plain index name a vocabulary's indexes would take, counted.
let plains = new WeakMap<Vocab, Map<string, number>>()
let plained = (v: Vocab): Map<string, number> => {
  let held = plains.get(v)
  if (held) return held
  held = new Map()
  for (let comp of v.all) {
    for (let i of v.indexes(comp)) {
      let name = `${comp}_${i.props.join('_')}`
      held.set(name, (held.get(name) ?? 0) + 1)
    }
  }
  plains.set(v, held)
  return held
}

/**
 * The name of the index over `comp`'s `props`: `<comp>_<props>`, each by the
 * name it is stored under (`Vocab.stored`), so an index of identities is named
 * by them and a rename moves none. Underscores
 * cannot say where one name ends, and SQLite keeps tables and indexes in one
 * namespace, so where that name is also a component's table (`tower` +
 * `design` is `tower_design`) or another index's, it is `<comp>.<props>`,
 * which no vocabulary name can spell.
 *
 * ```ts
 * import { indexName } from '@yaks/sql/core'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let ref = { type: 'string', ref: 'entity', death: 'keep' }
 * let v = loadVocab({ $defs: {
 *   tower: { component: true, properties: { design: ref, run: ref } },
 *   tower_design: { component: true, properties: {} },
 * } })
 * equal(indexName(v, 'tower', ['run']), 'tower_run')
 * equal(indexName(v, 'tower', ['design']), 'tower.design')
 * ```
 */
export let indexName = (
  v: Vocab,
  comp: string,
  props: readonly string[],
): string => {
  let table = stored(v, comp)
  let cols = props.map((p) => v.stored(comp, p))
  if (table != comp || cols.some((k, i) => k != props[i])) {
    return `${table}_${cols.join('_')}`
  }
  let plain = `${comp}_${props.join('_')}`
  return v.comp(plain) || (plained(v).get(plain) ?? 0) > 1
    ? `${comp}.${props.join('.')}`
    : plain
}

let table = (comp: string): string => q(comp)

let ownerKey = (base: string): string =>
  base == 'entity' ? '"entity"."id"' : `${q(base)}."entity"`

// A column read, quoted. The `eid` of a component is its integer owner column;
// a reference column holds an integer id, projected to the referent's eid
// through a correlated lookup in the entity table, so that every predicate
// compares eids with eids.
let col = (comp: string, prop: string, v: Vocab): string | null => {
  if (comp == 'entity' && v.prop(comp, prop)?.category != 'ref') {
    return `"entity".${q(prop)}`
  }
  if (prop == 'eid') return `${q(comp)}."entity"`
  let c = v.prop(comp, prop)
  if (!c) return null
  return c.category == 'ref'
    ? `(select "__re"."eid" from "entity" as "__re" where "__re"."id" = ${
      q(comp)
    }.${q(field(prop))})`
    : `${q(comp)}.${q(field(prop))}`
}

// Keep generated SQL bounded. Large lists still take one bind, and NUL
// travels in that bind because a SQL string literal cannot carry it.
let referenceValues = (eids: string[]): string | undefined => {
  return bounded(eids)
    ? eids.map((eid) => `(${literal(eid)})`).join(', ')
    : undefined
}

/**
 * Reference equality, reading the entity table from `from`. A reference column
 * stores an integer id, so comparing it to an eid means looking that eid up —
 * and where the entity table is read from is the dialect's business, not this
 * lowering's: @yaks/sqlite's `prefixed` passes the CTE that overlays a pending
 * transaction, so the comparison also finds entities that transaction has not
 * committed yet.
 *
 * Small lists supply their eids as bounded literal values. Larger lists
 * still use one parameter: a delete can name every entity it deleted
 * (T-38059), while a host caps the values one statement binds.
 */
export let refEqAt = (
  from: string,
  stable = false,
): Dialect['refEq'] =>
(c, eids, negate) => {
  let values = eids.length == 1 || stable ? undefined : referenceValues(eids)
  let hit = eids.length == 1
    ? { sql: `${c} = (select "id" from ${from} where "eid" = ?)`, params: eids }
    : values
    ? {
      sql: `${c} in (select "__key"."id" from (values ${values}) as "__ids" ` +
        `cross join ${from} as "__key" where "__key"."eid" = "__ids"."column1")`,
      params: [],
    }
    : {
      // Resolve a finite eid set from its values, never from stale estimates
      // of the identity table (which can predate retained transcript growth).
      sql: `${c} in (select "__key"."id" from "json_each"(?) as "__ids" ` +
        `cross join ${from} as "__key" where "__key"."eid" = "__ids"."value")`,
      params: [JSON.stringify(eids)],
    }
  return negate
    ? { sql: `(${c} is null or not ${hit.sql})`, params: hit.params }
    : hit
}

let asText = (c: string) => `cast(${c} as text)`
// A stored TEXT column already compares as text. Casting it hides its index
// from SQLite; expressions without column affinity still need the cast.
let textOf = (c: string, textAffinity = false) => textAffinity ? c : asText(c)
let numeric = (s: string) => /^-?\d+(\.\d+)?$/.test(s)
let NUMERIC_TAGS: Tag[] = ['number', 'priority', 'bool']

/** An operand as a property of type `tag` holds it: a boolean is stored as 0
 * or 1, and `true` and `false` name those. Any other operand is as written. */
export let held = (value: string, tag: Tag): string =>
  tag != 'bool' ? value : value == 'true' ? '1' : value == 'false' ? '0' : value

// A time column holds one format (an ISO timestamp), for which lexical order is
// chronological. Restricting a comparison to the range a canonical timestamp
// falls in excludes stored values that are not timestamps, which the JavaScript
// matcher's Date.parse would drop as NaN. The unary `+` keeps that guard from
// the index: SQLite seeks by one bound on each side, and the guard's would
// displace the comparison's own, walking every stamp in the column.
let LO = '0000-01-01T00:00:00.000Z'
let HI = '9999-12-31T23:59:59.999Z'
let stampish = (c: string, s: Frag): Frag => ({
  sql: `(+${c} between ? and ? and ${s.sql})`,
  params: [LO, HI, ...s.params],
})

// A list as @yaks/sql's `oneOf` reads it, in the fewest rows: integers spelled
// out, any other list bound once as JSON (`listed`). Either is planned as a
// list subquery, one value or many.
let among = (c: string, vals: (string | number)[]): Frag =>
  spelled(vals)
    ? {
      sql: `${c} in (values ${vals.map((v) => `(${v})`).join(', ')})`,
      params: [],
    }
    : listed(c, vals)
// One value is an equality. SQLite cannot tell that a JSON array holds no
// null, so a membership whose null result differs from false (under `not` or
// `coalesce`) reads the list's first entry again for every row it tests.
let listed = (c: string, vals: (string | number)[]): Frag =>
  vals.length == 1 ? { sql: `${c} = ?`, params: vals } : {
    sql: `${c} in (select "value" from "json_each"(?))`,
    params: [JSON.stringify(vals)],
  }

// The expression an equality tests and the one scalar it binds, or null for
// any other predicate.
let equality = (p: Frag): { c: string; v: string | number } | null => {
  let c = p.sql.match(/^(.*) = \?$/s)?.[1]
  let [v] = p.params
  return c && p.params.length == 1 &&
      (typeof v == 'string' || typeof v == 'number')
    ? { c, v }
    : null
}

// Any of several predicates. Equalities of one expression are one set lookup,
// which reads the expression once where `or` reads it once per value. The set
// rides as one bind however many values the caller named, beside whatever else
// the list holds (a value the column cannot hold is a constant false): a host
// caps the binds one statement takes, and a list is as long as its caller
// made it.
let anyOf = (parts: Frag[]): Frag => {
  let hits = parts.map(equality)
  let sets = groupBy(hits.filter((h) => h != null), (h) => h.c)
  let arms = [
    ...[...sets].map(([c, hs]) => among(c, hs.map((h) => h.v))),
    ...parts.filter((_, i) => !hits[i]),
  ]
  return parts.length == 1 ? parts[0] : arms.length == 1 ? arms[0] : {
    sql: nest(arms.map((a) => a.sql), ' or '),
    params: arms.flatMap((a) => a.params),
  }
}

// A numeric comparison only where both sides are numeric: a numeric column
// against a numeric operand. Anything else is refused rather than guessed at.
let cmp = (
  c: string,
  op: string,
  value: string,
  tag: Tag,
  textAffinity = false,
): Frag | null => {
  if (tag == 'binary') return null
  if (NUMERIC_TAGS.includes(tag)) {
    let n = held(value, tag)
    return numeric(n) ? { sql: `${c} ${op} ?`, params: [Number(n)] } : null
  }
  if (tag == 'time') {
    return stampish(c, { sql: `${c} ${op} ?`, params: [value] })
  }
  return numeric(value)
    ? null
    : { sql: `${textOf(c, textAffinity)} ${op} ?`, params: [value] }
}

// Equality follows the operand's AST: a list is any-of, a range compares its
// bounds, and a scalar is literal. On a numeric column the operand must
// survive a round trip through JavaScript number formatting, or the only
// correct compilation is a constant false.
let eq = (
  c: string,
  value: Value,
  tag: Tag,
  textAffinity = false,
): Frag | null => {
  if (tag == 'binary') {
    if (value.kind == 'list') {
      if (!value.items.length) return { sql: '0', params: [] }
      let parts = value.items.map((item) => eq(c, item, tag))
      return parts.some((p) => p == null) ? null : anyOf(parts as Frag[])
    }
    if (value.kind != 'scalar') return null
    return value.raw == ''
      ? { sql: `(${c} is null or ${c} = ?)`, params: [new Uint8Array()] }
      : { sql: `${c} = ?`, params: [binaryOperand(value.raw)] }
  }
  if ((value.kind == 'scalar' || value.kind == 'time') && value.raw == '') {
    return {
      sql: `(${c} is null or ${textOf(c, textAffinity)} = '')`,
      params: [],
    }
  }
  if (value.kind == 'range') {
    if (!('raw' in value.lo) || !('raw' in value.hi)) return null
    let bound = cmp(c, '>=', value.lo.raw, tag, textAffinity)
    let upper = cmp(
      c,
      value.exclusiveEnd ? '<' : '<=',
      value.hi.raw,
      tag,
      textAffinity,
    )
    if (!bound || !upper) return null
    return {
      sql: `(${c} is not null and ${bound.sql} and ${upper.sql})`,
      params: [...bound.params, ...upper.params],
    }
  }
  if (value.kind == 'list') {
    let parts = value.items.map((p) => eq(c, p, tag, textAffinity))
    let frags = parts.filter((p) => p != null)
    if (!parts.length) return { sql: '0', params: [] }
    if (frags.length != parts.length) return null
    let inner = anyOf(frags)
    return {
      sql: `(${c} is not null and ${inner.sql})`,
      params: inner.params,
    }
  }
  if (NUMERIC_TAGS.includes(tag)) {
    let n = held(value.raw, tag)
    return numeric(n) && String(Number(n)) === n
      ? { sql: `${c} = ?`, params: [Number(n)] }
      : { sql: '0', params: [] }
  }
  return { sql: `${textOf(c, textAffinity)} = ?`, params: [value.raw] }
}

// != is `not eq`, and eq(null, …) is false — but SQL's `not (null = ?)` is
// NULL, which drops the rows whose component is absent. coalesce brings them
// back.
let ne = (
  c: string,
  value: Value,
  tag: Tag,
  textAffinity = false,
): Frag | null => {
  let inner = eq(c, value, tag, textAffinity)
  return inner &&
    { sql: `(coalesce(${inner.sql}, 0) = 0)`, params: inner.params }
}

// ~= is a literal substring test. Use Unicode lowering for a non-ASCII
// needle because SQLite's built-in case conversions cover ASCII. LIKE folds
// ASCII case as it reads the text in place: lower() copied every text first, 7.8 s over
// the box's 2.2 GB of contents where LIKE takes 2.8. Its wildcards in the
// needle are escaped, and a needle past LIKE's longest pattern (50,000 bytes)
// is found with instr() over the lowered text.
let LIKE_MAX = 50_000
let contains = (c: string, value: string): Frag | null => {
  if (value == '') return { sql: `${c} is not null`, params: [] }
  let text = `coalesce(${asText(c)}, '')`
  let needle = value
  let folded: Frag = { sql: text, params: [] }
  if (/\P{ASCII}/u.test(value)) {
    needle = value.toLowerCase()
    folded = unicode(text, needle)
  }
  let { sql, params } = folded
  let pattern = `%${needle.replace(/[\\%_]/g, '\\$&')}%`
  return pattern.length < LIKE_MAX / 4 ||
      pattern.length < LIKE_MAX &&
        new TextEncoder().encode(pattern).length < LIKE_MAX
    ? { sql: `${sql} like ? escape '\\'`, params: [...params, pattern] }
    : { sql: `instr(lower(${sql}), lower(?)) > 0`, params: [...params, needle] }
}

// ---- time phrases (@yaks/query resolves the edges; this lowers them) ----
let iso = (ms: number) => new Date(ms).toISOString()
let all = (parts: Frag[]): Frag =>
  parts.length == 1 ? parts[0] : {
    sql: nest(parts.map((p) => p.sql), ' and '),
    params: parts.flatMap((p) => p.params),
  }

// The spine's index of archetypes, in number order where entities keep one.
let archetypeIndex = (v: Vocab): string =>
  indexName(
    v,
    'entity',
    v.prop('entity', 'num') ? ['archetype', 'num'] : ['archetype'],
  )

export let sqlite: Dialect = {
  project: (expr, tag) => tag == 'jsonb' ? `(json(${expr}) || '')` : expr,
  owned: (comp) => `${q(comp)} not indexed`,
  indexed: (comp, index) => `${q(comp)} indexed by ${q(index)}`,
  refCol: (comp, prop) => `${q(comp)}.${q(field(prop))}`,
  among,
  name: 'sqlite',
  spine: '"entity"',
  membership: '"entity"."eid" as "eid"',
  live: (owner = '"entity"."id"') => {
    let alias = 't'
    // The owner may come from a component named like our local alias.
    while (new RegExp(`\\b${alias}\\b`, 'i').test(owner)) alias = `_${alias}`
    let tomb = q(alias)
    return {
      sql:
        `not exists (select 1 from "tombstone" as ${tomb} where ${tomb}."entity" = ${owner})`,
      params: [],
    }
  },
  table,
  ownerKey,
  joinOn: (comp, base) => `${q(comp)}."entity" = ${ownerKey(base)}`,
  col,
  presence: (comp) => ({ sql: `${q(comp)}."entity" is not null`, params: [] }),
  archetypeSource: (v, keyed) =>
    keyed ? '"entity"' : `"entity" indexed by ${q(archetypeIndex(v))}`,
  archetypeIndex,
  archetype: (owner) =>
    owner == null
      ? '"entity"."archetype"'
      : `(select "__a"."archetype" from "entity" as "__a" where "__a"."id" = ${owner})`,
  eq,
  ne,
  cmp,
  contains,
  time: (c, op, value, now, tag = 'time') => {
    // `op` is '' for equals, '!' for not-equals (none of what equals selects),
    // otherwise a comparison. What each asks of a stamp is @yaks/query's
    // `timeEdges`, resolved against `now`; an operand that is not made of
    // phrases declines, and the ordinary scalar path handles it.
    let arms = timeEdges(op == '' || op == '!' ? '=' : op, value, now)
    if (!arms) return null
    let inner = anyOf(
      arms.map((a) =>
        all(a.map(([o, ms]) => ({
          sql: `${c} ${o} ?`,
          params: [tag == 'number' ? ms : iso(ms)],
        })))
      ),
    )
    let hit = tag == 'number'
      ? { sql: `(${c} is not null and ${inner.sql})`, params: inner.params }
      : stampish(c, inner)
    return op == '!'
      ? { sql: `(coalesce(${hit.sql}, 0) = 0)`, params: hit.params }
      : hit
  },
  refEq: refEqAt('"entity"'),
  refPresent: (c, negate) => ({
    sql: `${c} is ${negate ? '' : 'not '}null`,
    params: [],
  }),
}

/**
 * A dialect as it reads one vocabulary's tables: each component's from where
 * it is stored (./render.ts `relationOf`), under its label, wherever `d`
 * reads it from the plain table. A relation `d` reads from somewhere else (a
 * pending transaction's overlay, a scope) is its own. Asked again of the same
 * dialect and vocabulary, the same one.
 */
export let storedIn = (d: Dialect, v: Vocab): Dialect => {
  if (stores.has(d)) return d
  let held = storedDialects.get(d)?.get(v)
  if (held) return held
  let plain = (
    comp: string,
    text: string,
    suffix = '',
    cols?: readonly string[],
  ) =>
    text == `${q(comp)}${suffix}`
      ? tableOf(v, comp, suffix, cols && ((k) => cols.includes(k)))
      : text
  let made: Dialect = {
    ...d,
    table: (comp, cols) => plain(comp, d.table(comp, cols), '', cols),
    source: (comp) => {
      let from = d.source?.(comp)
      return from == null || from == q(comp) ? relationOf(v, comp) : from
    },
    ...d.joined && {
      joined: (comp, cols) => plain(comp, d.joined!(comp, cols), '', cols),
    },
    ...d.owned && {
      owned: (comp) => plain(comp, d.owned!(comp), ' not indexed'),
    },
    ...d.indexed && {
      indexed: (comp, index) =>
        plain(comp, d.indexed!(comp, index), ` indexed by ${q(index)}`),
    },
  }
  stores.add(made)
  let all = storedDialects.get(d)
  if (!all) storedDialects.set(d, all = new WeakMap())
  all.set(v, made)
  return made
}
let stores = new WeakSet<Dialect>()
let storedDialects = new WeakMap<Dialect, WeakMap<Vocab, Dialect>>()

/** Whether `d` reads a component from the table it is stored in, as
 * {@link storedIn} writes it, rather than from a relation of its own. */
export let readsStored = (d: Dialect, v: Vocab, comp: string): boolean =>
  (d.source?.(comp) ?? q(comp)) == relationOf(v, comp) &&
  d.table(comp) == tableOf(v, comp)

/** The dialect for a host that keeps statements by their text (`stable`):
 * the lists a read's operands and the catalog's answers make bind as one JSON
 * array, never written into the text. */
export let stableSqlite: Dialect = {
  ...sqlite,
  among: listed,
  refEq: refEqAt('"entity"', true),
}

/**
 * How `.distinct` and `.tally` count a property of type `tag`, alike here and
 * in @yaks/match: a number as the number it is, a boolean as the 0 or 1 it is
 * stored as (read back as `false` or `true`), a text, a time (its stored ISO
 * text), an enum member or an eid as its text, anything else not at all (null). A number cast to text would
 * not read as JavaScript writes it (a real 2 is `2.0`).
 */
export let tallied = (tag: Tag): 'number' | 'text' | 'binary' | null =>
  tag == 'binary'
    ? 'binary'
    : tag == 'number' || tag == 'priority' || tag == 'bool'
    ? 'number'
    : tag == 'text' || tag == 'time' || tag == 'enum' || tag == 'eid'
    ? 'text'
    : null
