import type { Bundle, Comp, ReadTx } from '@yaks/graph'
import { composed } from '@yaks/graph/bundle'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { index } from '@yaks/match'
import { after, and, type Clause, limit } from '@yaks/query'
import type { Handler } from './registry.ts'

/** A query to walk once per target. The target component supplies the
 * parameters for the source filter and the planner. */
export type Backfill<T> = {
  target: string
  /** A mark that retires the target. Clear backfill in the retiring patch
   * to begin at the first page on revival. */
  retired?: string
  /** Source rows per turn. */
  page: number
  source: (target: T) => Clause
  /** While this filter matches work in flight, defer the next page. */
  busy?: (target: T) => Clause
  /** The component that tells us an output is already present. */
  output: string
  /** Supply stable output identities. A page may name one output many times. */
  plan: (rows: Bundle[], target: T, tx: ReadTx) => Bundle[] | Promise<Bundle[]>
}

// Guard absences as well. A concurrent writer could have supplied the
// output since the read, even on an entity that already existed.
let missing = async (tx: ReadTx, patches: Bundle[], output: string) => {
  let rows = composed(patches)
  let held = index(await tx.get(rows.map((b) => b.entity.eid), [output]))
  return rows.flatMap((b): Bundle[] => {
    let prior = held.of(b.entity.eid)
    if (prior?.[output]) return []
    return [{
      ...b,
      $was: prior ? { [output]: { '': null } } : { entity: { eid: null } },
    }]
  })
}

let occupied = async (tx: ReadTx, query: Clause) => {
  let found = await tx.read(and(query, limit(1)), { unordered: true }, [])
  return found.length > 0
}

let checkpoint = (row: Bundle, names: string[], next?: string): Bundle => ({
  entity: row.entity,
  $was: Object.fromEntries(names.map((c) => [c, { '': token(row[c]) }])),
  backfill: next ? { after: next } : null,
})

/** A pooled handler. Commit one page's missing outputs and the target's
 * cursor together. A restarted worker picks up the same run at the next
 * page, yielding between pages without spending a retry. */
export let backfill = <T extends Comp = Comp>(
  { target, retired, page, source, busy, output, plan }: Backfill<T>,
): Handler => {
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new RangeError('backfill page must be a positive integer')
  }
  let names = [target, 'backfill', ...retired ? [retired] : []]
  return async ({ entity }, tx, write, run) => {
    if (!run?.defer) throw Error('backfill needs a durable effect pool')
    let [row] = await tx.get([entity.eid], names)
    if (!row?.[target] || retired && row[retired]) return
    let value = row[target] as T
    if (busy && await occupied(tx, busy(value))) return run.defer(100)
    let cursor = (row.backfill as { after: string } | undefined)?.after
    let query = and(
      source(value),
      limit(page),
      ...cursor ? [after(cursor)] : [],
    )
    let rows = await tx.read(query, { storageOrder: true })
    let next = rows.length === page ? rows.at(-1)!.entity.eid : undefined
    let patches = rows.length
      ? await missing(tx, await plan(rows, value, tx), output)
      : []
    if (!patches.length && !next && !cursor) return
    try {
      await write([checkpoint(row, names, next), ...patches])
    } catch (err) {
      if (err instanceof Stale) return run.defer(1)
      throw err
    }
    if (next) {
      await run.progressed()
      await run.defer(1)
    }
  }
}
