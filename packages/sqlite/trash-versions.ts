// A saved row and a closed version can hold the same value: clearing a
// component closes the version that stood (./history.ts). The row then keeps
// `$versions: {"doc": 412}` in the value's place, the transaction that closed
// it, and a trash read takes the value from there. A reference stays in the
// row, by eid: a version names its target by integer id, which holds nothing
// against that identity being pruned.
//
// A version is erased only by a confirmed purge (./purge.ts), which first puts
// the values back in the rows that name it (`unlinked`).
import {
  among,
  and,
  array,
  as,
  type BindOpts,
  col,
  type Driver,
  eq,
  fn,
  isNull,
  lit,
  not,
  type Row,
  select,
  table,
  val,
} from '@yaks/sql'
import { type Bundle, type Comp, comps } from '@yaks/graph/bundle'
import type { Vocab } from '@yaks/vocab'
import { stringify } from '@yaks/vocab/wire'
import { keeps } from './history.ts'
import { beside, BRANCH, FROM, TO } from './history-shapes.ts'
import { stood } from './physical.ts'
import { versionsIn } from './read.ts'
import { TRASH, trashRows, trashSql } from './trash.ts'
import type { Trash, TrashPage } from '@yaks/graph/trash'

/** Beside a saved row's components: the transaction that closed the version
 * holding each value left out of it, by component. */
export let VERSIONS = '$versions'

// A value this short takes about as much room as naming its version.
let SHORT = 64

type Links = Record<string, number>
let links = (b: Bundle): Links => (b[VERSIONS] ?? {}) as unknown as Links
let metadata = new Set(['entity', BRANCH, FROM, TO])
let at = (id: number, tx: number) => `${id} ${tx}`

// What main's versions of `comp` closed at these transactions held, by entity
// and transaction. A property the vocabulary has retired is read as stored.
let closed = (
  driver: Driver,
  vocab: Vocab,
  opts: BindOpts,
  comp: string,
  ids: number[],
  txs: number[],
): Map<string, Comp> => {
  let name = beside(comp)
  let where = and(
    among(col('entity', comp), array(ids)),
    eq(col(BRANCH, comp), lit(0)),
    among(col(TO, comp), array(txs)),
  )
  let found = new Map<string, Comp>()
  let add = (id: unknown, tx: unknown, value: Comp) => {
    let key = at(Number(id), Number(tx))
    found.set(key, {
      ...found.get(key),
      ...Object.fromEntries(
        Object.entries(value).filter(([p, v]) =>
          v != null && !vocab.prop(comp, p)?.computed
        ),
      ),
    })
  }
  if (vocab.comp(comp)) {
    let rows = versionsIn(driver, vocab, comp, name, where, opts, {
      also: [TO],
    })
    for (let [id, value, row] of rows) add(id, row[TO], value)
  }
  let retired = (stood(driver, (n) => n == name)[name]?.cols ?? [])
    .map((c) => String(c.name))
    .filter((p) => !metadata.has(p) && !vocab.prop(comp, p))
  if (retired.length) {
    let rows = driver.query(select({
      cols: [
        as(col('entity', comp), '@id'),
        as(col(TO, comp), '@tx'),
        ...retired.map((p) => col(p, comp)),
      ],
      from: table(name, comp),
      where,
    }))
    for (let { '@id': id, '@tx': tx, ...value } of rows) {
      add(id, tx, value as Comp)
    }
  }
  return found
}

let rewrite = (driver: Driver, rowid: unknown, body: Bundle): void =>
  void driver.query({
    t: 'update',
    table: TRASH,
    set: { body: val(stringify(body)) },
    where: eq(col('rowid'), val(Number(rowid))),
  })

/** Leave out of the rows saved under `batch` each value a version that
 * transaction `tx` closed also holds, naming the version instead. Runs in the
 * transaction, once its writes are done. A value no version holds exactly (an
 * exempt entity's, or one the same transaction wrote) stays in the row. */
export let linked = (
  driver: Driver,
  vocab: Vocab,
  opts: BindOpts,
  batch: string,
  tx: number,
): void => {
  let rows = driver.query(select({
    cols: [col('rowid'), col('entity'), col('body')],
    from: table(TRASH),
    where: eq(col('batch'), val(batch)),
  })).map((r) => ({
    rowid: r.rowid,
    id: Number(r.entity),
    body: JSON.parse(String(r.body)) as Bundle,
  }))
  let isRef = (comp: string, p: string) =>
    vocab.prop(comp, p)?.category == 'ref'
  // A component's values as the row writes them, but its references.
  let plain = (comp: string, value: Comp): Comp =>
    Object.fromEntries(
      Object.entries(value).filter(([p]) => !isRef(comp, p)),
    )
  let going = new Map<string, typeof rows>()
  for (let row of rows) {
    for (let [comp, value] of comps(row.body)) {
      if (!value || !vocab.comp(comp) || !keeps(vocab, comp)) continue
      if (JSON.stringify(plain(comp, value)).length <= SHORT) continue
      going.set(comp, [...going.get(comp) ?? [], row])
    }
  }
  let moved = new Set<(typeof rows)[number]>()
  for (let [comp, held] of going) {
    let was = closed(driver, vocab, opts, comp, held.map((r) => r.id), [tx])
    for (let row of held) {
      let version = was.get(at(row.id, tx))
      if (!version) continue
      let texts = (row.body.$text ?? {}) as Record<string, unknown>
      let said = JSON.parse(stringify(plain(comp, version))) as Comp
      for (let p of Object.keys(said)) if (texts[`${comp}.${p}`]) delete said[p]
      let value = row.body[comp] as Comp
      let mine = plain(comp, value)
      let names = Object.keys(mine)
      if (
        names.length != Object.keys(said).length ||
        names.some((p) => JSON.stringify(mine[p]) != JSON.stringify(said[p]))
      ) continue
      row.body[comp] = Object.fromEntries(
        Object.entries(value).filter(([p]) => isRef(comp, p)),
      )
      Object.assign(row.body, {
        [VERSIONS]: { ...links(row.body), [comp]: tx },
      })
      moved.add(row)
    }
  }
  for (let row of moved) rewrite(driver, row.rowid, row.body)
}

/** Saved rows (their `entity` and `body` columns) with every value they name
 * by version put back. One no version answers fails the read: a row restored
 * without it would lose it. */
export let filled = <R extends Row>(
  driver: Driver,
  vocab: Vocab,
  opts: BindOpts,
  rows: R[],
): R[] => {
  let bodies = new Map<R, Bundle>()
  let wanted = new Map<string, { ids: Set<number>; txs: Set<number> }>()
  for (let row of rows) {
    if (!String(row.body).includes(`"${VERSIONS}"`)) continue
    let body = JSON.parse(String(row.body)) as Bundle
    if (!body[VERSIONS]) continue
    bodies.set(row, body)
    for (let [comp, tx] of Object.entries(links(body))) {
      let w = wanted.get(comp) ?? { ids: new Set(), txs: new Set() }
      wanted.set(comp, w)
      w.ids.add(Number(row.entity))
      w.txs.add(tx)
    }
  }
  if (!bodies.size) return rows
  let found = new Map([...wanted].map(([comp, { ids, txs }]) => [
    comp,
    closed(driver, vocab, opts, comp, [...ids], [...txs]),
  ]))
  return rows.map((row) => {
    let body = bodies.get(row)
    if (!body) return row
    let { [VERSIONS]: _, ...out } = body as Record<string, unknown>
    let texts = (body.$text ?? {}) as Record<string, unknown>
    for (let [comp, tx] of Object.entries(links(body))) {
      let value = found.get(comp)!.get(at(Number(row.entity), tx))
      if (!value) {
        throw new Error(
          `trash names a version not in this store: ${comp} ${tx}`,
        )
      }
      out[comp] = {
        ...Object.fromEntries(
          Object.entries(value).filter(([p]) =>
            !texts[`${comp}.${p}`] && vocab.prop(comp, p)?.category != 'ref'
          ),
        ),
        ...body[comp] as Comp,
      }
    }
    return { ...row, body: stringify(out) }
  })
}

/** Put back every value the saved rows of these entities name by version, so
 * the versions can go. */
export let unlinked = (
  driver: Driver,
  vocab: Vocab,
  opts: BindOpts,
  ids: number[],
): void => {
  let rows = driver.query(select({
    cols: [col('rowid'), col('entity'), col('body')],
    from: table(TRASH),
    where: and(
      among(col('entity'), array(ids)),
      not(isNull(fn('json_extract', col('body'), val(`$.${VERSIONS}`)))),
    ),
  }))
  for (let row of filled(driver, vocab, opts, rows)) {
    rewrite(driver, row.rowid, JSON.parse(String(row.body)))
  }
}

/** Retained transactions touching an identity, newest first. */
export let trashed = (
  driver: Driver,
  vocab: Vocab,
  opts: BindOpts,
  eids?: string[],
  page?: TrashPage,
): Trash[] =>
  eids?.length === 0
    ? []
    // A driver answers at once, so its rows do too.
    : trashRows(
      vocab,
      opts.derived,
      filled(driver, vocab, opts, driver.query(trashSql(eids, page))),
      (s) => driver.query(s),
      opts.kept,
    ) as Trash[]
