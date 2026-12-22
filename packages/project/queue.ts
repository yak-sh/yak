// `.order=queue` and `.order=quiet`, from `@yaks/project/graph`: work in the
// order it should be taken up, and what matters that was left alone, each as
// one @yaks/sql ORDER BY expression every read path consults.
//
// Finished and cancelled work comes after all open work, newest first. Work
// back from a snooze (`resurfaced`, @yaks/wake) comes before all open work,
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
//
// `.order=quiet` answers the other question: what still matters that nobody has
// touched? An agent sees what it did lately, so work left alone drops out of
// sight and stays alone. Work back from a snooze comes first, as above, and
// then the longest quiet: work was last touched at the newest of its own last
// write, the newest comment on it, and the last write to anything it
// `requires` (a milestone whose steps are moving is not quiet). Importance is a
// head start on that age: each priority step counts as 30 days of quiet, and so
// does serving a goal (a `satisfies` edge leaves it). Tiers would let the top
// one stand in the way of all the others for good; a head start lets everything
// rise in time.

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

/** The rankings `.order=` names. */
export let QUEUE = 'queue'
export let QUIET = 'quiet'

// Where a hand-set rank sits: below every default score.
let RANKED = -1e13
// Where work back from a snooze sits: below every rank.
let RETURNED = -1e14
// Where settled work sits: after everything open.
let SETTLED = 1e14
// The marks that settle work.
let MARKS = ['completed', 'cancelled']
// A priority step of 1, and the band blocking work is lifted by.
let PRIORITY = 1e9
let BLOCKING = 1e7
// In the quiet ranking, the days of quiet a priority step or a goal is worth,
// and the priority work with none is taken for.
let HEAD_START = 30
let UNRATED = 3
// The priority of work that has none: after every priority in use.
let UNPRIORITIZED = 1e3

// The row's own columns: each component left-joined to it, null where the
// vocabulary has no such component or property.
let own = (site: Site) => {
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
  let row = (cols: Expr) =>
    sub(select({
      cols: [cols],
      from: site.from('entity', '__e'),
      joins,
      where: eq(col('id', '__e'), site.owner),
    }))
  return { read, row }
}

// Work back from a snooze before the score a ranking gives it.
let returning = (site: Site, row: ReturnType<typeof own>, then: Expr) => {
  let c = row.read('created', '__rc')
  let r = row.read('resurfaced', '__r')('entity')
  if (!site.vocab.comp('resurfaced')) return then
  let day = fn('coalesce', fn('julianday', c('at')), lit(0))
  return iff(notNull(r), op('+', lit(RETURNED), day), then)
}

let queue = (site: Site): Expr => {
  let v = site.vocab
  let row = own(site)
  let rank = row.read('filed', '__fr')('rank')
  let day = fn(
    'coalesce',
    fn('julianday', row.read('created', '__c')('at')),
    lit(0),
  )
  let blocking = v.comp('edge') && v.comp('requires')
    ? blocks(site)
    : lit(false)
  let priority = fn(
    'coalesce',
    row.read('filed', '__f')('priority'),
    lit(UNPRIORITIZED),
  )
  let score = op(
    '+',
    op('*', priority, lit(PRIORITY)),
    iff(blocking, lit(0), lit(BLOCKING)),
    day,
  )
  let ranked = iff(notNull(rank), op('+', lit(RANKED), rank), score)
  let placed = MARKS.reduce((rest, mark) => {
    if (!v.comp(mark)) return rest
    let done = row.read(mark, `__q${mark}`)('entity')
    return iff(notNull(done), op('-', lit(SETTLED), day), rest)
  }, returning(site, row, ranked))
  return row.row(placed)
}

let quiet = (site: Site): Expr => {
  let v = site.vocab
  let row = own(site)
  let c = row.read('created', '__c')
  let u = row.read('updated', '__u')
  let serving = v.comp('edge') && v.comp('satisfies')
    ? serves(site)
    : lit(false)
  let written = fn('julianday', fn('coalesce', u('at'), c('at')))
  // SQLite's two-or-more-argument max is null if any argument is.
  let touched = [
    written,
    ...v.comp('comment') ? [said(site)] : [],
    ...v.comp('edge') && v.comp('requires') && v.comp('updated')
      ? [moved(site)]
      : [],
  ].map((at) => fn('coalesce', at, lit(0)))
  let last = touched.length > 1 ? fn('max', ...touched) : touched[0]
  let priority = fn(
    'coalesce',
    row.read('filed', '__f')('priority'),
    lit(UNRATED),
  )
  // The day it was last touched, moved earlier by what it is worth.
  let score = op(
    '-',
    op('+', last, op('*', priority, lit(HEAD_START))),
    iff(serving, lit(HEAD_START), lit(0)),
  )
  return row.row(returning(site, row, score))
}

// Whether this row serves a goal: a `satisfies` edge leaves it.
let serves = (site: Site): Expr =>
  exists(select({
    cols: [lit(1)],
    from: site.from('edge', '__s'),
    joins: [
      join(
        site.from('satisfies', '__sq'),
        eq(col('entity', '__sq'), col('entity', '__s')),
      ),
    ],
    where: eq(col('from', '__s'), col('id', '__e')),
  }))

// The day of the newest comment on this row.
let said = (site: Site): Expr =>
  sub(select({
    cols: [fn('max', fn('julianday', col('at', '__mc')))],
    from: site.from('comment', '__m'),
    joins: [
      join(
        site.from('created', '__mc'),
        eq(col('entity', '__mc'), col('entity', '__m')),
      ),
    ],
    where: eq(col('target', '__m'), col('id', '__e')),
  }))

// The day of the last write to anything this row requires.
let moved = (site: Site): Expr =>
  sub(select({
    cols: [fn('max', fn('julianday', col('at', '__du')))],
    from: site.from('edge', '__d'),
    joins: [
      join(
        site.from('requires', '__dq'),
        eq(col('entity', '__dq'), col('entity', '__d')),
      ),
      join(
        site.from('updated', '__du'),
        eq(col('entity', '__du'), col('to', '__d')),
      ),
    ],
    where: eq(col('from', '__d'), col('id', '__e')),
  }))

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

let rankings = new Map([[QUEUE, queue], [QUIET, quiet]])

/** The `.order=queue` and `.order=quiet` compiler. It claims no clause: a
 * ranking only orders what the rest of the query selected. */
export let extend = (): Extension[] => [{
  name: 'project',
  compile: {},
  order: (value, site) => rankings.get(value)?.(site) ?? null,
}]
