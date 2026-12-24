// The transitive walk compiled: `.requires[<=3]->T-42` becomes one recursive
// CTE, seeded at the target entity and stepped backward along the reference, so
// every step is an index seek on the step relation's own endpoint column rather
// than a scan. The default union deduplicates on id alone, so cycles terminate
// and a node reachable by two paths of different lengths is never expanded
// twice. The valve: the recursion holds only the entities something leads to,
// the ones a walk can go on from, and stops at the nearest WALK_LIMIT of them,
// the seed included. The answer is everything one hop from those. An entity
// nothing leads to is not counted, so a project's list keeps every task however
// many are filed. Only an explicit depth cap in the query adds a depth column;
// its arithmetic then bounds the recursion. A `[cut]` walk holds one entity more
// than the valve allows and answers the seed when it got that many: the walk
// without the bracket left something out.
//
// The only difference between the two kinds of walk is the step: the relation
// of `"from"`/`"to"` integer id pairs that one hop follows. For an edge-typed
// walk the step is the edge table narrowed to one edge type, which @yaks/edge
// supplies as an extension; for a reference walk it is a component's reference
// column beside its owner column, which bind.ts supplies. Both end up here, so
// the CTE is written once.
//
//   ->  the candidate reaches the target: seed the target, follow `to` → `from`
//   <-  the target reaches the candidate: seed the target, follow `from` → `to`

import { type Walk, WALK_LIMIT } from '@yaks/query/core'
import {
  among,
  col,
  type Expr,
  type Frag,
  from,
  type Query,
  raw,
  select,
} from './ast.ts'
import type { Vocab } from '@yaks/vocab'
import { render } from './render.ts'
import { identity } from './ident.ts'

// The seed: the target's row in the entity table, named by eid or by a
// human-readable id (`T-42` is the entity holding 42 in the T series, a bare
// `42` any holding it — @yaks/id), so one syntax serves both.
let seed = (target: string): Frag => {
  let id = identity('eid', target)
  if (!id) return { sql: '"eid" = ?', params: [target] }
  let arms = [
    ...id.eids.map((eid): Frag => ({ sql: '"eid" = ?', params: [eid] })),
    ...id.numbered.map(({ num, prefix }): Frag =>
      prefix
        ? { sql: '("num" = ? and "prefix" = ?)', params: [num, prefix] }
        : { sql: '"num" = ?', params: [num] }
    ),
  ]
  return {
    sql: arms.map((a) => a.sql).join(' or '),
    params: arms.flatMap((a) => a.params),
  }
}

// The set of reachable entities as a relation of one `id` column, with the
// seed resolved, cycles handled, the explicit hop cap and the default valve.
// `step` projects `"from"`/`"to"` integer owner ids.
let reached = (c: Walk, step: Frag): Frag => {
  let [here, there] = c.dir == '->' ? ['to', 'from'] : ['from', 'to']
  let s = seed(c.target)
  let bounded = c.depth != null
  // One hop from what the walk holds, as `"d"`. The `cross join` keeps the walk
  // the outer loop, so each hop is a seek and never a scan of the whole step.
  let hop = ` from "__walk" cross join (${step.sql}) as "d"` +
    ` on "d"."${here}" = "__walk"."id"`
  let goesOn = `exists (select 1 from (${step.sql}) as "n"` +
    ` where "n"."${here}" = "d"."${there}")`
  if (c.cut) {
    return {
      sql: `with recursive "__walk"("id") as (` +
        ` select "id" from "entity" where ${s.sql}` +
        ` union select "d"."${there}"${hop}` +
        ` where ${goesOn} limit ${WALK_LIMIT + 1})` +
        ` select "id" from "entity" where (${s.sql})` +
        ` and (select count(*) from "__walk") > ${WALK_LIMIT}`,
      params: [...s.params, ...step.params, ...step.params, ...s.params],
    }
  }
  return {
    sql: `with recursive "__walk"("id"${bounded ? ', "depth"' : ''}) as (` +
      ` select "id"${bounded ? ', 0' : ''} from "entity" where ${s.sql}` +
      ` union select "d"."${there}"${bounded ? ', "__walk"."depth" + 1' : ''}` +
      hop +
      (bounded
        ? ` where "__walk"."depth" < ?) select "id" from "__walk"` +
          ` where "depth" > 0`
        : ` where ${goesOn} limit ${WALK_LIMIT}) select "d"."${there}" as "id"` +
          hop +
          ` where "d"."${there}" != (select "id" from "entity" where ${s.sql})`),
    params: bounded ? [...s.params, ...step.params, c.depth!] : [
      ...s.params,
      ...step.params,
      ...step.params,
      ...step.params,
      ...s.params,
    ],
  }
}

/**
 * A walk as a condition on `owner`, the candidate row's integer id: it holds
 * for the rows `step` reaches from the walk's target. `step` selects one hop
 * as `"from"` and `"to"` integer ids — the edge table narrowed to one
 * relation, or a component's owner beside its reference column. `v` is the
 * vocabulary they are stored by (./render.ts).
 *
 * The condition is a membership test of the reached ids, the shape an owner
 * selection has, so the compiler can drive from the few rows a walk reaches
 * rather than test each row of a scan: as an alternative tested row by row,
 * `(.entity.eid=A&.app)|(.space&.app.space[<=1]<-A)` read every space in the
 * directory to find the one app A's space (bug 73244693).
 */
export let walk = (owner: Expr, c: Walk, step: Query, v?: Vocab): Expr => {
  let rows = reached(c, render(step, undefined, undefined, v))
  return among(
    owner,
    select({
      cols: [col('id', '__walked')],
      from: from(raw(rows.sql, rows.params), '__walked'),
    }),
  )
}
