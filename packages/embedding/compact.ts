// One window of the float-to-int8 move. Only call once every reader can read
// codes. Keep the table and its triggers: rebuilding them would queue every
// text again. Delete and reinsert in owner order so SQLite can reuse its pages.
import {
  among,
  col,
  each,
  eq,
  from,
  gt,
  select,
  type Statements,
  table,
  val,
} from '@yaks/sql'
import { put } from './coded.ts'
import { JOURNAL, OWED, TABLE } from './ddl.ts'
import { packCodes, vectorIn } from './vector.ts'

let cols = ['owner', 'model', 'hash', 'vec', 'at']
let owners = (ids: number[]) =>
  among(
    col('owner'),
    select({ cols: [col('value')], from: from(each(ids), 'w') }),
  )

// The number the journal last handed out, or null where there is no journal.
// SQLite keeps it apart from the rows, which the sweep trims.
let SEQUENCE = 'sqlite_sequence'
let counter = eq(col('name'), val(JOURNAL))
let numbered = (db: Statements): number | null => {
  let journal = db.query(select({
    cols: [col('name')],
    from: table('sqlite_master'),
    where: counter,
  }))
  if (!journal.length) return null
  let [row] = db.query(select({
    cols: [col('seq')],
    from: table(SEQUENCE),
    where: counter,
  }))
  return Number(row?.seq ?? 0)
}

// Take back the journal's entries past `was`, and their numbers. A window's
// codes are the ones a copy in memory already holds (./held.ts), so its entries
// would only make every copy load again. The write lock held since `was` was
// read means the entries are all this window's.
let unwritten = (db: Statements, was: number): void => {
  db.query({ t: 'delete', from: JOURNAL, where: gt(col('seq'), val(was)) })
  db.query({
    t: 'update',
    table: SEQUENCE,
    set: { seq: val(was) },
    where: counter,
  })
}

/** Move at most `limit` rows, returning the last owner visited, or null at
 * the end. Save the returned cursor only after the transaction commits;
 * visiting a window again leaves its already coded rows alone. */
export let compact = (
  db: Statements,
  after = 0,
  limit = 512,
): number | null | Promise<number | null> =>
  db.atomic(() => {
    let rows = db.query(select({
      cols: cols.map((c) => col(c)),
      from: table(TABLE),
      where: gt(col('owner'), val(after)),
      order: [col('owner')],
      limit: val(limit),
    }))
    let next = rows.at(-1)?.owner
    let floats = rows.flatMap((r) => {
      let v = vectorIn(r.vec as Uint8Array)
      return v instanceof Float32Array ? [{ r, v }] : []
    })
    if (!floats.length) return next == null ? null : Number(next)
    let ids = floats.map(({ r }) => Number(r.owner))
    let queued = new Set(
      db.query(select({
        cols: [col('owner')],
        from: table(OWED),
        where: owners(ids),
      })).map((r) => Number(r.owner)),
    )
    let was = numbered(db)
    db.query({ t: 'delete', from: TABLE, where: owners(ids) })
    for (let { r, v } of floats) {
      db.query({
        t: 'insert',
        into: TABLE,
        cols,
        rows: [[
          val(Number(r.owner)),
          val(String(r.model)),
          val(String(r.hash)),
          val(packCodes(v)),
          val(String(r.at)),
        ]],
      })
      put(db, Number(r.owner), v)
    }
    // A delete of an unqueued vector normally owes a look. This delete did
    // not change its source; keep only the work that was already queued.
    db.query({
      t: 'delete',
      from: OWED,
      where: owners(ids.filter((id) => !queued.has(id))),
    })
    if (was != null) unwritten(db, was)
    return Number(next)
  })
