// The routes facet: a graph's kept results, kept and read for whoever the host
// says is asking (`Host.who`). They run beside the data, since a result can be
// larger than its reader wants sent: a query answers only what it picks.
import type { Route } from '@yaks/api/routed'
import { refuse } from '@yaks/api/refuse'
import type { Authenticate } from '@yaks/api'
import type { Graph } from '@yaks/graph'
import { rejected } from '@yaks/tools/arguments'
import { holdsResult, keepResult, readResult } from './kept-result.ts'

/** What this facet reads off the host it is composed into. */
export type Hosting = { graph: Graph; who: Authenticate }

type Asked = { id?: unknown; query?: unknown; value?: unknown; source?: string }
type Answer = (g: Graph, asked: Asked, reader: string) => Promise<unknown>

let answers: Record<string, Answer> = {
  keep: (g, { value, source }, reader) =>
    keepResult(
      g,
      value,
      { entity: { eid: source ?? crypto.randomUUID() } },
      reader,
    ),
  has: (g, { id }, reader) => holdsResult(g, String(id), reader),
  read: (g, { id }, reader) => readResult(g, String(id), reader),
  query: async (g, { id, query }, reader) => {
    let { queryResult } = await import('./result-query.ts')
    return queryResult(g, String(id), String(query), reader)
  },
}

/** `POST /result/keep`, `/result/has`, `/result/read` and `/result/query`,
 * each a JSON object of arguments answered as JSON. */
export let routes = (host: Hosting): Route[] =>
  Object.entries(answers).map(([name, answer]) => ({
    method: 'POST',
    path: `/result/${name}`,
    handle: async (request) => {
      try {
        let reader = (await host.who(request))?.by
        if (!reader) throw rejected(403, 'A kept result is read by a person.')
        return Response.json(
          await answer(host.graph, await request.json(), reader),
        )
      } catch (error) {
        return refuse(error, request)
      }
    },
  }))
