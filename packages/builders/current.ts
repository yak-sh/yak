// Current outputs are chosen takes of still-selected bindings. A pending
// replacement keeps playing the chosen take; history remains queryable.
//
// Each rule here is said twice: as SQL, and as a read over bundles for a graph
// kept in memory (@yaks/ram).

import type { Comp } from '@yaks/graph'
import type { Computed } from '@yaks/match'
import type { DerivedProp } from '@yaks/sql'
import {
  and,
  col,
  eq,
  exists,
  isNull,
  join,
  lit,
  ne,
  notNull,
  or,
  select,
  table,
} from '@yaks/sql/core'

/** Whether a take is current: chosen, answered by a call, and built from the
 * inputs its binding, still matching, has now. */
export let current = (build: Comp, built: Comp, chosen: boolean): boolean =>
  chosen && !build.stale && built.call != null &&
  built.inputs != null && built.inputs == build.inputs

/** `built.current` in memory. */
export let readCurrent: Computed[string] = (b, among) => {
  let built = b.built as Comp | undefined
  if (!built) return null
  let build = among.of(built.build as string)?.build as Comp | undefined
  return !!build && current(build, built, !!b.chosen)
}

/** `build.outdated` in memory. */
export let readOutdated: Computed[string] = (b, among) => {
  let build = b.build as Comp | undefined
  if (!build) return null
  let builder = among.of(build.builder as string)?.builder as Comp | undefined
  return !!builder &&
    (build.definition == null ||
      builder.definition != null && build.definition != builder.definition)
}

/** `built.current` as SQL, for @yaks/sqlite's derived-property registry. */
export let builtCurrent: DerivedProp = {
  tag: 'bool',
  expr: (owner) =>
    exists(select({
      cols: [lit(1)],
      from: table('built', 'u'),
      joins: [
        join(table('build', 'b'), eq(col('entity', 'b'), col('build', 'u'))),
      ],
      where: and(
        eq(col('entity', 'u'), owner),
        eq(col('inputs', 'u'), col('inputs', 'b')),
        notNull(col('call', 'u')),
        exists(select({
          cols: [lit(1)],
          from: table('chosen', 'ch'),
          where: eq(col('entity', 'ch'), owner),
        })),
        or(isNull(col('stale', 'b')), eq(col('stale', 'b'), lit(false))),
      ),
    })),
}

/** A definition edit is discoverable without invalidating current outputs. */
export let buildOutdated: DerivedProp = {
  tag: 'bool',
  expr: (owner) =>
    exists(select({
      cols: [lit(1)],
      from: table('build', 'b'),
      joins: [
        join(
          table('builder', 'd'),
          eq(col('entity', 'd'), col('builder', 'b')),
        ),
      ],
      where: and(
        eq(col('entity', 'b'), owner),
        or(
          isNull(col('definition', 'b')),
          ne(col('definition', 'b'), col('definition', 'd')),
        ),
      ),
    })),
}
