// A property holding a JSON value — @yaks/vocab's `jsonb` scalar, declared
// `object`, `array` or a union of types — kept as SQLite's binary JSON. This
// file is the one place that says how such a value crosses the boundary, so
// every SQLite-shaped adapter (this package, @yaks/d1, a Durable Object's)
// writes and reads it the same way:
//
//   in    the value's JSON text, bound through `jsonb(?)`
//   out   `json(col)`, read as text and parsed here
//
// The `|| ''` on the way out is deliberate. `json()` marks its result with
// SQLite's JSON subtype, and a driver that honors the subtype (@db/sqlite)
// parses the value itself, so a JSON string would come back as the text it
// holds and be parsed a second time here. Concatenation drops the subtype, and
// every engine then returns the same text.
//
// `decoded` is also where a boolean comes back. SQLite has no boolean type, so
// a boolean property stores as the 0/1 of an integer column (./write.ts), and
// reads back as `false`/`true`, the type its vocabulary declares. `projected`
// reads a `.fields` projection in a query's raw rows the same way, so a value
// comes back as one type whichever door asked for it.

import type { And } from '@yaks/query'
import type { Hop, Vocab } from '@yaks/vocab'
import {
  type Expr,
  fn,
  lit,
  op,
  type Param,
  type Tag,
  unpacked,
} from '@yaks/sql/core'

/** Whether `comp.prop` holds a JSON value. */
export let isJsonb = (v: Vocab, comp: string, prop: string): boolean =>
  v.prop(comp, prop)?.scalar == 'jsonb'

/** A JSON value as the parameter `jsonb(?)` binds; null clears the column. */
export let jsonIn = (value: unknown): Param =>
  value == null ? null : JSON.stringify(value)

/** A stored JSON value read back as its JSON text. */
export let jsonOut = (e: Expr): Expr => op('||', fn('json', e), lit(''))

/** A JSON value's text as what a JSON column stores. */
export let jsonb = (e: Expr): Expr => fn('jsonb', e)

// One value as read: a JSON column's text parsed back into its value, a
// boolean's 0/1 as `false`/`true`, anything else as stored.
export let scalar = (tag: Tag | undefined, raw: unknown): unknown =>
  typeof raw == 'string' && tag == 'jsonb'
    ? JSON.parse(raw)
    : raw != null && tag == 'bool'
    ? !!Number(raw)
    : raw

let value = (v: Vocab, comp: string, prop: string, raw: unknown): unknown =>
  scalar(v.prop(comp, prop)?.scalar, raw)

/** A component row as read: absent SQL columns are omitted, each JSON column
 * is parsed back into its value, and booleans read as `true`/`false`. A null
 * patch clears a property; it is not a stored property value. */
export let decoded = <R extends Record<string, unknown>>(
  v: Vocab,
  comp: string,
  row: R,
): R => {
  for (let [k, raw] of Object.entries(row)) {
    if (raw == null) delete row[k]
    else (row as Record<string, unknown>)[k] = value(v, comp, k, raw)
  }
  return row
}

// The property a projected column's path ends on, kept per vocabulary: every
// row of an answer names the same few.
let leaves = new WeakMap<Vocab, Map<string, Hop | null>>()
let leafOf = (v: Vocab, path: string): Hop | null => {
  let known = leaves.get(v)
  if (!known) leaves.set(v, known = new Map())
  if (!known.has(path)) {
    let hops: Hop[] = []
    try {
      hops = v.aim(path)
    } catch { /* a column no path names is left as it came */ }
    known.set(path, hops.at(-1) ?? null)
  }
  return known.get(path)!
}

/** A row of a query's raw answer, each `.fields` projection read as
 * {@link decoded} reads it in a component, a wide one unpacked first
 * (@yaks/sql `unpacked`). A projected column is named by its
 * path (`comp.prop`, or one through references, `review.book.book.price`),
 * and read as the property it ends on. A `.distinct` or `.tally` row's `value`
 * is read as the property the query counts (`counted`, a boolean as
 * `true`/`false`); the rest of the row (`eid`, `n`) is left as the statement
 * returned it. */
export let projected = <R extends Record<string, unknown>>(
  v: Vocab,
  row: R,
  counted?: And,
): R => {
  row = unpacked(row) as R
  let agg = counted?.clauses.find((c) =>
    c.kind == 'distinct' || c.kind == 'tally'
  ) as { path: string[] } | undefined
  for (let [k, raw] of Object.entries(row)) {
    let leaf = k.includes('.')
      ? leafOf(v, k)
      : k == 'value' && agg
      ? leafOf(v, agg.path.join('.'))
      : null
    if (leaf) {
      ;(row as Record<string, unknown>)[k] = value(v, leaf.comp, leaf.prop, raw)
    }
  }
  return row
}
