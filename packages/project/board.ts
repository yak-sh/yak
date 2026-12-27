// A board read beside other graphs: what its `hosts` name, and the one order
// their lists are merged in. Pure, so any host asks them however it can, and a
// page merges them the same way.
import type { Bundle, Comp } from '@yaks/graph'
import { parse } from '@yaks/query'

/** Another graph a board is read on (`board{hosts}`). */
export type BoardHost = {
  /** its host name or origin, asked through its `/mcp` door */
  host: string
  /** the account to ask as */
  as?: string
  /** what it is asked, where that differs from the board's own query */
  query?: string
  /** what else its `task_list` is given, such as yaks.app's `space` */
  args?: Record<string, unknown>
}

/** Where a host's rows are said to live: the host, and the space asked. */
export let homeName = ({ host, args }: BoardHost): string =>
  typeof args?.space == 'string' ? `${host}/${args.space}` : host

// The part of the queue's order (./queue.ts) a row carries with it: a hand-set
// rank first, then priority, then the oldest.
let place = (b: Bundle): [number, number, string] => {
  let filed = b.filed as Comp | undefined
  let number = (v: unknown) => typeof v == 'number' ? v : Infinity
  return [
    number(filed?.rank),
    number(filed?.priority),
    String((b.created as Comp | undefined)?.at ?? '9'),
  ]
}

let before = (a: Bundle, b: Bundle): boolean => {
  let x = place(a), y = place(b)
  let i = x.findIndex((v, n) => v !== y[n])
  return i >= 0 && x[i] < y[i]
}

/** Lists each already in its own graph's queue order, as one list in that
 * order. Each list keeps its order, which knows what blocks what there.
 *
 * ```ts
 * import { queued } from '@yaks/project/board'
 * import { equal } from '@yaks/testing'
 *
 * let row = (eid: string, priority?: number, rank?: number) => ({
 *   entity: { eid },
 *   filed: { priority, rank },
 * })
 * let merged = queued([
 *   [row('a', 1), row('c')],
 *   [row('r', 3, 1), row('b', 2)],
 * ])
 * equal(merged.map((b) => b.entity.eid), ['r', 'a', 'b', 'c'])
 * ```
 */
export let queued = (lists: Bundle[][]): Bundle[] => {
  let at = lists.map(() => 0)
  let out: Bundle[] = []
  for (;;) {
    let next = -1
    lists.forEach((list, i) => {
      if (at[i] >= list.length) return
      if (next < 0 || before(list[at[i]], lists[next][at[next]])) next = i
    })
    if (next < 0) return out
    out.push(lists[next][at[next]++])
  }
}

/** A board's lists, one per graph, as `board_read` and the board's page list
 * them: merged by the queue's order where the query asks for it, else one graph
 * after another.
 *
 * ```ts
 * import { merged } from '@yaks/project/board'
 * import { equal } from '@yaks/testing'
 *
 * let row = (eid: string, priority: number) => ({
 *   entity: { eid },
 *   filed: { priority },
 * })
 * let lists = [[row('a', 2)], [row('r', 1)]]
 * let ids = (query: string) => merged(query, lists).map((b) => b.entity.eid)
 * equal(ids('.task&.order=queue'), ['r', 'a'])
 * equal(ids('.task'), ['a', 'r'])
 * ```
 */
export let merged = (query: string, lists: Bundle[][]): Bundle[] =>
  parse(query).clauses.some((c) => c.kind == 'order' && c.value == 'queue')
    ? queued(lists)
    : lists.flat()
