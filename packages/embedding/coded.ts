// Shared storage keeps each vector as its int8 codes: 385 bytes a row where the
// floats take 1,536 and a page holds two, so a search that has to read the
// corpus from disk reads a quarter as much (./native.ts).
//
// The sweep stores codes. A row of floats (another writer's, an older
// process's) is noted by triggers (./ddl.ts `FLOATS`), and {@link heal} turns
// it into codes. An exclusive store keeps floats and has no such set.

import { col, eq, lit, select, type Statements, table, val } from '@yaks/sql'
import { FLOATS, TABLE } from './ddl.ts'
import { packCodes, vectorIn } from './vector.ts'

// Whether this database keeps codes, asked again once its schema changes.
let made = new WeakMap<Statements, { version: number; has: boolean }>()
export let has = (db: Statements): boolean => {
  let version = db.revision('schema')
  let kept = made.get(db)
  if (kept?.version == version) return kept.has
  let found = !!db.query(select({
    cols: [col('name')],
    from: table('sqlite_master'),
    where: eq(col('name'), val(FLOATS)),
  }))[0]
  made.set(db, { version, has: found })
  return found
}

/** Whether every stored vector is codes, read off one row. */
export let complete = (db: Statements): boolean =>
  has(db) &&
  !db.query(select({
    cols: [lit(1)],
    from: table(FLOATS),
    limit: lit(1),
  })).length

/** Turn up to `limit` float rows into codes, in owner order, and say how many.
 * Nothing to turn costs one row's read. */
export let heal = (db: Statements, limit = 128): number | Promise<number> => {
  if (!has(db)) return 0
  return db.atomic(() => {
    let rows = db.query(select({
      cols: [col('owner', 'f'), col('vec', 'e')],
      from: table(FLOATS, 'f'),
      // Cross, so the set drives: once ANALYZE has counted the vectors, a plain
      // join reads every one of them to look each up in an empty set.
      joins: [{
        how: 'cross',
        src: table(TABLE, 'e'),
        on: eq(col('owner', 'e'), col('owner', 'f')),
      }],
      order: [col('owner', 'f')],
      limit: val(limit),
    }))
    for (let r of rows) {
      db.query({
        t: 'update',
        table: TABLE,
        set: { vec: val(packCodes(vectorIn(r.vec as Uint8Array))) },
        where: eq(col('owner'), val(Number(r.owner))),
      })
    }
    return rows.length
  })
}
