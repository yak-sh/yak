// `authorship.writers`, read in the store: each distinct writer its row's
// spans name, without the spans. A reader asking who wrote a row (the
// Operator's trust check, workers/yak/operator-heard.ts) needs only these,
// and the spans are one per field: 650 rows' were 2.9 MB, where their
// writers were four (bug bdf40021). `derived` reads them in SQL, `computed`
// in memory (@yaks/match), alike.
import type { Actor, Bundle } from '@yaks/graph'
import type { Computed } from '@yaks/match'
import {
  call,
  col,
  cross,
  type Derived,
  eq,
  type Expr,
  fn,
  lit,
  op,
  select,
  sub,
  table,
} from '@yaks/sql/core'

let at = (path: string) => fn('json_extract', col('value', 's'), lit(path))

// `group_concat` of the distinct `{by, via}` texts, set in brackets: the JSON
// array as text, whichever subtype an engine keeps through the aggregate.
let distinct = (owner: Expr) =>
  sub(select({
    cols: [op(
      '||',
      lit('['),
      fn(
        'coalesce',
        {
          t: 'fn',
          name: 'group_concat',
          args: [
            fn('json_object', lit('by'), at('$.by'), lit('via'), at('$.via')),
          ],
          distinct: true,
        },
        lit(''),
      ),
      lit(']'),
    )],
    from: table('authorship', 'a'),
    joins: [
      cross(call('json_each', [col('fields', 'a')], 'f')),
      cross(call('json_each', [col('value', 'f')], 's')),
    ],
    where: eq(col('entity', 'a'), owner),
  }))

/** The SQL read of `authorship.writers`, for a store that composes the
 * `@yaks/provenance/tracker`: asked for by name, never in a whole row's read.
 *
 * ```ts
 * import { writers } from '@yaks/provenance/writers'
 * import { equal } from '@yaks/testing'
 *
 * equal(writers['authorship.writers'].whole, false)
 * ```
 */
export let writers: Derived = {
  'authorship.writers': {
    tag: 'jsonb',
    stable: true,
    whole: false,
    expr: distinct,
  },
}

type Span = Actor & { from: number; to: number }

/** The same read for rows kept in memory: each distinct `{by, via}` the
 * row's spans name, absent ones `null` as SQL's `json_object` writes them.
 *
 * ```ts
 * import { computed } from '@yaks/provenance/writers'
 * import { equal } from '@yaks/testing'
 *
 * let span = { by: 'a', from: 0, to: 1 }
 * let row = { entity: { eid: 'x' }, authorship: { fields: { t: [span, span] } } }
 * equal(computed['authorship.writers'](row, {} as never), [{ by: 'a', via: null }])
 * equal(computed['authorship.writers']({ entity: { eid: 'y' } }, {} as never), null)
 * ```
 */
export let computed: Computed = {
  'authorship.writers': (row: Bundle) => {
    let fields = (row.authorship as { fields?: Record<string, Span[]> })
      ?.fields
    if (!fields) return null
    let seen = new Map<string, { by: string | null; via: string | null }>()
    for (let { by = null, via = null } of Object.values(fields).flat()) {
      seen.set(JSON.stringify([by, via]), { by, via })
    }
    return [...seen.values()]
  },
}
