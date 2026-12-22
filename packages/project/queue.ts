// `.order=queue`, from `@yaks/project/graph`: work in the order it should be
// taken up, as one @yaks/sql ORDER BY expression every read path consults.
//
// Work back from a snooze (`resurfaced`, @yaks/wake) comes before all of it,
// so what was set aside is seen again. Below that, two layers. A person or agent places some work by hand with
// `filed.rank` (lower first), and that work comes first, in rank order. The
// default order places everything else after it:
//
// 1. `filed.priority`, lower first; work with none comes after every priority.
// 2. Work that blocks open work (an open task `requires` it) before work that
//    does not.
// 3. The oldest first, so important work that has waited rises rather than
//    sinking under what was filed since.
//
// The layers are folded into one number, in bands far enough apart that a
// later key never crosses an earlier one: a rank sits below every default
// score, a priority step of 0.1 outweighs the blocking band, and the blocking
// band outweighs any creation day.

import {
  and,
  col,
  eq,
  exists,
  type Expr,
  type Extension,
  fn,
  iff,
  isNull,
  type Join,
  join,
  left,
  lit,
  notNull,
  op,
  select,
  type Site,
  sub,
} from '@yaks/sql'

/** The ranking `.order=` names. */
export let QUEUE = 'queue'

// Where a hand-set rank sits: below every default score.
let RANKED = -1e13
// Where work back from a snooze sits: below every rank.
let RETURNED = -1e14
// A priority step of 1, and the band blocking work is lifted by.
let PRIORITY = 1e9
let BLOCKING = 1e7
// The priority of work that has none: after every priority in use.
let UNPRIORITIZED = 1e3

let queue = (site: Site): Expr => {
  let v = site.vocab
  let joins: Join[] = []
  let read = (comp: string, alias: string) => {
    if (!v.comp(comp)) return () => lit(null)
    joins.push(
      left(site.from(comp, alias), eq(col('entity', alias), col('id', '__e'))),
    )
    return (prop: string) =>
      prop == 'entity' || v.prop(comp, prop) ? col(prop, alias) : lit(null)
  }
  let f = read('filed', '__f')
  let c = read('created', '__c')
  let rank = f('rank')
  let priority = fn('coalesce', f('priority'), lit(UNPRIORITIZED))
  let day = fn('coalesce', fn('julianday', c('at')), lit(0))
  let blocking = v.comp('edge') && v.comp('requires')
    ? blocks(site)
    : lit(false)
  let score = op(
    '+',
    op('*', priority, lit(PRIORITY)),
    iff(blocking, lit(0), lit(BLOCKING)),
    day,
  )
  let returned = read('resurfaced', '__r')('entity')
  let placed = iff(notNull(rank), op('+', lit(RANKED), rank), score)
  return sub(select({
    cols: [
      v.comp('resurfaced')
        ? iff(notNull(returned), op('+', lit(RETURNED), day), placed)
        : placed,
    ],
    from: site.from('entity', '__e'),
    joins,
    where: eq(col('id', '__e'), site.owner),
  }))
}

// Whether an open task requires this row: a `requires` edge arrives at it
// from something neither completed nor cancelled.
let blocks = (site: Site): Expr => {
  let v = site.vocab
  let settled = ['completed', 'cancelled'].filter((m) => v.comp(m))
  return exists(select({
    cols: [lit(1)],
    from: site.from('edge', '__g'),
    joins: [
      join(
        site.from('requires', '__q'),
        eq(col('entity', '__q'), col('entity', '__g')),
      ),
      ...settled.map((m) =>
        left(
          site.from(m, `__${m}`),
          eq(col('entity', `__${m}`), col('from', '__g')),
        )
      ),
    ],
    where: and(
      eq(col('to', '__g'), col('id', '__e')),
      ...settled.map((m) => isNull(col('entity', `__${m}`))),
    ),
  }))
}

/** The `.order=queue` compiler. It claims no clause: a ranking only orders
 * what the rest of the query selected. */
export let extend = (): Extension[] => [{
  name: 'project',
  compile: {},
  order: (value, site) => value == QUEUE ? queue(site) : null,
}]
