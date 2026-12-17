// Count retained changes by component on the index on `component`, a walk of
// short statements rather than one scan: each finds the next component by a
// seek, or counts at most `STEP` of one component's changes after the last it
// counted. A journal of tens of millions of changes is a gigabyte of index,
// which one `group by` read for eleven seconds on the box, holding a read lane
// the whole time (bug eb1f476d). Walked, every statement reads a few
// megabytes, and the reads others ask run between them.
import {
  and,
  as,
  col,
  eq,
  fn,
  from,
  gt,
  lit,
  type Row,
  select,
  type Stmt,
  table,
  val,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { names } from './names.ts'

/** The most changes one statement of the walk counts. */
export let STEP = 100_000

// The component after `past`, in the index's order, or the first.
let next = (past?: string): Stmt =>
  select({
    cols: [as(col('component'), 'c')],
    from: table('journal_change'),
    where: past == undefined ? undefined : gt(col('component'), val(past)),
    order: [col('component')],
    limit: lit(1),
  })

// How many of the next `step` changes of `comp` after the id `past` there
// are, and the last of them: a seek and a range of the index, whose entries
// end in the change's id.
let chunk = (comp: string, past: number, step: number): Stmt =>
  select({
    cols: [as(fn('count', lit('*')), 'n'), as(fn('max', col('id')), 'last')],
    from: from(
      select({
        cols: [col('id')],
        from: table('journal_change'),
        where: and(eq(col('component'), val(comp)), gt(col('id'), val(past))),
        order: [col('id')],
        limit: lit(step),
      }),
      'k',
    ),
  })

/**
 * The walk: the statements it asks, each given the rows that answer it, and
 * the counts by component as recorded, `{ c, n }` rows for {@link heldRows}.
 */
export function* counting(
  step: number = STEP,
): Generator<Stmt, Row[], Row[]> {
  let counts: Row[] = []
  let comp: string | undefined
  for (;;) {
    let [found] = yield next(comp)
    if (found?.c == null) return counts
    comp = String(found.c)
    let held = { c: comp, n: 0 }
    counts.push(held)
    for (let past = 0;;) {
      let [r] = yield chunk(comp, past, step)
      let n = Number(r?.n ?? 0)
      held.n += n
      if (n < step) break
      past = Number(r.last)
    }
  }
}

/** The counts by each component's label, where rows recorded it by label or
 * by identity (./names.ts). */
export let heldRows = (rows: Row[], vocab: Vocab): Record<string, number> => {
  let { compLabel } = names(vocab)
  let held: Record<string, number> = {}
  for (let r of rows) {
    let comp = compLabel(String(r.c))
    held[comp] = (held[comp] ?? 0) + Number(r.n ?? 0)
  }
  return held
}

/** The changes held per component, walked over a connection that answers at
 * once. */
export let heldNow = (
  rows: (s: Stmt) => Row[],
  vocab: Vocab,
  step?: number,
): Record<string, number> => {
  let walk = counting(step)
  let at = walk.next()
  while (!at.done) at = walk.next(rows(at.value))
  return heldRows(at.value, vocab)
}

/** The changes held per component, walked over a reader that answers later:
 * each statement is a read of its own. */
export let heldBy = async (
  read: (s: Stmt) => Row[] | Promise<Row[]>,
  vocab: Vocab,
  step?: number,
): Promise<Record<string, number>> => {
  let walk = counting(step)
  let at = walk.next()
  while (!at.done) at = walk.next(await read(at.value))
  return heldRows(at.value, vocab)
}
