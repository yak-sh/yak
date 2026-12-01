import type { Clock } from '@yaks/fp'
import { mint } from '@yaks/graph/mint'
import {
  among,
  and,
  col,
  eq,
  fn,
  lit,
  lt,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import type { D1Like, Prepared } from './d1.ts'
import { retry } from './retry.ts'

let RECEIPT = 'yak_d1_receipt'
let KEEP = 86_400_000
let SCHEMA: Stmt[] = [
  {
    t: 'create table',
    name: RECEIPT,
    ifNot: true,
    cols: [
      { name: 'op', type: 'text', notNull: true },
      { name: 'pos', type: 'integer', notNull: true },
      { name: 'at', type: 'integer', notNull: true },
      { name: 'num', type: 'integer' },
    ],
    keys: [{ pk: ['op', 'pos'] }],
  },
  {
    t: 'create index',
    name: 'yak_d1_receipt_at',
    on: RECEIPT,
    ifNot: true,
    cols: [col('at')],
  },
]

let record = (op: string, at: number): Stmt => ({
  t: 'insert',
  into: RECEIPT,
  cols: ['op', 'pos', 'at'],
  rows: [[val(op), lit(-1), val(at)]],
})

let expire = (at: number): Stmt => ({
  t: 'delete',
  from: RECEIPT,
  where: among(
    col('rowid'),
    select({
      cols: [col('rowid')],
      from: table(RECEIPT),
      where: lt(col('at'), val(at - KEEP)),
      limit: lit(100),
    }),
  ),
})

// Capture the mint's answer before anything else can change or remove it.
// changes() is zero if the preceding mint found an existing eid.
let capture = (op: string, at: number, pos: number, eid: string): Stmt => ({
  t: 'insert',
  into: RECEIPT,
  cols: ['op', 'pos', 'at', 'num'],
  q: select({
    cols: [val(op), val(pos), val(at), col('num')],
    from: table('entity'),
    where: and(eq(col('eid'), val(eid)), eq(fn('changes'), lit(1))),
  }),
})

let recorded = (op: string): Stmt =>
  select({
    cols: [col('pos'), col('num')],
    from: table(RECEIPT),
    where: eq(col('op'), val(op)),
  })

let duplicate = (e: unknown): boolean =>
  String(e).includes(`UNIQUE constraint failed: ${RECEIPT}.op, ${RECEIPT}.pos`)

/** Commit a graph write once, including DDL and deletes that can't be replayed
 * over newer state. The receipt's unique insert comes first, so a duplicate
 * aborts the batch before any mutation. Only mint answers are consumed by the
 * graph write path, so those are the answers the receipt keeps. */
export let writer = <S extends Prepared<S>>(
  db: D1Like<S>,
  prep: (s: Stmt) => S,
  clock: Clock,
) => {
  let ready = false
  return async (
    stmts: readonly Stmt[],
    births?: ReadonlyMap<number, string>,
  ): Promise<Map<number, number | null>> => {
    let op = mint(), at = clock.now()
    let head = [...ready ? [] : SCHEMA, record(op, at), expire(at)]
    let positions = new Map<number, number>()
    let bound = head.map(prep)
    stmts.forEach((s, pos) => {
      let eid = births?.get(pos)
      if (eid != null) positions.set(pos, bound.length)
      bound.push(prep(s))
      if (eid != null) bound.push(prep(capture(op, at, pos, eid)))
    })
    let lookup = prep(recorded(op))
    let answer = await retry(
      async () => {
        try {
          let out = await db.batch(bound)
          let nums = new Map<number, number | null>()
          for (let [pos, at] of positions) {
            let row = out[at].results[0]
            if (row) nums.set(pos, row.num == null ? null : Number(row.num))
          }
          return nums
        } catch (e) {
          if (!duplicate(e)) throw e
          let { results } = await lookup.all<
            { pos: number; num: number | null }
          >()
          if (!results.some((r) => r.pos == -1)) throw e
          return new Map(
            results.filter((r) => r.pos >= 0).map((r) => [r.pos, r.num]),
          )
        }
      },
      undefined,
      clock,
    )
    ready = true
    return answer
  }
}
