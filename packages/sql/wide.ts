import { as, type Expr, fn, lit, op } from './ast.ts'
import { cut } from './compound.ts'
import type { Tag } from './values.ts'

// How a projection wider than a row is read in one.
//
// Workerd — the runtime under a Durable Object and under D1 — returns at most
// {@link COLUMNS} columns a row and passes a function at most 127 arguments
// (its src/workerd/util/sqlite.c++); a wider statement fails with `too many
// columns in result set`. A `.fields` projection reads one column per
// property, and naming a component (`.fields=space`) names every property it
// has, so a projection that fit grows past the limit when its vocabulary does.
//
// So a projection wider than a row is packed: its values, {@link PACK} at a
// time, as JSON objects keyed by each column's name, in columns named `@0`,
// `@1`, …, and {@link unpacked} reads such a row back as the columns it
// packed. A JSON value keeps what a column returns: a number at full
// precision, a boolean's 0 or 1, a text, a null, and a JSON property's text
// (as `project` reads it). A projection that fits is not packed at all.
//
// Bytes have no JSON form, and each driver hands back its own kind of them, so
// a binary property keeps a column of its own.

/** How many columns a row returns at most, on workerd and so everywhere. */
export let COLUMNS = 100

// Properties to a pack: two arguments each, within workerd's 127.
let PACK = 60

// A pack's column, which no path can name.
let PACKED = /^@\d+$/

/** A projected column: its name, its value, and the type that value holds. */
export type Projected = { name: string; expr: Expr; tag: Tag }

/** The columns that read `cols` beside `fixed` columns of a row's own: each
 * as one column where all fit, packed where they do not.
 *
 * ```ts
 * import { col, packed, render, select } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 *
 * let cols = ['p', 'q'].map((p) => ({
 *   name: `n.${p}`,
 *   expr: col(p),
 *   tag: 'number' as const,
 * }))
 * let sql = (fixed: number) => render(select({ cols: packed(fixed, cols) })).sql
 * equal(sql(98), 'select "p" as "n.p", "q" as "n.q"')
 * equal(sql(99), `select json_object('n.p', "p", 'n.q', "q") || '' as "@0"`)
 * ```
 */
export let packed = (fixed: number, cols: Projected[]): Expr[] => {
  let own = (c: Projected) => as(c.expr, c.name)
  if (fixed + cols.length <= COLUMNS) return cols.map(own)
  let bytes = cols.filter((c) => c.tag == 'binary')
  let rest = cols.filter((c) => c.tag != 'binary')
  // Concatenation drops JSON's subtype, so every driver returns the text.
  let packs = rest.length
    ? cut(rest, PACK).map((group, i) =>
      as(
        op(
          '||',
          fn('json_object', ...group.flatMap((c) => [lit(c.name), c.expr])),
          lit(''),
        ),
        `@${i}`,
      )
    )
    : []
  return [...packs, ...bytes.map(own)]
}

/** A row as the statement {@link packed} would have returned unpacked: each
 * pack's columns in its place, in their order.
 *
 * ```ts
 * import { unpacked } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 *
 * equal(unpacked({ eid: 'a', '@0': '{"n.p":1,"n.q":null}' }), {
 *   eid: 'a',
 *   'n.p': 1,
 *   'n.q': null,
 * })
 * ```
 */
export let unpacked = (row: Row): Row => {
  if (!('@0' in row)) return row
  let out: Row = {}
  for (let [k, v] of Object.entries(row)) {
    if (PACKED.test(k)) Object.assign(out, JSON.parse(v as string))
    else out[k] = v
  }
  return out
}
type Row = Record<string, unknown>
