// The inspector's one-entity snapshot read. This route never puts historical
// rows into the page's live query cache.
import { type Authenticate, json, published, type Route } from '@yaks/api'
import type { Graph } from '@yaks/graph'
import type { Statements } from '@yaks/sql'
import { readPast } from './past.ts'

/** The historical version read offered by a host that keeps the journal. */
export let routes = (host: {
  graph: Graph
  storage: { statements?: Statements }
  who?: Authenticate
}): Route[] => [{
  method: 'GET',
  path: '/web/past',
  handle: async (request) => {
    let person = (await host.who?.(request))?.by ?? null
    let q = new URL(request.url).searchParams
    let answer = await readPast(
      host.graph,
      host.storage.statements,
      q.get('id') ?? '',
      q.get('at') ?? undefined,
      { person, signal: request.signal, keyed: true },
    )
    let response = json(
      answer.state == 'kept'
        ? { ...answer, tx: published(host.graph.vocab, [answer.tx])[0] }
        : answer,
    )
    response.headers.set('cache-control', 'private, no-store')
    return response
  },
}]
