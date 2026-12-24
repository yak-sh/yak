/**
 * A site search's read of one space's Operator store, asked through its
 * `/query` (yaks.app's operator-api.ts): `operatorSearch{space, q}`, answered
 * with one row holding where each match opens (./operator-jump.ts). It is one
 * line, not the reads it is made of, since those are several ranked ones and
 * an ownership check for each conversation found. A viewer of the space may
 * ask it, and nothing else there.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { and, eq, parse, stringify } from '@yaks/query/core'
import type { Destination } from '@yaks/ux/jump'

/** What a search asks: the space, and the person's words. */
export type Searching = { space: string; q: string }

const HEAD = '.operatorSearch.space='

/** The line of a search.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * for (let q of ['pink paper', 'a&b, "c"', '1..9', 'x; .task', '$t', '>3']) {
 *   equal(searchAsked(operatorSearch({ space: 's1', q })), { space: 's1', q })
 * }
 * equal(searchAsked('.task'), undefined)
 * equal(searchAsked('.operatorSearch.space=s1&.task'), undefined)
 * ```
 */
export let operatorSearch = ({ space, q }: Searching): string =>
  stringify(and(eq('operatorSearch.space', space), eq('operatorSearch.q', q)))

/** What an `operatorSearch` line asks, or undefined for any other line. */
export let searchAsked = (text: string): Searching | undefined => {
  if (!text.startsWith(HEAD)) return undefined
  let [space, q, ...rest] = parse(text).clauses.map((c) =>
    c.kind == 'pred' && c.op == '=' && c.path[0] == 'operatorSearch'
      ? (c.value as { raw?: string } | null)?.raw
      : undefined
  )
  if (space == null || q == null || rest.length) return undefined
  let asked = { space, q }
  return operatorSearch(asked) == text ? asked : undefined
}

/** The row a search is answered with. */
export let searchRow = (asked: Searching, found: Destination[]): Bundle => ({
  entity: { eid: derivedEid(operatorSearch(asked)) },
  operatorSearch: { ...asked, found },
})

/** Where the matches open, off that row. */
export let foundOf = (rows: Bundle[]): Destination[] =>
  (rows.find((r) => r.operatorSearch)?.operatorSearch as
    | { found: Destination[] }
    | undefined)?.found ?? []
