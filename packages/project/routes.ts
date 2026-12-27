// The routes facet, exported as `@yaks/project/routes`: what the graphs a
// board's hosts name hold of it, for the board's page to list beside this
// graph's rows. `board_read` (./tools.ts) asks them the same way.
//
// Asking a host can wake it (a yaks.app space's store starts on each read), so
// a host's answer is kept: views in the meantime, and views at once, ask it
// nothing more.
import type { Route } from '@yaks/api'
import { type Clock, system } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { sideBySide } from '@yaks/reach/side'
import { BOARD } from './comp.ts'
import { type Lending, others, ROWS } from './tools.ts'

/** What `GET /board/hosts?board=<eid>` answers: each host's rows in its own
 * order, the hosts that did not answer, and those holding more than shown. */
export type Hosted = { lists: Bundle[][]; silent: string[]; more: string[] }

// How long an answer stands, and how long before a host that failed is asked
// again.
let KEPT = 5 * 60_000
let FAILED = 60_000

export let routes = (
  host: Lending & {
    graph: Pick<Graph, 'get'>
    who?: (request: Request) => unknown
    clock?: Clock
  },
): Route[] => {
  let clock = host.clock ?? system
  let held = new Map<string, { until: number; rows: Promise<Bundle[]> }>()
  let kept = (key: string, ask: () => Promise<Bundle[]>) => {
    let had = held.get(key)
    if (had && had.until > clock.now()) return had.rows
    let entry = {
      until: Infinity,
      rows: ask().then((rows) => {
        entry.until = clock.now() + KEPT
        return rows
      }, (error) => {
        entry.until = clock.now() + FAILED
        host.report?.(error)
        throw error
      }),
    }
    held.set(key, entry)
    return entry.rows
  }
  return [{
    method: 'GET',
    path: '/board/hosts',
    handle: async (request) => {
      await host.who?.(request)
      let board = new URL(request.url).searchParams.get('board') ?? ''
      let [row] = await host.graph.get([board], [BOARD])
      let saved = row?.[BOARD] as Comp | undefined
      if (!saved) return new Response('no such board', { status: 404 })
      let asked = others(host, saved, ROWS)
      let silent: string[] = []
      let lists = await sideBySide(
        asked.map(({ at, key, rows }) => ({ at, rows: () => kept(key, rows) })),
        (_, at) => silent.push(at),
      )
      return Response.json(
        {
          lists: lists.map((rows) => rows.slice(0, ROWS)),
          silent,
          more: asked.filter((_, i) => lists[i].length > ROWS).map((a) => a.at),
        } satisfies Hosted,
      )
    },
  }]
}
