// A reverse read narrowed to the references that can answer it. What points at
// any of these entities is asked as one alternative for each reference
// property, each listing every target (@yaks/graph `pointing`), so its
// statement seeks each index once per target: the platform's hourly sweep of
// 500 refusals read over 100,000 rows to find nothing (bug 1e89a330).
//
// Almost none of those references name any of the targets. Entities deleted
// together were mostly made together, so their integer ids sit close, and an
// index is asked in one seek what it holds between the lowest and the highest.
// Each alternative then lists only the targets its reference names, and one
// that names none is left out. An entry looked at costs about what a seek
// does, so a look stops at a small share of the targets (`LOOK`) and leaves an
// alternative whose index holds more than that whole: such a reference still
// costs a seek a target, and the look adds little to it.

import type { And, Clause, Pred } from '@yaks/query'
import { list } from '@yaks/query'
import {
  and as both,
  ARMS,
  as,
  type BindOpts,
  col,
  cut,
  type Driver,
  field,
  from,
  ge,
  le,
  lit,
  literals,
  seek,
  select,
  star,
  table,
  unionAllWithin,
  val,
  VARIABLES,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'

/** A stored reference property: its component and its name. */
export type Arm = [comp: string, prop: string]

type Ids = Record<string, number | null>

/** The seeks a read makes, its references times their targets, before a look
 * at the indexes is worth its own statement. */
export let WIDE = 1_000

// The share of the targets a look at one index reads at most: one in this many.
let LOOK = 8

// The parameters one reference's look binds: the range's ends and the limit.
let BINDS = 3

let flat = (c: Clause): Clause[] =>
  c.kind == 'or' ? c.clauses.flatMap(flat) : [c]

// What each reference's index holds between `lo` and `hi`, `most` entries at
// most, by the reference's place in `arms`.
let between = (
  driver: Driver,
  arms: { arm: Arm; index: string }[],
  lo: number,
  hi: number,
  most: number,
): number[][] => {
  let held: number[][] = arms.map(() => [])
  let looks = arms.map(({ arm: [comp, prop], index }, i) => {
    let to = col(field(prop), comp)
    return select({
      cols: [star()],
      from: from(
        select({
          cols: [as(lit(i), 'i'), as(to, 'id')],
          from: table(comp, undefined, index),
          where: both(ge(to, val(lo)), le(to, val(hi))),
          limit: val(most),
        }),
        `__look${i}`,
      ),
    })
  })
  for (let group of cut(looks, Math.floor(VARIABLES / BINDS))) {
    for (let r of driver.query(unionAllWithin(group, driver.arms ?? ARMS))) {
      held[Number(r.i)].push(Number(r.id))
    }
  }
  return held
}

/** `query` with each disjunction of reference comparisons listing only the
 * targets its references name, and the ids of the targets left; undefined
 * where it is read as it stands. `compares` says which stored reference a
 * clause compares, and `ids` what its targets resolved to. */
export let narrowed = (
  driver: Driver,
  vocab: Vocab,
  query: And,
  ids: Ids,
  opts: Pick<BindOpts, 'absent' | 'missingIndexes' | 'derived'>,
  compares: (c: Clause) => Arm | undefined,
): { query: And; references: Ids } | undefined => {
  let absent = new Set(opts.absent), unindexed = new Set(opts.missingIndexes)
  // The index that answers for a clause, where the file holds one.
  let look = (c: Clause) => {
    let arm = c.kind == 'pred' && !c.not ? compares(c) : undefined
    // The spine's own reference is no component table's, and stays whole.
    if (
      !arm || arm[0] == 'entity' || absent.has(arm[0]) ||
      opts.derived?.[arm.join('.')]
    ) return
    let index = seek(vocab, ...arm)
    return index && !unindexed.has(index)
      ? { c: c as Pred, arm, index, named: literals((c as Pred).value)! }
      : undefined
  }
  let looks = query.clauses.flatMap((c) =>
    c.kind == 'or' ? flat(c).flatMap((c) => look(c) ?? []) : []
  )
  if (looks.reduce((n, l) => n + l.named.length, 0) < WIDE) return
  let targets = [...new Set(looks.flatMap((l) => l.named))]
  let known = targets.flatMap((eid) => ids[eid] ?? [])
  if (!known.length) return
  let lo = known.reduce((a, b) => Math.min(a, b))
  let hi = known.reduce((a, b) => Math.max(a, b))
  let most = Math.ceil(known.length / LOOK)
  let held = between(driver, looks, lo, hi, most)
  let kept = new Map<Clause, Clause | undefined>(
    looks.map(({ c, named }, i) => {
      if (held[i].length >= most) return [c, c]
      let has = new Set(held[i])
      let hits = named.filter((eid) => ids[eid] != null && has.has(ids[eid]!))
      return [c, hits.length ? { ...c, value: list(...hits) } : undefined]
    }),
  )
  let clauses = query.clauses.map((c): Clause => {
    if (c.kind != 'or') return c
    let arms = flat(c)
    let left = arms.flatMap((a) => kept.has(a) ? kept.get(a) ?? [] : [a])
    if (left.length) return { ...c, clauses: left }
    // Nothing is named: one reference compared with one target says so.
    let one = arms[0] as Pred
    return {
      ...c,
      clauses: [{ ...one, value: list(literals(one.value)![0]) }],
    }
  })
  // Only the operands still named: a statement is kept by what it is given.
  let used = new Set<string>()
  let visit = (c: Clause): void => {
    if (c.kind == 'and' || c.kind == 'or') return c.clauses.forEach(visit)
    if (compares(c)) literals((c as Pred).value)!.forEach((e) => used.add(e))
  }
  clauses.forEach(visit)
  return {
    query: { ...query, clauses },
    references: Object.fromEntries([...used].map((eid) => [eid, ids[eid]])),
  }
}
