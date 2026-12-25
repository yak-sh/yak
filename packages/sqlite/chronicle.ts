// One entity's versions written whole, from a past told elsewhere: how a store
// that recorded its history another way (@yaks/journal's `journal_field`)
// begins to keep versions without losing what came before (./history.ts).
import {
  and,
  as,
  col,
  type Driver,
  eq,
  exists,
  type Expr,
  field,
  isNull,
  lit,
  not,
  op,
  or,
  select,
  type Stmt,
  sub,
  table,
  val,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import type { Comp } from '@yaks/graph'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { covered, keeps, standsIn, stored } from './history.ts'
import { beside, BRANCH, FROM, SHAPES, TO } from './history-shapes.ts'
import { versionTables } from './version-tables.ts'
import { unraised } from './raise.ts'
import { upsertSql } from './write.ts'

/** What a component held from transaction `from` until `to`, 0 while it holds
 * it still. */
export type Span = { comp: string; value: Comp; from: number; to: number }

/** An entity's past. `said` names, for each component held without a break
 * since its first span, the properties that past ever spoke of: any other the
 * live row holds was there before the past began. */
export type Past = { spans: Span[]; said: Record<string, string[]> }

/**
 * Replace main's versions of `eid` with its `past`, ending in its live rows. A
 * live row the past never mentions is open from before history. One that
 * differs from what the past ends in opens at `clock()`, a transaction newer
 * than any the past names, so nothing the past tells reads differently. Run it
 * in a transaction, on a driver that does not itself keep history.
 */
export let chronicle = (
  driver: Driver,
  vocab: Vocab,
  eid: string,
  { spans, said }: Past,
  clock: () => number,
): void => {
  let [spine] = driver.query(select({
    cols: [col('id')],
    from: table('entity'),
    where: eq(col('eid'), val(eid)),
  }))
  if (!spine) throw new Error(`no entity ${eid} to keep versions of`)
  let id = Number(spine.id)
  // One transaction for whatever differs, so a version ends where the next opens.
  let taken: number | undefined
  let moment = () => taken ??= clock()
  let absent = new Set(unraised(driver, vocab))
  let mine = and(eq(col('entity'), val(id)), eq(col(BRANCH), lit(0)))
  let open = and(mine, eq(col(TO), lit(0)))
  let shapes: Stmt[] = []
  let stands = standsIn(driver, vocab)
  // Only the components this entity holds, held or is told to have held: one
  // read each for what stands, rather than several of every component kept.
  let comps = [...covered(vocab)].filter((comp) => keeps(vocab, comp))
  let raised = comps.filter((comp) => !absent.has(comp))
  let [holding = {}] = raised.length
    ? driver.query(select({
      cols: raised.map((comp) =>
        as(
          exists(select({
            cols: [lit(1)],
            from: table(comp),
            where: eq(col('entity', comp), val(id)),
          })),
          comp,
        )
      ),
    }))
    : []
  let worn = new Set(
    driver.query(select({
      distinct: true,
      cols: [col('component')],
      from: table(SHAPES),
      where: mine,
    })).map((r) => String(r.component)),
  )
  for (let comp of comps) {
    let to = beside(comp), cols = stored(vocab, comp)
    let own = spans.filter((s) => s.comp == comp)
    let live = !!holding[comp]
    if (!own.length && !live && !worn.has(comp)) continue
    // A component with no live table, or one raised since versions began, has
    // no table of versions until its past needs one.
    if (!stands(to)) {
      let left = versionTables(driver, vocab, [comp])
      if (left.length) throw new AggregateError(left, `versions of ${comp}`)
    }
    if (worn.has(comp)) driver.query({ t: 'delete', from: to, where: mine })
    for (let s of own) driver.query(spanSql(vocab, id, eid, s))
    let now = (c: string): Expr =>
      sub(select({
        cols: [col(c, comp)],
        from: table(comp),
        where: eq(col('entity', comp), val(id)),
      }))
    // The moment of a death is the grave's own, not its transaction's.
    let unsaid = comp == TOMBSTONE
      ? cols
      : said[comp]
      ? cols.filter((c) => !said[comp].some((p) => field(p) == c))
      : []
    if (live && own.length && unsaid.length) {
      driver.query({
        t: 'update',
        table: to,
        set: Object.fromEntries(unsaid.map((c) => [c, now(c)])),
        where: comp == TOMBSTONE ? open : mine,
      })
      if (comp != TOMBSTONE) {
        let first = Math.min(...own.map((s) => s.from))
        driver.query({
          t: 'insert',
          into: to,
          cols: ['entity', ...unsaid, BRANCH, FROM, TO],
          q: select({
            cols: [
              col('entity'),
              ...unsaid.map((c) => col(c)),
              lit(0),
              lit(null),
              val(first),
            ],
            from: table(comp),
            where: and(
              eq(col('entity'), val(id)),
              or(...unsaid.map((c) => not(isNull(col(c))))),
            ),
          }),
        })
      }
    }
    let same = live && driver.query(select({
          cols: [lit(1)],
          from: table(to),
          where: and(open, ...cols.map((c) => op('is', col(c), now(c)))),
        })).length > 0
    if (!same) {
      if (own.some((s) => s.to == 0)) {
        driver.query({
          t: 'update',
          table: to,
          set: { [TO]: val(moment()) },
          where: open,
        })
      }
      if (live) {
        driver.query({
          t: 'insert',
          into: to,
          cols: ['entity', ...cols, BRANCH, FROM, TO],
          q: select({
            cols: [
              col('entity'),
              ...cols.map((c) => col(c)),
              lit(0),
              own.length ? val(moment()) : lit(null),
              lit(0),
            ],
            from: table(comp),
            where: eq(col('entity'), val(id)),
          }),
        })
      }
    }
    // Adjacent versions are one span of membership.
    let held: [number | null, number][] = []
    for (
      let r of driver.query(select({
        cols: [as(col(FROM), 'since'), as(col(TO), 'until')],
        from: table(to),
        where: mine,
        order: [col(FROM)],
      }))
    ) {
      let from = r.since == null ? null : Number(r.since)
      let until = Number(r.until), was = held.at(-1)
      if (was && was[1] == from) was[1] = until
      else held.push([from, until])
    }
    if (held.length) {
      shapes.push({
        t: 'insert',
        into: SHAPES,
        cols: ['entity', 'component', BRANCH, FROM, TO],
        rows: held.map(([from, until]) => [
          val(id),
          lit(comp),
          lit(0),
          from == null ? lit(null) : lit(from),
          lit(until),
        ]),
      })
    }
  }
  if (worn.size) driver.query({ t: 'delete', from: SHAPES, where: mine })
  for (let s of shapes) driver.query(s)
}

// One span as a row, its value stored as a write of it would be.
let spanSql = (
  vocab: Vocab,
  id: number,
  eid: string,
  { comp, value, from, to }: Span,
): Stmt => {
  let at = [lit(0), val(from), val(to)]
  if (comp == TOMBSTONE) {
    return {
      t: 'insert',
      into: beside(comp),
      cols: ['entity', 'deleted_at', BRANCH, FROM, TO],
      rows: [[val(id), val(String(value.deleted_at)), ...at]],
    }
  }
  let { cols, q } = upsertSql(vocab, eid, comp, value)
  if (q?.t != 'select') throw new Error(`no row to keep of ${comp}`)
  return {
    t: 'insert',
    into: beside(comp),
    cols: [...cols!, BRANCH, FROM, TO],
    q: { ...q, cols: [...q.cols!, ...at] },
  }
}
