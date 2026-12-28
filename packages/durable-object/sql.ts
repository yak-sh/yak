// The Durable Object's SQLite, reduced to the two things a store needs from a
// connection — a parameterized statement, and a transaction — and shaped as
// @yaks/sql's `Driver`. That is the whole trick of this package: the schema,
// the compiled reads, the patches and the death cascade are @yaks/sqlite's
// already, and a Durable Object is one more place to run them.
//
// Two things about the runtime shape the code here, both checked against
// workerd rather than the docs alone:
//
//   Values are narrow. A binding must be an ArrayBuffer, a string, a number or
//   null. A boolean would bind as the text 'true' and a bigint throws, so both
//   are converted before they reach the engine, and a blob comes back as an
//   ArrayBuffer where every other adapter hands back bytes.
//
//   Transactions are not SQL. `begin`, `savepoint` and their friends are
//   refused as statements; `transactionSync` is the transaction, and it nests.
//   That is what `Driver.tx` exists for.

import {
  as,
  asWritten,
  cardinality,
  DEPTH,
  type Driver,
  fn,
  labeled,
  type Param,
  type Raw,
  renderStable,
  type Row,
  select,
  shape,
  statement,
  type Stmt,
  tracked,
  VARIABLES,
  writing,
} from '@yaks/sql'
import { leaf, peek } from '@yaks/trace'
import { bounded } from './ceiling.ts'
import { QueryPage, queryRows, weigh } from './query-memory.ts'
import type { Vocab } from '@yaks/vocab'

/** A value the engine will bind: everything else is converted first. */
export type SqlValue = ArrayBuffer | string | number | null

/**
 * A table Cloudflare owns inside the object's SQLite. `_cf_KV` is the one
 * behind `ctx.storage.kv` — the docs spell it `__cf_kv` and the engine reports
 * it as `_cf_KV`, so neither the case nor the number of underscores is worth
 * trusting — and `_cf_METADATA` is its neighbour.
 *
 * These are not merely uninteresting: workerd's SQL authorizer refuses them to
 * the object's own statements — `access to _cf_KV.key is prohibited:
 * SQLITE_AUTH` — while still listing them in `sqlite_master`. So anything that
 * enumerates tables and then reads them must skip these or throw (T-34019).
 */
export let prohibited = (name: string): boolean => /^_+cf_/i.test(name)

/**
 * Every table the object does not own: {@link prohibited} plus SQLite's own
 * catalogue, which is readable but is nobody's data.
 */
export let reserved = (name: string): boolean =>
  prohibited(name) || /^sqlite_/i.test(name)

/** What `exec` hands back — the rows, drained with `toArray()`. */
export type SqlCursor<T> = Iterable<T> & {
  /** every remaining row, read at once */
  toArray(): T[]
  /** The runtime's metered rows, available after the cursor is drained. */
  rowsRead?: number
  rowsWritten?: number
}

export type Sample = {
  shape: string
  rowsRead: number
  rowsWritten: number
}

export type Observe = (sample: Sample) => void
export type Measure = (
  rowsRead?: number,
  rowsWritten?: number,
  shape?: () => string,
) => void

/**
 * The synchronous SQLite handle of a Durable Object — the shape of
 * `ctx.storage.sql`, reduced to the one method this package calls. Naming just
 * this keeps the adapter free of any Cloudflare dependency; a `SqlStorage`
 * satisfies it.
 */
export type DurableSql = {
  /** The runtime's stored-byte count, without a SQL statement. */
  readonly databaseSize?: number
  /** run a statement with its bindings and hand back the rows */
  exec(query: string, ...bindings: SqlValue[]): SqlCursor<Row>
}

/**
 * The object's storage — the shape of `ctx.storage`: its SQLite handle, and
 * the transaction the runtime insists on. `transactionSync` nests, commits
 * when the body returns, and rolls back when it throws.
 */
export type DurableStorage = {
  /** the embedded SQLite engine */
  sql: DurableSql
  /** run a body as one all-or-nothing unit of work */
  transactionSync<T>(body: () => T): T
}

// A value as the engine takes it. `undefined` and `null` are the same absence;
// a boolean is the 0/1 an integer column holds; a bigint is a number (workerd
// refuses one outright); a byte array is the ArrayBuffer it is a window onto.
let bind = (value: Param): SqlValue =>
  value == null
    ? null
    : typeof value == 'boolean'
    ? Number(value)
    : typeof value == 'bigint'
    ? Number(value)
    : value instanceof Uint8Array
    ? value.buffer.slice(
      value.byteOffset,
      value.byteOffset + value.byteLength,
    ) as ArrayBuffer
    : value

// A row as the rest of the stack expects it: a blob is bytes, the way every
// other driver hands one back.
let unbind = (row: Row): Row => {
  for (let key in row) {
    let value = row[key]
    if (value instanceof ArrayBuffer) row[key] = new Uint8Array(value)
  }
  return row
}

// Workerd keeps each prepared statement by its text (SqlStorage's
// StatementCache), so every collection binds as one JSON array: a read's text
// is the same whatever ids it names, and is prepared once. Workerd refuses to
// name a common table expression past DEPTH cursors.
let render = (s: Stmt, v?: Vocab) => renderStable(s, VARIABLES, DEPTH, v)

// `rows` as they are drawn, each told to `draw` as it comes.
let drawn = function* (rows: Iterable<Row>, draw: (row: Row) => void) {
  for (let row of rows) {
    draw(row)
    yield row
  }
}

// Drivers for the same database share a connection and its stored vocabulary
// (@yaks/sql `storeAs`). Erasure ends that connection even while the object lives.
let connections = new WeakMap<DurableStorage, { v?: Vocab }>()

/** Erase the database and release its connection. Open new drivers to use the
 * empty storage so none of the old database's schema or rows stay cached. */
export let clearStorage = async (
  durable: DurableStorage & { deleteAll(): Promise<void> },
): Promise<void> => {
  await durable.deleteAll()
  connections.delete(durable)
}

let SHOWN = 12_000

// Each end of a refused statement that is shown. The tracker keeps 1,000
// characters of a cause's JSON, where each quote around a name is escaped.
let END = 300
let ends = (sql: string) =>
  sql.length <= 2 * END ? sql : `${sql.slice(0, END)} … ${sql.slice(-END)}`

// The engine's refusal, with the statement it refused as its cause: the
// engine's message says what was wrong and never which statement, and a store
// sends hundreds. The statement is its shape, so no value rides along. Its
// length comes first and a long one loses its middle, so that both ends survive
// where Workers Logs and the tracker cut text off. It is said on the console
// too, since the Workers log is read when the tracker cannot be.
let refused = (e: unknown, rendered: Raw) => {
  if (!(e instanceof Error) || e.cause != null) return e
  e.cause = {
    length: rendered.sql.length,
    statement: ends(shape(rendered)),
  }
  console.error('sql refused', e.message, JSON.stringify(e.cause))
  return e
}

/**
 * A {@link https://jsr.io/@yaks/sql | @yaks/sql} `Driver` over a Durable
 * Object's storage. It converts the values the engine will not take, hands the
 * transaction back to `transactionSync`, and turns foreign keys on — the
 * enforcement the schema's references are written for, which workerd leaves off
 * per connection.
 *
 * ```ts
 * // let store = storage(ctx.storage, vocab) // …which is this, bound
 * ```
 */
export let driver = (
  durable: DurableStorage,
  observe?: Observe,
  measure?: Measure,
  physical = false,
  ownWords = physical,
): Driver => {
  let reported = false
  // What this object's statements may cost together (./ceiling.ts).
  let bound = bounded(durable)
  let shared = connections.get(durable)
  if (!shared) connections.set(durable, shared = {})
  let stored: typeof shared = ownWords ? {} : shared
  // The cursor is lazy: draining it is what runs the statement.
  let execute = (s: Stmt, counts?: Record<string, number>): Row[] => {
    // A stopped object's refusal is the caller's to wait out, not the
    // engine's: it is no statement the engine refused.
    bound.admit(writing(s))
    let rendered = render(s, stored.v)
    let { sql, params } = rendered
    let cursor: SqlCursor<Row> | undefined
    let returned = 0
    let matched = 0
    let bytes = 0
    let draw = (row: Row) => {
      returned++
      bytes += weigh(row)
    }
    try {
      cursor = durable.sql.exec(sql, ...params.map(bind))
      // A page the Store's read budget stops (`QueryPage`) returned the rows
      // it yielded before the stop. Counted as none, a page of 27,134 alias
      // ids read 108,536 rows and was told as a scan that returned nothing
      // (bug 1d09389f).
      let rows = queryRows(drawn(cursor, draw), durable)
      if (!rows) (rows = cursor.toArray()).forEach(draw)
      rows = rows.map(unbind)
      matched = cardinality(s, rows, cursor.rowsRead ?? 0)
      if (observe && cursor.rowsRead != null && cursor.rowsWritten != null) {
        try {
          observe({
            shape: shape(rendered),
            rowsRead: cursor.rowsRead,
            rowsWritten: cursor.rowsWritten,
          })
        } catch (e) {
          // A broken observer cannot change a store answer, but its defect must
          // still be visible. Each driver reports it at most once.
          if (!reported) console.error('row profile observer failed', e)
          reported = true
        }
      } else if (observe && !reported) {
        console.error('row profile cursor counters unavailable')
        reported = true
      }
      return rows
    } catch (e) {
      if (e instanceof QueryPage) throw e
      throw refused(e, rendered)
    } finally {
      // A statement that failed still cost a call to the engine.
      if (counts) {
        counts.statements = 1
        if (cursor?.rowsRead != null) counts.rowsRead = cursor.rowsRead
        if (cursor?.rowsWritten != null) counts.rowsWritten = cursor.rowsWritten
      }
      let rowsRead = cursor?.rowsRead, rowsWritten = cursor?.rowsWritten
      let shaped = rowsRead != null && rowsWritten != null
        ? () => shape(rendered, SHOWN)
        : undefined
      try {
        measure?.(rowsRead, rowsWritten, shaped)
      } catch (e) {
        if (!reported) console.error('statement meter failed', e)
        reported = true
      }
      // A statement that failed still read what it read.
      if (shaped) {
        bound.count({
          shape: shaped,
          rowsRead: rowsRead!,
          rowsWritten: rowsWritten!,
          returned,
          matched,
          bytes,
        })
      }
    }
  }
  // Rows come back, and a refusal is told, under the names the statement
  // wrote (@yaks/sql `asWritten`, `labeled`).
  let query = (s: Stmt): Row[] =>
    labeled(() => asWritten(s, told(s), stored.v), stored.v)
  let told = (s: Stmt): Row[] => {
    let c = peek()
    if (!c) return execute(s)
    let counts: Record<string, number> = {}
    return leaf(
      c.begin({
        kind: 'sql',
        name: statement(s),
        package: '@yaks/durable-object',
      }),
      () => execute(s, counts),
      () => counts,
    )
  }
  if (!physical) query({ t: 'pragma', name: 'foreign_keys', value: 'on' })
  // Its transactions are the runtime's, not statements, so the revision every
  // snapshot is held at must hear them from the first one (@yaks/sql
  // `tracked`): a store's first act after a wake can be a transaction that
  // rolls back, and a snapshot taken inside it must not outlive it.
  return tracked({
    query,
    run: (s) => {
      query(s)
      // Cursor rowsWritten includes indexes and triggers, whereas the writer
      // needs rows this statement affected. changes() answers that without
      // materializing RETURNING rows, and its scalar query reads no table.
      return writing(s)
        ? Number(query(select({ cols: [as(fn('changes'), 'n')] }))[0].n)
        : 0
    },
    tx: (body) => durable.transactionSync(body),
    stable: true,
    render,
    stored,
    statistics: durable.sql.databaseSize == null
      ? undefined
      : { bytes: () => durable.sql.databaseSize! },
    connection: shared,
  })
}

/** A branch shares SQLite's revision, but not the vocabulary that renders its SQL.
 * A live release or another branch must not change what this one reads or writes. */
export let branchDriver = (
  durable: DurableStorage,
  observe?: Observe,
  measure?: Measure,
): Driver => driver(durable, observe, measure, false, true)

/**
 * A {@link driver} whose statements are counted against the object's ceiling
 * (./ceiling.ts) and never refused, its transactions included: for work that
 * must not stop half way, such as a copy of the whole object an admin
 * started. What it costs is still told as it runs.
 *
 * ```ts
 * // let sql = freely(ctx.storage)
 * ```
 */
export let freely = (
  durable: DurableStorage,
  observe?: Observe,
  measure?: Measure,
  physical = false,
): Driver => {
  let { free } = bounded(durable)
  let d = free(() => driver(durable, observe, measure, physical))
  return {
    ...d,
    query: (s) => free(() => d.query(s)),
    run: (s) => free(() => d.run!(s)),
    tx: (body) => free(() => d.tx!(body)),
  }
}
