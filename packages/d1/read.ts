// Reads: a query in, whole entities out. The compile half is the sibling
// packages' — @yaks/query parses the query text, @yaks/vocab describes the
// vocabulary, @yaks/sql compiles the two into a statement — and the per-
// component gather is @yaks/sqlite's `compSql`, so a property that the filter
// resolves one way cannot come back gathered another.
//
// What is this package's own is the number of round trips. @yaks/sqlite runs
// one statement at a time, because an embedded engine answers in microseconds;
// over D1 every statement is a network hop, so reading one component at a time
// would cost a hop per component per entity. Here the whole gather —
// every entity's spine, every entity's components — is built as one list of
// statements and sent as a single `batch()`. A read of any size takes two round
// trips: the compiled query, then the read of the components.
//
// Two, because the second list has to bind the eids the first one found. When
// those eids do not need binding — when the query that found them can simply be
// repeated as a subquery — the two collapse into one: `wholeSql` puts the
// query, the `entity` rows it matches and every component of them into a single
// batch, each statement ending `where o.eid in (<the query>)`. That is what
// @yaks/graph's `Tx.whole` asks for, and it is why an `about` read costs one
// trip rather than two. The cost is that the filter is evaluated once per
// component instead of once in total, which is why it is offered for a query
// naming a set and not for `read`, where a `.limit` re-evaluated per statement
// could break a tie differently each time.

import { type And, parse } from '@yaks/query'
import {
  among,
  and,
  as,
  type BindOpts,
  col,
  compile,
  eq,
  exists,
  from,
  lit,
  not,
  notNull,
  type Raw,
  type Select,
  select,
  sourceScreen,
  star,
  type Stmt,
  table,
  val,
  visibleDerived,
} from '@yaks/sql'
import { compSql, decoded, OWNER, setSql, spine } from '@yaks/sqlite'
import { admitted, ownerVisible, spineIdentity } from '@yaks/sqlite/deferred'
import type { Bundle, Comp, Entity } from '@yaks/graph'
import { tombstoned } from '@yaks/graph/bundle'
import type { Vocab } from '@yaks/vocab'
import type { Row } from './d1.ts'
import { only } from '@yaks/graph/read'

/** A query, as text or as an already-built AST. Text is parsed; an AST passes
 * through, so a caller may hand-build one with @yaks/query's builders. */
export type Query = string | And

export let ast = (q: Query): And => typeof q == 'string' ? parse(q) : q

/** The compiled statement for a query. */
export let sql = (v: Vocab, query: Query, opts: BindOpts = {}): Raw =>
  compile(ast(query), v, opts)

/** The identity of an eid, as stored: its `num`, and whether it is buried. One
 * statement, so a gather of many entities is one batch. */
export let spineSql = (v: Vocab, eid: string): Stmt =>
  spine(v, eq(col('eid', 'e'), val(eid)))

/** What a gather asks about one entity: its spine, then one read per component
 * the vocabulary declares, or per one of those `names` names. The order is
 * what {@link bundles} reads back. */
export let gatherSql = (
  v: Vocab,
  eid: string,
  opts: BindOpts = {},
  names?: string[],
  targets?: Raw | null,
): Stmt[] => [
  spineSql(v, eid),
  ...comps(v, names).map((comp) => {
    let query = compSql(v, comp, eid, opts.derived)
    return targets ? scopeRefs(v, comp, query, targets) : query
  }),
]

let HIDDEN = '@hidden:'

// Keep the original property until decoding so a missing value stays absent
// and a present reference to a hidden entity is returned as null. Both the
// value and its permission are read in the same database batch.
let scopeRefs = (
  v: Vocab,
  comp: string,
  query: Select,
  screen: Raw,
): Select => {
  let refs = v.props(comp).filter((prop) =>
    v.prop(comp, prop)?.category == 'ref' &&
    query.cols?.some((expr) => expr.t == 'as' && expr.name == prop)
  )
  if (!refs.length) return query
  let target = '__target'
  let row = '__component'
  return select({
    cols: [
      star(row),
      ...refs.map((prop) => {
        let value = col(prop, row)
        let admitted = exists(select({
          cols: [lit(1)],
          from: table('entity', target),
          where: and(
            eq(col('eid', target), value),
            ownerVisible(col('id', target), screen),
          ),
        }))
        return as(and(notNull(value), not(admitted)), HIDDEN + prop)
      }),
    ],
    from: from(query, row),
  })
}

/** The components a gather reads, in the vocabulary's order: every one, or
 * those `names` names — the spine is the identity, not a component of its
 * own. */
export let comps = (v: Vocab, names?: string[]): string[] =>
  v.all.filter((name) => name != 'entity' && (!names || names.includes(name)))

// One entity's answers, turned back into a bundle. The results arrive in the
// order `gatherSql` asked: the spine first, then a component per statement.
let bundleOf = (
  v: Vocab,
  identify: (row: Row) => Entity,
  answers: Row[][],
  names?: string[],
): Bundle | undefined => {
  let spine = answers[0][0]
  if (!spine) return undefined
  let entity = identify(spine)
  if (spine.dead != null) return tombstoned(entity)
  let out: Bundle = { entity }
  comps(v, names).forEach((comp, i) => {
    let row = answers[i + 1][0]
    if (!row) return
    delete row.present
    let hidden = Object.keys(row).filter((key) => key.startsWith(HIDDEN))
    let values = decoded(v, comp, row) as Comp
    for (let key of hidden) {
      if (values[key]) values[key.slice(HIDDEN.length)] = null
      delete values[key]
    }
    out[comp] = values
  })
  return out
}

/**
 * Turn the answers to a gather back into bundles, one per eid, in the order the
 * eids were asked about. An eid no entity has is simply absent; a tombstoned
 * one comes back carrying `tombstone` (it is still an identity, just a dead one).
 *
 * `answers` is the flat result list `batch()` returns for
 * `eids.flatMap((e) => gatherSql(v, e, opts, names))` — one entry per
 * statement, in order.
 */
export let bundles = (
  v: Vocab,
  eids: string[],
  answers: Row[][],
  names?: string[],
): Bundle[] => {
  let width = comps(v, names).length + 1
  let identify = spineIdentity(v)
  return eids.flatMap((_, i) => {
    let b = bundleOf(
      v,
      identify,
      answers.slice(i * width, (i + 1) * width),
      names,
    )
    return b ? [b] : []
  })
}

type Send = (stmts: readonly Stmt[]) => Promise<Row[][]>

/** Screen a committed gather with the same relations as a scoped query. */
export let visible = async (
  v: Vocab,
  eids: string[],
  names: string[] | undefined,
  opts: BindOpts & { visibility: NonNullable<BindOpts['visibility']> },
  send: Send,
): Promise<Bundle[]> => {
  if (!eids.length) return []
  let aspects = Object.keys(opts.visibility.components ?? {})
  let gathered = names && [...new Set([...names, ...aspects])]
  let options = { ...opts, graves: true }
  let root = sourceScreen(v, options)
  let screens = [
    ...(root ? [admitted(eids, root)] : []),
    ...aspects.map((name) => admitted(eids, sourceScreen(v, options, [name]))),
  ]
  let projected = { ...opts, derived: visibleDerived(v, opts) }
  let queries = eids.flatMap((eid) =>
    gatherSql(v, eid, projected, gathered, root)
  )
  let answers = await send([...queries, ...screens])
  let permissions = answers.slice(queries.length)
  let allowed = (rows: Row[]) => new Set(rows.map((row) => String(row.eid)))
  let owners = root ? allowed(permissions.shift()!) : null
  let byAspect = aspects.map((name, i) =>
    [name, allowed(permissions[i])] as const
  )
  let visible = bundles(v, eids, answers, gathered)
    .filter(({ entity }) => !owners || owners.has(entity.eid))
  for (let row of visible) {
    for (let [name, eids] of byAspect) {
      if (!row[name] || eids.has(row.entity.eid)) continue
      delete row[name]
      delete row.entity.archetype
    }
  }
  return names ? visible.map(only(new Set(names))) : visible
}

/**
 * What a whole read asks, as one batch: the compiled query first — it names the
 * hits and fixes their order — then the spine of everything it hits, then one
 * statement per component over that same set. Nothing binds an eid: each
 * statement repeats the query as a subquery, which is what lets the whole read
 * come back in a single round trip. {@link whole} reads it back.
 */
export let wholeSql = (v: Vocab, q: Raw, opts: BindOpts = {}): Stmt[] => {
  let hits = select({ cols: [col('eid')], from: from(q) })
  return [
    q,
    spine(v, among(col('eid', 'e'), hits)),
    ...comps(v).map((comp) => setSql(v, comp, hits, opts.derived)),
  ]
}

/**
 * Turn those answers back into bundles: the hits in the order the query named
 * them, each whole. Same shape as {@link bundles}, keyed by the owner column
 * each set-shaped statement carries rather than by position.
 */
export let whole = (v: Vocab, answers: Row[][]): Bundle[] => {
  let [hits, spines, ...parts] = answers
  let out = new Map<string, Bundle>()
  let identify = spineIdentity(v)
  for (let r of spines) {
    let entity = identify(r)
    out.set(entity.eid, r.dead == null ? { entity } : tombstoned(entity))
  }
  comps(v).forEach((comp, i) => {
    for (let row of parts[i] ?? []) {
      let b = out.get(String(row[OWNER]))
      delete row[OWNER]
      delete row.present
      if (b && b.tombstone == null) b[comp] = decoded(v, comp, row) as Comp
    }
  })
  return hits.flatMap((r) => {
    let b = r.eid == null ? undefined : out.get(String(r.eid))
    return b ? [b] : []
  })
}
