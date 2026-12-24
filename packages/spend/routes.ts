// The accounts as they stand now, for the Spend page: computed on the server,
// where the router's own functions run (./now.ts). Reads only.
import type { Route } from '@yaks/api'
import type { Graph } from '@yaks/graph'
import { planned } from './now.ts'

export let routes = (host: { graph: Graph }): Route[] => [{
  method: 'GET',
  path: '/spend/now',
  handle: async () => Response.json(await planned(host.graph) ?? null),
}]
