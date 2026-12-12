import type { Route } from '@yaks/api'
import type { Comp, Graph } from '@yaks/graph'

/** The path the machine opens to the app through the tunnel. */
export let WORK = '/bot/work'

// The machine end of bot.yak.sh. Even doc.title can contain a customer's
// name or words. Read only the reviewed title and keep the graph's own
// identifiers, stamps and completion times on this side of the tunnel.
export let routes = ({ graph }: { graph: Pick<Graph, 'read'> }): Route[] => [{
  method: 'GET',
  path: WORK,
  handle: async () => {
    let rows = await graph.read(
      '.public_work&.task.status=done&.order=-completed.at&.limit=60&.fields=public_work.operator,public_work.title',
    )
    return Response.json(
      rows.flatMap((row) => {
        let { operator, title } = row.public_work as Comp
        return operator && title ? [{ operator, title }] : []
      }),
      { headers: { 'cache-control': 'no-store' } },
    )
  },
}]
