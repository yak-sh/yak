// Use the directory's typed reads on a graph in this process, without a
// service binding or a serving copy. The caller owns and closes the graph.
import { answers, type Bundle, type Graph, reduced, signed } from '@yaks/graph'
import { batch } from '@yaks/query'
import { directoryRows } from './directory.ts'
import type { Row } from './directory-row.ts'

/** The directory over a graph already composed with its vocabulary and rules. */
export let localDirectory = (
  graph: Graph,
): ReturnType<typeof directoryRows> => {
  // The local graph reads committed rows directly. There are no fenced copies
  // or published serving revisions to authorize against on this transport.
  let rows = (found: Bundle[]) =>
    found.map((row) => ({ ...row as Row, policy: { revision: 0 } }))
  return directoryRows({
    query: async (q) => rows(await graph.read(q)),
    batch: async (q) =>
      (await answers(graph, batch(q))).map((answer) => {
        if (!Array.isArray(answer)) {
          throw new Error('A directory batch must select rows')
        }
        return rows(answer)
      }),
    count: async (q) => {
      let [asked] = batch(q)
      return (reduced('count', await graph.rows(asked)) as { count: number })
        .count
    },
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
