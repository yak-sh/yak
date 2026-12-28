// The offerings a row routes: its `routes` edges (@yaks/model), read with the
// provider whose plan meters each. A default chooses among them
// (@yaks/session/default), and so does the trial of small models
// (./low-risk.ts).

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import type { Route } from '@yaks/model/route'

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

/** An offering a row routes, the `routes` edge that routes it, the moment
 * before which it is not taken (`routes.from`), and the reasoning effort that
 * edge asks of it (`using.effort`). */
export type Routing = Route & { edge: Eid; from?: string; effort?: string }

/** The reads routing takes. */
export type Reads = Pick<Graph, 'get'> & {
  read: (q: Built) => Bundle[] | Promise<Bundle[]>
}

/** The offerings `of` routes: the `serves` edges its `routes` edges point at,
 * each with the provider whose plan meters it, in the edges' order
 * (`edge.ord`, then the earliest routed), so offerings that weigh alike keep
 * one order. */
export let offerings = async (g: Reads, of: Eid): Promise<Routing[]> => {
  let at = (b: Bundle) => String(comp(b, 'created').at ?? '')
  let links = (await g.read(line`.routes .edge.from=${of} *`)).sort((a, b) =>
    Number(comp(a, 'edge').ord ?? 0) - Number(comp(b, 'edge').ord ?? 0) ||
    at(a).localeCompare(at(b))
  )
  if (!links.length) return []
  let offers = new Map(
    (await g.get(links.map((b) => String(comp(b, 'edge').to))))
      .filter((b) => b?.serves).map((b) => [b.entity.eid, b]),
  )
  let providers = await g.get(
    [...new Set([...offers.values()].map((b) => String(comp(b, 'edge').from)))],
    ['provider'],
  )
  let plans = new Map(
    providers.filter(Boolean).map((b) => [
      b.entity.eid,
      String(comp(b, 'provider').plan ?? b.entity.eid),
    ]),
  )
  return links.flatMap((link) => {
    let offer = offers.get(String(comp(link, 'edge').to))
    if (!offer) return []
    let provider = String(comp(offer, 'edge').from)
    let { pinned, from } = comp(link, 'routes')
    let { effort } = comp(link, 'using')
    return [{
      edge: link.entity.eid,
      provider,
      model: String(comp(offer, 'edge').to),
      name: String(comp(offer, 'serves').name),
      plan: plans.get(provider) ?? provider,
      ...pinned ? { pinned: String(pinned) } : {},
      ...from ? { from: String(from) } : {},
      ...effort ? { effort: String(effort) } : {},
    }]
  })
}
