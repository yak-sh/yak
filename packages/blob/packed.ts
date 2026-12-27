// Where packed texts are (./packs.ts): two small tables beside the blob table.
// Each pack has a number and the address of its object in the host's byte
// store, and each packed text the number of the pack holding it. A pack
// rewritten without some of its texts changes one row, its object's address.
//
// This module is the SQL alone, so whatever loads the blob table's reads (a
// browser's vocabulary among them) loads no decompressor with it.

import {
  among,
  and,
  array,
  as,
  catalogue,
  col,
  type Driver,
  eq,
  left,
  lit,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'

type Run = Pick<Driver, 'query'>

/** The packs, each a number and the address of its object. */
export let PACKS = 'blob_pack'
/** The packed texts, each an address and the number of its pack. */
export let PACKED = 'blob_packed'
/** Addresses an erased value named, until a sweep has asked whether anything
 * else names them (@yaks/sqlite/erase). */
export let LOOSE = 'blob_loose'

/** The tables beside the blob table that say where packed texts are. A pack
 * is `stale` while its object still holds a text that was unlisted. */
export let packSchema = (): Stmt[] => [{
  t: 'create table',
  name: PACKS,
  ifNot: true,
  cols: [
    { name: 'id', type: 'integer', pk: true },
    { name: 'object', type: 'text', notNull: true },
    { name: 'stale', type: 'integer' },
  ],
}, {
  t: 'create table',
  name: PACKED,
  ifNot: true,
  cols: [
    { name: 'sha', type: 'text', pk: true, notNull: true },
    { name: 'pack', type: 'integer', notNull: true },
  ],
  withoutRowid: true,
}, {
  t: 'create table',
  name: LOOSE,
  ifNot: true,
  cols: [{ name: 'sha', type: 'text', pk: true, notNull: true }],
  withoutRowid: true,
}]

/** Whether this file keeps packs: one no writer has opened since packs existed
 * does not, nor does a store whose host never packs. */
export let packing = (driver: Run): boolean =>
  catalogue(driver as Driver).some((o) => o.type == 'table' && o.name == PACKED)

/** The object holding the text packed under an address. */
export let objectOf = (driver: Run, sha: string): string | undefined => {
  if (!packing(driver)) return
  let [row] = driver.query(select({
    cols: [col('object', 'p')],
    from: table(PACKED, 'k'),
    joins: [left(table(PACKS, 'p'), eq(col('id', 'p'), col('pack', 'k')))],
    where: eq(col('sha', 'k'), val(sha)),
  }))
  if (row && row.object == null) throw new Error(`no pack is listed for ${sha}`)
  return row && String(row.object)
}

/** Which of these addresses a pack holds. */
export let packedAmong = (driver: Run, shas: string[]): Set<string> =>
  new Set(
    packing(driver)
      ? driver.query(select({
        cols: [col('sha')],
        from: table(PACKED),
        where: among(col('sha'), array(shas)),
      })).map((r) => String(r.sha))
      : [],
  )

/** Record a pack whose object is already in the byte store, and the addresses
 * of the texts in it. Answers the pack's number. An address packed before
 * keeps the pack it has. Runs in the caller's transaction. */
export let recordPack = (
  driver: Run,
  object: string,
  shas: string[],
): number => {
  let [row] = driver.query({
    t: 'insert',
    into: PACKS,
    cols: ['object'],
    rows: [[val(object)]],
    returning: [col('id')],
  })
  let id = Number(row.id)
  for (let i = 0; i < shas.length; i += 500) {
    driver.query({
      t: 'insert',
      or: 'ignore',
      into: PACKED,
      cols: ['sha', 'pack'],
      rows: shas.slice(i, i + 500).map((sha) => [val(sha), val(id)]),
    })
  }
  return id
}

/** Let go of these packed texts, for a purge: no read finds them from here on,
 * and each pack that held one is stale until it is rewritten (./packs.ts
 * `repack`). Runs in the purge's transaction. */
export let unlist = (driver: Run, shas: string[]): void => {
  if (!shas.length || !packing(driver)) return
  let mine = among(col('sha'), array(shas))
  driver.query({
    t: 'update',
    table: PACKS,
    set: { stale: lit(1) },
    where: among(
      col('id'),
      select({ cols: [col('pack')], from: table(PACKED), where: mine }),
    ),
  })
  driver.query({ t: 'delete', from: PACKED, where: mine })
}

/** The first stale pack, with the addresses still listed in it. */
export let stalePack = (
  driver: Run,
): { id: number; object: string; shas: string[] } | undefined => {
  if (!packing(driver)) return
  let [row] = driver.query(select({
    cols: [col('id'), col('object')],
    from: table(PACKS),
    where: eq(col('stale'), lit(1)),
    limit: lit(1),
  }))
  if (!row) return
  let id = Number(row.id)
  return {
    id,
    object: String(row.object),
    shas: driver.query(select({
      cols: [as(col('sha'), 'sha')],
      from: table(PACKED),
      where: eq(col('pack'), val(id)),
    })).map((r) => String(r.sha)),
  }
}

/** Point a pack at its rewritten object, or drop its row when nothing is left
 * in it. The caller saw `shas` listed: where a purge has unlisted more since,
 * the pack stays stale. */
export let repointed = (
  driver: Run,
  id: number,
  shas: string[],
  object?: string,
): void => {
  // Asked by address, the table's key: only `pack` would read every row while
  // the write lock is held. A pack never gains a text once it is recorded.
  let now = driver.query(select({
    cols: [col('sha')],
    from: table(PACKED),
    where: and(among(col('sha'), array(shas)), eq(col('pack'), val(id))),
  }))
  let where = and(eq(col('id'), val(id)))
  driver.query(
    object
      ? {
        t: 'update',
        table: PACKS,
        set: {
          object: val(object),
          stale: now.length == shas.length ? val(null) : lit(1),
        },
        where,
      }
      : { t: 'delete', from: PACKS, where },
  )
}

/** Write down addresses an erased value named. Runs in the erasure's
 * transaction, so none is forgotten. */
export let loosen = (driver: Run, shas: string[]): void => {
  for (let i = 0; i < shas.length; i += 500) {
    driver.query({
      t: 'insert',
      or: 'ignore',
      into: LOOSE,
      cols: ['sha'],
      rows: shas.slice(i, i + 500).map((sha) => [val(sha)]),
    })
  }
}

/** The next addresses written down, at most `limit`. */
export let loose = (driver: Run, limit: number): string[] =>
  catalogue(driver as Driver).some((o) => o.name == LOOSE)
    ? driver.query(select({
      cols: [col('sha')],
      from: table(LOOSE),
      limit: lit(limit),
    })).map((r) => String(r.sha))
    : []

/** Strike addresses a sweep has asked about. */
export let settled = (driver: Run, shas: string[]): void =>
  void driver.query({
    t: 'delete',
    from: LOOSE,
    where: among(col('sha'), array(shas)),
  })
