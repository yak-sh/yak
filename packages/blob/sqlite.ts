// The byte store that lives in the database the rows already live in: one table
// of `(sha, value)` beside the component tables. It is the one to reach for
// first — the bytes land in the same transaction as the row that addresses
// them, so a committed document can never point at a value that was not
// written, and there is no second thing to back up.
//
// It also gives the read side something no other store can: the resolution is a
// SQL expression, so a query and a whole-entity read both get text without a
// second round trip. {@link blobRead} builds that expression as an @yaks/sql
// read override, one per content-addressed property, with its smaller half —
// an address resolved to its text — for the places that already hold an
// address, chiefly a full-text index's triggers and the view it reads back
// through.
//
// The table holds text, not bytes — which is what lets the read be an ordinary
// string expression — so this store is for prose. Binary content belongs in the
// file or object stores, whose bytes never have to be read by SQL.
//
// Every name in the layout is configurable because this table is often one an
// application already has: point {@link Layout} at it and the existing rows are
// readable as they stand.

import type { Vocab } from '@yaks/vocab'
import type { Statements } from '@yaks/sql'
import { after } from '@yaks/fp'
import {
  among,
  and,
  array,
  as,
  catalogue,
  col,
  type Derived,
  eq,
  type Expr,
  field,
  fn,
  not,
  type Row,
  select,
  type Stmt,
  sub,
  table,
  val,
} from '@yaks/sql/core'
import { PACKED, packedAmong, packing, unlist } from './packed.ts'
import { bodies, type Body } from './props.ts'
import { type Blobs, encode } from './store.ts'

/**
 * Where the blob table is and what its two columns are called. The defaults
 * describe the table {@link blobSchema} creates; an application pointing this
 * at a table it already has names that table's columns instead.
 */
export type Layout = {
  /** the table holding the objects (default `blob_text`) */
  table?: string
  /** the column holding an object's address (default `sha`) */
  key?: string
  /** the column holding its text (default `value`) */
  value?: string
}

type Named = Required<Layout>

let named = (l: Layout = {}): Named => ({
  table: l.table ?? 'blob_text',
  key: l.key ?? 'sha',
  value: l.value ?? 'value',
})

// This table's column is text, so bytes that are not valid UTF-8 have no
// representation in it. Refusing them here is the difference between a store
// that cannot hold an object and one that holds a mangled copy: the address
// would return bytes that do not hash to it, breaking the one thing content
// addressing promises.
let strict = new TextDecoder('utf-8', { fatal: true })
let asText = (bytes: Uint8Array): string => {
  try {
    return strict.decode(bytes)
  } catch {
    throw new Error(
      '@yaks/blob: this store holds text and these bytes are not UTF-8 — ' +
        'binary belongs in a directory or a bucket',
    )
  }
}

/**
 * The statement creating the blob table: an address, and the text stored under
 * it. Run it beside a storage adapter's own schema.
 */
export let blobSchema = (layout: Layout = {}): Stmt[] => {
  let l = named(layout)
  return [{
    t: 'create table',
    name: l.table,
    ifNot: true,
    cols: [
      { name: l.key, type: 'text', pk: true },
      { name: l.value, type: 'text', notNull: true },
    ],
  }]
}

/**
 * The statement letting go of the objects `shas` names, except each a column
 * of `held` still names: one scan of each holding table, whatever the count.
 */
export let dropSql = (
  shas: string[],
  held: Body[],
  layout: Layout = {},
): Stmt => {
  let l = named(layout)
  return {
    t: 'delete',
    from: l.table,
    where: unheld(col(l.key), shas, held),
  }
}

let unheld = (key: Expr, shas: string[], held: Body[]) => {
  let listed = array(shas)
  return and(
    among(key, listed),
    ...held.map(({ comp, prop }) =>
      not(among(
        key,
        select({
          cols: [col(field(prop))],
          from: table(comp),
          where: among(col(field(prop)), listed),
        }),
      ))
    ),
  )
}

/**
 * A {@link Blobs} over a SQLite table. Writes use the store's atomic boundary:
 * nested writes share the graph's transaction; independent writes await a
 * competing writer without holding their thread. Writing one address twice
 * keeps one copy of its bytes. An optional reader answers committed reads;
 * reads inside the owning transaction stay on its connection.
 */
export let sqliteBlobs = (
  db: Statements,
  layout: Layout = {},
  read?: { query: (statement: Stmt) => Row[] | Promise<Row[]> },
  packed: { read: boolean; write: boolean } = { read: false, write: false },
): Blobs => {
  let l = named(layout)
  let live = textExpr(l)
  let text = packed.read ? textExpr(l, true) : live
  let row = (sha: string, resolve: typeof live) =>
    after(
      (db.inside && !db.inside() && read ? read : db).query(select({
        cols: [as(resolve(val(sha)), l.value)],
      })),
      (rows) => rows[0]?.[l.value],
    )
  return {
    transactional: true,
    has: (sha) => after(row(sha, packed.write ? text : live), (v) => v != null),
    get: (sha) =>
      after(
        row(sha, text),
        (found) => found == null ? undefined : encode(String(found)),
      ),
    put: (sha, bytes) => {
      let text = asText(bytes)
      return db.atomic(() => {
        db.query({
          t: 'insert',
          or: 'ignore',
          into: l.table,
          cols: [l.key, l.value],
          rows: [[val(sha), val(text)]],
        })
      })
    },
    packed: (sha) => packedAmong(db, [sha]).size > 0,
    drop: (shas, held) => {
      if (!shas.length) return
      return db.atomic(() => {
        // Tables are raised by their first write, so an absent one holds no bytes.
        let tables = new Set(
          catalogue(db).filter((o) => o.type == 'table').map((o) => o.name),
        )
        let named = held.filter(({ comp }) => tables.has(comp))
        db.query(dropSql(shas, named, layout))
        if (packing(db)) {
          let gone = db.query(select({
            cols: [col('sha')],
            from: table(PACKED),
            where: unheld(col('sha'), shas, named),
          }))
          unlist(db, gone.map((r) => String(r.sha)))
        }
      })
    },
  }
}

// The text an address stands for: one row of the blob table, found by its key.
export let PACKED_TEXT = 'yaks_packed_text'

let textExpr = (l: Named, packed = false) => (address: Expr): Expr => {
  let live = sub(select({
    cols: [col(l.value, '__b')],
    from: table(l.table, '__b'),
    where: eq(col(l.key, '__b'), address),
  }))
  return packed ? fn('coalesce', live, fn(PACKED_TEXT, address)) : live
}

// The read expression for one property: the stored text, found by joining the
// address its column holds to the blob table. It is written self-contained — it
// names its own component table rather than assuming the query already joined
// one — so the same expression serves a filter predicate, a dereferenced path,
// and a whole-entity read.
let readExpr = (
  text: (address: Expr) => Expr,
  comp: string,
  prop: string,
  packed: boolean,
) =>
(owner: Expr): Expr => {
  let address = col(prop, '__c')
  let scan = (value: Expr) =>
    sub(select({
      cols: [value],
      from: table(comp, '__c'),
      where: eq(col('entity', '__c'), owner),
    }))
  return packed ? scan(text(address)) : text(scan(address))
}

/**
 * The read side, as @yaks/sql read overrides: one entry per content-addressed
 * property, each resolving the stored address to its text in the statement
 * itself (`expr`), and resolving an address already in hand (`text`: an FTS5
 * trigger's `new."body"`, a view column). Pass them to a compile (or to
 * `@yaks/sqlite`'s `storage()`, which passes them on to the query, the
 * whole-entity read and the `doc_value` view; and to @yaks/fts `schema()`, so
 * a search index holds words rather than addresses) and a body property reads
 * as text everywhere:
 *
 * ```ts
 * import { loadVocab } from '@yaks/vocab'
 * import { storage } from '@yaks/sqlite'
 * import { open } from '@yaks/sqlite/db'
 * import { blobKeywords, blobRead } from '@yaks/blob'
 *
 * let body = { type: 'string', store: 'blob' }
 * let post = { component: true, type: 'object', properties: { body } }
 * let vocab = loadVocab([{ $defs: { post } }], [blobKeywords])
 * let store = storage(open(':memory:'), vocab, { derived: blobRead(vocab) })
 * ```
 *
 * Merge them with any overrides of your own — the registry is a plain object
 * keyed `comp.prop`.
 */
export let blobRead = (
  vocab: Vocab,
  layout: Layout = {},
  packed = false,
): Derived => {
  let text = textExpr(named(layout), packed)
  return Object.fromEntries(
    bodies(vocab).map(({ comp, prop }) => [
      `${comp}.${prop}`,
      {
        tag: 'text' as const,
        stable: true,
        expr: readExpr(text, comp, prop, packed),
        text,
      },
    ]),
  )
}
