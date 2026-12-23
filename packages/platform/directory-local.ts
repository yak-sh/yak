// Use the directory's typed reads on a graph in this process, without a
// service binding or a serving copy. The caller owns and closes the graph.
import { ask } from '@yaks/api'
import { type Bundle, type Graph, signed } from '@yaks/graph'
import { directoryRows } from './directory.ts'
import type { Row } from './directory-row.ts'

/** The directory over a graph already composed with its vocabulary and rules. */
export let localDirectory = (
  graph: Graph,
): ReturnType<typeof directoryRows> => {
  // The local graph reads committed rows directly. There are no fenced copies
  // or published serving revisions to authorize against on this transport.
  let query = async (q: string) => {
    let url = new URL('http://directory/query')
    url.searchParams.set('q', q)
    return (await ask(graph, new Request(url))).json()
  }
  let rows = (found: Row[]) =>
    found.map((row) => ({ ...row, policy: { revision: 0 } }))
  return directoryRows({
    query: async (q) => rows(await query(q) as Row[]),
    batch: async (q) => (await query(q) as Row[][]).map(rows),
    count: async (q) => (await query(q) as { count: number }).count,
    apply: async (bundles, headers): Promise<Bundle[]> =>
      await graph.apply(
        signed(bundles, {
          by: headers['x-yak-person'],
          via: headers['x-yak-via'],
        }),
        { trusted: headers['x-yak-kernel'] == '1' },
      ),
  })
}
