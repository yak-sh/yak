// What a build cost, in dollars, read and never stored. A build asks its tool
// through a fresh call each time its key changes, so its spend is every call
// whose source it is: the `cost` a code tool's answer carried onto its call,
// and the entries of the session the model tool opened for it
// (`session.source`), which record what each request cost (@yaks/session).
//
// The sum walks every entry of those sessions, thousands for one build, so a
// whole read of `build` leaves it out, as `session.cost` is left out of a
// session's: `.fields=build.cost` asks for it. A listing of an app's 17 builds
// read 119,401 rows to give each its cost (bug 10bd02a0).

import type { Comp } from '@yaks/graph'
import type { Computed } from '@yaks/match'
import type { DerivedProp } from '@yaks/sql'
import {
  among,
  col,
  eq,
  fn,
  join,
  select,
  sub,
  table,
  unionAll,
} from '@yaks/sql/core'

/** `build.cost` as SQL, for @yaks/sqlite's derived-property registry, read
 * only where a query names it. */
export let buildCost: DerivedProp = {
  tag: 'number',
  expr: (owner) => {
    let calls = {
      from: table('call', 'c'),
      where: eq(col('source', 'c'), owner),
    }
    return sub(select({
      cols: [fn('sum', col('dollars', 'k'))],
      from: table('cost', 'k'),
      where: among(
        col('entity', 'k'),
        unionAll(
          select({ cols: [col('entity', 'c')], ...calls }),
          select({
            cols: [col('entity', 'e')],
            ...calls,
            joins: [
              join(
                table('session', 's'),
                eq(col('source', 's'), col('entity', 'c')),
              ),
              join(
                table('entry', 'e'),
                eq(col('session', 'e'), col('entity', 's')),
              ),
            ],
          }),
        ),
      ),
    }))
  },
}

/** `build.cost` in memory (@yaks/ram): the same sum, over bundles. */
export let readCost: Computed[string] = (b, among) => {
  if (!b.build) return null
  let pointing = (comp: string, prop: string, eid: string) =>
    among.keyed
      ? [...among.keyed(comp, prop, eid).values()]
      : among.list.filter((x) => (x[comp] as Comp | undefined)?.[prop] === eid)
  let spenders = pointing('call', 'source', b.entity.eid).flatMap((call) => [
    call,
    ...pointing('session', 'source', call.entity.eid).flatMap((s) =>
      pointing('entry', 'session', s.entity.eid)
    ),
  ])
  let spent = [...new Set(spenders)].flatMap((x) => {
    let dollars = (x.cost as Comp | undefined)?.dollars
    return typeof dollars == 'number' ? [dollars] : []
  })
  return spent.length ? spent.reduce((sum, n) => sum + n) : null
}
