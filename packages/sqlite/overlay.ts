// The batch as a set of tables. A rule is a query, and a query reads tables —
// so for a rule to be evaluated against a batch that has not been written yet,
// the batch has to be a table. This file makes it one: a `with` prefix of common
// table expressions, one per component the batch moved, each selecting
//
//   the committed rows the batch did not touch    +    the batch's own rows
//
// and a rule's statement reads those names instead of the real ones. Nothing
// is created, nothing is dropped, and nothing outside the statement can see
// it: the overlay is part of the query, not a state the database is left in.
//
// This used to be temp tables shadowing the real ones, which was neater to read
// and wrong in the one place it had to work: a Durable Object's SQLite rejects
// a temp object outright (`not authorized: SQLITE_AUTH`), and a rule that only
// runs on a server is not the rule this graph wanted. A CTE runs everywhere
// SQL does, and it removed the shadowing hazard along with it — while a temp
// table stood, an unqualified INSERT would have landed in it.
//
// A patch is a PATCH, so a touched row is the committed row with the patch
// folded in — merged here, once, rather than by every rule. A `null` component
// drops it: the row is excluded from the committed arm and carries no row of
// its own. A deleted entity leaves the spine the same way, so every membership
// loses it.
//
// What the batch dropped is a second reading of the same batch, and it needs
// its own table: once a row is out of the overlay, "it is not there" and "the
// batch removed it" look identical, and `-comp` (@yaks/query) asks the second.
// So each dropped component gets a list of the entities it was removed from —
// the only question here a committed table can never answer, since the answer
// is exactly what is no longer in one. A tombstoned entity's own components are
// not enumerated: nothing matches a deleted entity anyway (every statement here
// is `live()`-guarded), and which components a bare tombstone carried is known
// to whoever read it before the batch, not to the batch.
//
// The SPINE is overlaid too, because a batch mints entities that have no
// integer id yet. They get a negative one here — the id space storage hands
// out is positive, so the two can never collide — and every reference to a
// fresh entity resolves to it, which is what lets a rule join across two
// entities the same batch created.
//
// Cost is a property of the batch, never of the database: the CTE names the
// committed table for everything it did not touch, so nothing is copied. Two
// statements and a handful of bound parameters, whatever is already in the
// file. See overlay_test.ts, which measures it.
//
// That holds only while SQLite reads the CTE in place, which takes two things.
// Each CTE is `not materialized`, or SQLite copies one a statement names twice
// whole. And each column of the batch's arm has its committed column's
// affinity (`typed`): SQLite flattens a `union all` into the statement that
// joins it only when its arms' columns agree in affinity, and a value read
// out of JSON has none. Flattened, a join on the owner is a primary-key lookup
// into the committed table; left whole, it is a scan of the committed table,
// on every write, whatever the batch.
//
// A possible client-side extension, unbuilt on purpose: this is all just a
// query, so a browser that keeps its cache as tables could run the same
// compiled rule against the same overlay. Nothing here assumes a server — but
// nothing here builds that either.

import { field } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import type { Bundle, Eid } from '@yaks/graph'
import { comps, dead } from '@yaks/graph/bundle'
import {
  and,
  as,
  call,
  cast,
  col,
  type Cte,
  type Driver,
  each,
  eq,
  type Expr,
  fn,
  from,
  isNull,
  lit,
  not,
  notNull,
  oneOf,
  op,
  type Param,
  type Query,
  select,
  sub,
  table,
  unionAll,
  val,
} from '@yaks/sql'
import { isJsonb, jsonIn, jsonOut } from './jsonb.ts'
import { spines } from './write.ts'
import { unraised } from './raise.ts'

/** What an overlaid component's CTE is called. */
export let OVER = '_over_'
/** What the list of entities a batch dropped a component from is called. */
export let GONE = '_gone_'

/**
 * A batch, made readable. `with` is the common table expressions a statement
 * carries, and `at` names the source each component reads from — the
 * overlay's where there is one, the committed table where the batch touched
 * nothing.
 */
export type Overlay = {
  /** the CTEs, ready to put on a select (none when the batch moved nothing
   * the caller asked about) */
  with: Cte[]
  /** the name of the source a component reads from */
  at: (comp: string) => string
  /** Read one overlay row by its owner without enumerating the batch. */
  owned: (comp: string, owner: Expr) => Query | undefined
  /** Read the owner ids matching an indexed reference. */
  referring: (comp: string, column: string, target: Expr) => Query | undefined
  /** the name of the list of entities this batch removed a component from —
   * `null` where the batch removed none */
  gone: (comp: string) => string | null
  /** the components this overlay covers */
  covers: string[]
  /** the integer id each eid reads as inside it */
  ids: Map<Eid, number>
}

// A list the batch supplies rides as one bound JSON array rather than a
// parameter per item (@yaks/sql `each`): a Durable Object binds at most 100 per
// statement, and a batch is as long as its writer made it. The batch's own
// rows ride the same way.

// A component's stored columns, in the order the table carries them.
let stored = (v: Vocab, comp: string): string[] =>
  v.props(comp).map((p) => v.prop(comp, p)!).filter((c) => !c.computed)
    .map((c) => c.prop)

// The spine's own columns. Fixed, because the identity table is fixed (ddl.ts
// SPINE); `archetype` rides with it where the vocabulary knows one.
let SPINE = ['id', 'eid', 'num', 'prefix', 'archetype']
// Their affinities, as ddl.ts declares them.
let SPINED: Record<string, Affinity> = {
  id: 'integer',
  eid: 'text',
  num: 'integer',
  prefix: 'text',
  archetype: 'integer',
}

type Affinity = 'text' | 'real' | 'integer' | 'blob'

// A batch value read out of its JSON row, with the affinity of the committed
// column it stands beside. Every value here was lowered for that column
// (`lower`), so the cast changes no value the column would have kept: a JSON
// value's text becomes the binary JSON the column holds, which `json()` reads
// the same. A binary property travels in the row as hex.
let typed = (e: Expr, affinity: Affinity, json: boolean): Expr =>
  cast(
    json ? fn('jsonb', e) : affinity == 'blob' ? fn('unhex', e) : e,
    affinity,
  )

let fromRow = (value: Expr) => from(select({ cols: [as(value, 'value')] }))
let idPath = (id: Expr) => op('||', lit('$."'), id, lit('"'))

// What a property stores, the way ./write.ts lowers it: a boolean is 0/1, a
// reference is its target's integer id, a JSON value is its JSON text (which
// `json()` reads the way it reads the stored binary form), everything else
// passes through.
let lower = (
  v: Vocab,
  comp: string,
  prop: string,
  value: unknown,
  ids: Map<Eid, number>,
): Param => {
  if (value == null) return null
  if (v.prop(comp, prop)?.category == 'ref') {
    return ids.get(String(value)) ?? null
  }
  if (isJsonb(v, comp, prop)) return jsonIn(value)
  return typeof value == 'boolean' ? Number(value) : value as Param
}

// Every eid a batch names: the entities it is about, and the entities its
// reference properties point at. Both need an id, because a rule reads them the
// same way.
let named = (v: Vocab, bundles: Bundle[]): Eid[] => {
  let out = new Set<Eid>()
  for (let b of bundles) {
    out.add(b.entity.eid)
    for (let [comp, patch] of comps(b)) {
      if (!patch) continue
      for (let [prop, value] of Object.entries(patch)) {
        if (
          v.prop(comp, prop)?.category == 'ref' && typeof value == 'string'
        ) {
          out.add(value)
        }
      }
    }
  }
  return [...out]
}

/**
 * Read a batch as tables.
 *
 * ```ts ignore
 * let over = overlay(driver, vocab, batch, ['product'])
 * driver.query({ ...statement, with: over.with })
 * ```
 */
export let overlay = (
  driver: Driver,
  vocab: Vocab,
  bundles: Bundle[],
  only?: readonly string[],
): Overlay => {
  let wanted = only && new Set(only)
  // Which components the batch moved. A component nobody touched needs no
  // overlay: the committed table is already the whole result.
  let touched = new Map<string, Map<Eid, Record<string, unknown> | null>>()
  let dropped = new Map<string, Set<Eid>>()
  let killed = new Set<Eid>()
  let about = new Set<Eid>()
  for (let b of bundles) {
    about.add(b.entity.eid)
    if (dead(b)) killed.add(b.entity.eid)
    for (let [comp, patch] of comps(b)) {
      if (!vocab.comp(comp) || (wanted && !wanted.has(comp))) continue
      let rows = touched.get(comp) ?? new Map()
      let held = rows.get(b.entity.eid)
      // Dropped, and dropped last: a batch that removes a component and then
      // writes it again has not removed it, so the second patch takes the
      // entity back off the list the same way it puts the row back.
      if (patch == null) {
        dropped.set(comp, (dropped.get(comp) ?? new Set()).add(b.entity.eid))
      } else dropped.get(comp)?.delete(b.entity.eid)
      // Two patches for one entity in one batch compose, latest property wins.
      rows.set(
        b.entity.eid,
        patch == null ? null : { ...(held ?? {}), ...patch },
      )
      touched.set(comp, rows)
    }
  }

  // Every id the overlay speaks in. A committed entity keeps the one storage
  // gave it, as the connection knows its spine; a fresh one is numbered
  // downward from zero, where nothing else ever is.
  let eids = named(vocab, bundles)
  let ids = new Map(
    [...spines(driver, eids)].map(([eid, spine]) => [eid, spine.id]),
  )
  let next = 0
  let fresh: Eid[] = []
  for (let eid of eids) {
    if (ids.has(eid)) continue
    ids.set(eid, --next)
    if (about.has(eid)) fresh.push(eid)
  }

  let parts: Cte[] = []
  let covers: string[] = []
  let owners = new Map<string, (id: Expr) => Query>()
  let references = new Map<
    string,
    (column: string, target: Expr) => Query | undefined
  >()
  let document = (name: string, value: unknown) => {
    parts.push({
      name,
      q: select({
        cols: [as(fn('jsonb', val(JSON.stringify(value))), 'rows')],
      }),
    })
    return sub(select({ cols: [col('rows')], from: table(name) }))
  }
  // A component nothing has written has no table yet (./raise.ts): nothing
  // of it is committed.
  let unwritten = new Set(unraised(driver, vocab))
  // One component's arm: the committed rows it did not touch, then its own.
  // `kinds` is each column's affinity, the key's first, and whether it holds
  // JSON.
  let arm = (
    comp: string,
    key: string,
    cols: string[],
    kinds: [Affinity, boolean][],
    from: string,
    out: number[],
    rows: Param[][],
  ) => {
    let names = [key, ...cols.map(field)]
    let columns = names.map((c, i) =>
      as(
        typed(fn('json_extract', col('value'), lit(`$[${i}]`)), ...kinds[i]),
        c,
      )
    )
    // A keyed value is a replacement row. A JSON null hides a removed row
    // and a missing key leaves the stored row visible.
    let pending = out.length || rows.length
      ? document(
        '_pending_' + comp,
        Object.fromEntries([
          ...out.map((id) => [id, null]),
          ...rows.map((row) => [row[0], row]),
        ]),
      )
      : undefined
    let mine = rows.length && pending
      ? select({
        cols: columns,
        from: call('json_each', [pending]),
        where: notNull(col('value')),
      })
      : undefined
    let committed = (where?: Expr): Query =>
      select({
        cols: names.map((c) => col(c)),
        from: table(from),
        where,
      })
    let excluded = out.length ? not(oneOf(col(key), out)) : undefined
    // A table nothing has raised holds no committed rows: the batch's are
    // the whole of it.
    let q: Query = unwritten.has(from)
      ? mine ??
        select({ cols: names.map((c) => as(lit(null), c)), where: lit(0) })
      : mine
      ? unionAll(committed(excluded), mine)
      : committed(excluded)
    parts.push({ name: OVER + comp, q, materialized: false })
    covers.push(comp)

    if (!pending) return
    let stored = !unwritten.has(from)
    let untouched = (id: Expr) => isNull(fn('json_type', pending, idPath(id)))
    owners.set(comp, (id) => {
      let replacement = select({
        cols: columns,
        from: fromRow(fn('jsonb_extract', pending, idPath(id))),
        where: notNull(col('value')),
      })
      return stored
        ? unionAll(
          replacement,
          committed(and(eq(col(key), id), untouched(id))),
        )
        : replacement
    })
    // A reference index returns only the owners that point at its target.
    // Give the pending rows the same access path, including newly minted
    // targets. Build buckets only for reference columns a match seeks.
    let indexed = new Map<string, Expr>()
    references.set(comp, (column, target) => {
      let i = names.indexOf(column)
      if (i < 1 || vocab.prop(comp, cols[i - 1])?.category != 'ref') return
      let buckets = indexed.get(column)
      if (!buckets) {
        let grouped = new Map<number, Param[]>()
        for (let row of rows) {
          let ref = row[i]
          if (typeof ref != 'number') continue
          let ids = grouped.get(ref)
          if (ids) ids.push(row[0])
          else grouped.set(ref, [row[0]])
        }
        buckets = document(
          '_pending_ref:' + comp + ':' + column,
          Object.fromEntries(grouped),
        )
        indexed.set(column, buckets)
      }
      let replacement = select({
        cols: [as(cast(col('value'), 'integer'), 'owner')],
        from: call('json_each', [fn('jsonb_extract', buckets, idPath(target))]),
      })
      return stored
        ? unionAll(
          select({
            cols: [as(col(key), 'owner')],
            from: table(from),
            where: and(eq(col(column), target), untouched(col(key))),
          }),
          replacement,
        )
        : replacement
    })
  }
  // What a component's columns store as, its owner first.
  let kinds = (comp: string, cols: string[]): [Affinity, boolean][] => [
    ['integer', false],
    ...cols.map((c): [Affinity, boolean] => [
      vocab.prop(comp, c)!.affinity,
      isJsonb(vocab, comp, c),
    ]),
  ]

  for (let [comp, rows] of touched) {
    let cols = stored(vocab, comp)
    let owners = [...rows.keys()].map((e) => ids.get(e)!).filter((id) => id > 0)
    // The committed row a patch folds into, read once per component.
    let held = new Map<number, Record<string, unknown>>()
    if (owners.length && !unwritten.has(comp)) {
      // A JSON value is read as its text, to ride in the rows' JSON array.
      let read = cols.map((c) =>
        isJsonb(vocab, comp, c)
          ? as(jsonOut(col(field(c))), c)
          : as(col(field(c)), c)
      )
      for (
        let row of driver.query(select({
          cols: [col('entity'), ...read],
          from: table(comp),
          where: oneOf(col('entity'), owners),
        }))
      ) held.set(Number(row.entity), row)
    }
    arm(
      comp,
      'entity',
      cols,
      kinds(comp, cols),
      comp,
      [...rows.keys()].map((e) => ids.get(e)!),
      [...rows].flatMap(([eid, patch]) => {
        if (!patch) return []
        let id = ids.get(eid)!
        let was = held.get(id) ?? {}
        return [[
          id,
          ...cols.map((c) => {
            let value = c in patch
              ? lower(vocab, comp, c, patch[c], ids)
              : (was[c] ?? null) as Param
            return value instanceof Uint8Array ? value.toHex() : value
          }),
        ]]
      }),
    )
  }

  // The spine, where the batch moved it: a batch that patches entities that
  // all exist already leaves the identity table alone.
  if (fresh.length || killed.size) {
    let cols = (vocab.comp('archetype') ? SPINE : SPINE.slice(0, 4)).slice(1)
    arm(
      'entity',
      'id',
      cols,
      ['id', ...cols].map((c): [Affinity, boolean] => [SPINED[c], false]),
      'entity',
      [...killed].map((e) => ids.get(e)!),
      fresh.map((
        eid,
      ) => [ids.get(eid)!, eid, null, ...cols.slice(2).map(() => null)]),
    )
  }

  // What the batch took, one list per component. A literal `values` list, not
  // a select: these rows are the batch's own, and there is nothing committed
  // left to read them from.
  let took = new Set<string>()
  for (let [comp, eids] of dropped) {
    let rows = [...eids].map((e) => ids.get(e)!).filter((id) => id != null)
    if (!rows.length) continue
    parts.push({ name: GONE + comp, cols: ['entity'], q: each(rows) })
    took.add(comp)
  }

  // A component the rules read that has no table, and the batch did not
  // touch, reads as one nobody wears.
  for (let comp of only ?? []) {
    if (unwritten.has(comp) && !touched.has(comp)) {
      let cols = stored(vocab, comp)
      arm(comp, 'entity', cols, kinds(comp, cols), comp, [], [])
    }
  }
  let over = new Set(covers)
  return {
    with: parts,
    at: (comp) => over.has(comp) ? OVER + comp : comp,
    owned: (comp, id) => owners.get(comp)?.(id),
    referring: (comp, column, target) => references.get(comp)?.(column, target),
    gone: (comp) => took.has(comp) ? GONE + comp : null,
    covers,
    ids,
  }
}
