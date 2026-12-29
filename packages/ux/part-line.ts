/**
 * The query line a reply's part asks (./Part.ts), with no kit behind it, so a
 * server reading what a part shows before it draws asks the same line the
 * page does.
 *
 * @module
 */
import { entire } from '@yaks/client/named'
import { parse } from '@yaks/id'
import type { Part } from '@yaks/markdown'
import { orderOf, parse as asked, windowOf } from '@yaks/query/core'

/** The query for one entity. A person's id (`T-9`) is asked as the number and
 * letter it stores, which a page's graph can match. */
export let one = (id: string): string => {
  let said = parse(id)
  return said?.prefix
    ? `.entity.num=${said.num}&.entity.prefix=${said.prefix}&*`
    : `.entity.eid=${id}&*`
}

/** How many rows a part lists when its query names no limit of its own. */
export let MOST = 20

/** The line a query's part asks: its newest MOST rows where it says neither
 * how many nor in what order, so a broad query never lists all it matches. */
export let bounded = (
  query: string,
  dated: boolean,
): { query: string; most?: number } => {
  try {
    let q = asked(query)
    if (windowOf(q).limit != null) return { query }
    return {
      query: [
        query,
        dated && !orderOf(q) && '.order=-created.at',
        `.limit=${MOST}`,
      ].filter(Boolean).join('&'),
      most: MOST,
    }
  } catch {
    return { query }
  }
}

/** The line a part asks of the store its page reads: one entity, or a
 * query's rows whole; nothing for an unstored bundle. `dated` says the store
 * stamps when a row was made. */
export let partAsks = (part: Part, dated: boolean): string | undefined =>
  'id' in part
    ? one(part.id)
    : 'query' in part
    ? entire(bounded(part.query, dated).query)
    : undefined
