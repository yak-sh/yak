// The wire vault of a host that has an embedded SQL database where a browser
// has IndexedDB: an app on a phone. The host opens the database and hands over
// what runs a statement on it, so nothing here names a platform; every
// statement is @yaks/sql's.
import {
  col,
  type Column,
  type CreateTable,
  type Driver,
  eq,
  insert,
  le,
  lit,
  type Param,
  type Row,
  select,
  table,
  val,
} from '@yaks/sql/core'
import { stringify } from '@yaks/vocab/wire'
import { answerCache, type SavedAnswer } from './answers.ts'
import type { Saved } from './vault.ts'
import type { WireVault } from './wire-vault.ts'

/** What a host hands over: one statement in, its rows out. */
export type WireDriver = Pick<Driver, 'query'>

let ROWS = 'wire_rows'
let META = 'wire_meta'

let made = (name: string, cols: Column[]): CreateTable => ({
  t: 'create table',
  name,
  ifNot: true,
  cols,
})

let raise = (db: WireDriver): WireDriver => {
  db.query(made(ROWS, [
    { name: 'eid', type: 'text', pk: true },
    { name: 'kept', type: 'integer', notNull: true },
    { name: 'num', type: 'integer' },
    { name: 'prefix', type: 'text' },
    { name: 'comps', type: 'text', notNull: true },
  ]))
  db.query({
    t: 'create index',
    name: 'wire_rows_kept',
    on: ROWS,
    cols: [col('kept')],
    ifNot: true,
  })
  db.query(made(META, [
    { name: 'k', type: 'text', pk: true },
    { name: 'v' },
  ]))
  return db
}

let savedOf = (r: Row): Saved => ({
  eid: String(r.eid),
  num: r.num == null ? undefined : Number(r.num),
  prefix: r.prefix == null ? undefined : String(r.prefix),
  comps: JSON.parse(String(r.comps)),
})

let check = (limit: number) => {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new Error('invalid retention limit')
  }
}

/** A {@link WireVault} over a SQL database, for a host with no IndexedDB: an
 * app on a phone hands it that platform's SQLite. `open` is called once, when
 * the vault is first used, and its two tables are made then if the database
 * lacks them. The connection is this vault's alone, since each call is one
 * transaction on it.
 *
 * ```ts
 * import { wireSql } from '@yaks/client/wire-sql'
 * import { open } from '@yaks/sqlite/db'
 * import { equal } from '@yaks/testing'
 *
 * let db = open(':memory:')
 * let vault = wireSql(() => db)
 * await vault.claim('e')
 * await vault.save('e', [{ eid: 'n', comps: { doc: { title: 'Dal' } } }], 10)
 *
 * let reopened = wireSql(() => db)
 * equal((await reopened.load('e', 10)).map((r) => r.comps.doc), [{ title: 'Dal' }])
 * equal(await reopened.load('another', 10), [])
 * ```
 */
export let wireSql = (open: () => WireDriver): WireVault => {
  let held: WireDriver | undefined
  // One call, all or nothing. It runs to its end before it answers, so no
  // other call's statements fall inside it.
  let whole = <T>(body: (db: WireDriver) => T): T => {
    let db = held ??= raise(open())
    db.query({ t: 'begin', mode: 'immediate' })
    try {
      let out = body(db)
      db.query({ t: 'commit' })
      return out
    } catch (error) {
      try {
        db.query({ t: 'rollback' })
      } catch { /* the engine already rolled back */ }
      throw error
    }
  }
  let unit = <T>(body: (db: WireDriver) => T): Promise<T> =>
    new Promise((ok) => ok(whole(body)))
  let get = (db: WireDriver, k: string) =>
    db.query(select({
      cols: [col('v')],
      from: table(META),
      where: eq(col('k'), val(k)),
    }))[0]?.v
  let set = (db: WireDriver, k: string, v: Param) =>
    db.query({ ...insert(META, { k, v }), or: 'replace' })
  let forgetAnswers = (db: WireDriver) => {
    for (let k of ['answers', 'answerBytes']) {
      db.query({ t: 'delete', from: META, where: eq(col('k'), val(k)) })
    }
  }
  let claim = (db: WireDriver, epoch: string) => {
    if (get(db, 'epoch') === epoch) return
    db.query({ t: 'delete', from: ROWS })
    forgetAnswers(db)
    set(db, 'epoch', epoch)
    set(db, 'last', 0)
  }
  // Each row saved takes the next number, so the newest `limit` numbers cover
  // at most `limit` rows.
  let prune = (db: WireDriver, last: number, limit: number) => {
    if (last <= limit) return
    db.query({
      t: 'delete',
      from: ROWS,
      where: le(col('kept'), lit(last - limit)),
    })
  }
  let last = (db: WireDriver) => Number(get(db, 'last') ?? 0)
  return {
    peek: (epoch, eid) =>
      unit((db) => {
        if (get(db, 'epoch') !== epoch) return
        let [row] = db.query(
          select({ from: table(ROWS), where: eq(col('eid'), val(eid)) }),
        )
        return row && savedOf(row)
      }),
    loadAnswers: (epoch, bytes) =>
      unit((db) => {
        let bounded = answerCache(bytes)
        if (get(db, 'epoch') !== epoch) return []
        // The recorded size is read first, so answers kept under a larger
        // budget are discarded rather than read in.
        let size = get(db, 'answerBytes')
        if (size == null || Number(size) > bytes) {
          forgetAnswers(db)
          return []
        }
        let saved: SavedAnswer[] = JSON.parse(String(get(db, 'answers')))
        for (let answer of saved) bounded.put(answer)
        return bounded.values()
      }),
    saveAnswers: (epoch, answers, bytes) =>
      unit((db) => {
        if (get(db, 'epoch') !== epoch) return
        let bounded = answerCache(bytes)
        for (let answer of answers) bounded.put(answer)
        set(db, 'answers', stringify(bounded.values()))
        set(db, 'answerBytes', bounded.bytes())
      }),
    load: (epoch, limit) =>
      unit((db) => {
        check(limit)
        claim(db, epoch)
        prune(db, last(db), limit)
        return db.query(select({ from: table(ROWS), order: [col('kept')] }))
          .map(savedOf)
      }),
    claim: (epoch) => unit((db) => claim(db, epoch)),
    save: (epoch, rows, limit) =>
      unit((db) => {
        check(limit)
        if (get(db, 'epoch') !== epoch) return
        let n = last(db)
        for (let { eid, num, prefix, comps } of rows) {
          db.query({
            ...insert(ROWS, {
              eid,
              kept: ++n,
              num: num ?? null,
              prefix: prefix ?? null,
              comps: stringify(comps),
            }),
            or: 'replace',
          })
        }
        set(db, 'last', n)
        prune(db, n, limit)
      }),
    drop: (epoch, eids) =>
      unit((db) => {
        if (get(db, 'epoch') !== epoch) return
        for (let eid of eids) {
          db.query({
            t: 'delete',
            from: ROWS,
            where: eq(col('eid'), val(eid)),
          })
        }
      }),
  }
}
