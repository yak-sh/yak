// The routes facet, exported as `@yaks/reach/routes`: where a graph takes in a
// row another graph carried to it (./effects.ts). It takes rows only from the
// persona the config names (`from`), and with none it has no door: a package
// may believe what a carried row says of its own origin, such as who wrote a
// letter, because only that caller can bring one.
//
// A row lands under the eid it had, without the words this graph lacks. What a
// row means may be local, such as whose address a letter was written to, so a
// configured package may offer a `./carried` facet that says what is recorded
// instead; the first that answers decides.
import type { Actor, Bundle, Eid, Graph } from '@yaks/graph'
import { minted } from '@yaks/graph/identity'
import { type Identify, json, refuse, type Route } from '@yaks/api'
import { CARRIED_PATH, portable } from './carry.ts'

/** What a config file can set for this facet. */
export type Options = {
  /** the persona whose requests bring rows, by eid, number or name */
  from?: string
}

type Plug = string | { use: string; with?: Record<string, unknown> }

/** What this facet reads off the host. */
export type Hosting = {
  graph: Graph
  who: Identify
  config?: { plugins?: readonly Plug[] }
  load?: <M>(plugin: string, name: string) => Promise<M | null>
}

/** What a package makes of a carried row: the bundles recorded instead, none
 * where this graph holds it already, or `undefined` where it has no say. */
export type Taking = (row: Bundle) => Promise<Bundle[] | undefined>

/** A package's `./carried` facet, given the host and its own options. */
export type CarriedFacet = {
  taking?: (host: Hosting, options: Record<string, unknown>) => Taking
}

let takings = async (host: Hosting): Promise<Taking[]> => {
  let out: Taking[] = []
  for (let plug of host.config?.plugins ?? []) {
    let [use, options] = typeof plug == 'string'
      ? [plug, {}]
      : [plug.use, plug.with ?? {}]
    let facet = await host.load<CarriedFacet>?.(use, 'carried')
    if (facet?.taking) out.push(facet.taking(host, options))
  }
  return out
}

let no = (status: number, code: string, message: string) =>
  json({ error: { code, message } }, status)

/** `POST /carried`: one row, recorded and answered with its eid. */
export let routes = (host: Hosting, { from }: Options = {}): Route[] => {
  if (!from) return []
  let read: Promise<Taking[]> | undefined
  return [{
    method: 'POST',
    path: CARRIED_PATH,
    handle: async (request) => {
      try {
        let actor = await host.who(request) as Actor | null | undefined
        let giver = (await host.graph.address([from], 'persona')).get(from) ??
          from
        if (!actor?.by || actor.by != giver) {
          return no(403, 'stranger', 'rows are not taken from this caller')
        }
        let sent = await request.json().catch(() => null) as Bundle | null
        let eid = sent?.entity?.eid as Eid | undefined
        if (!sent || !eid || !minted(eid)) {
          return no(400, 'arguments', 'a row arrives as one entity with an eid')
        }
        let row = portable(sent, host.graph.vocab)
        for (let take of await (read ??= takings(host))) {
          let bundles = await take(row)
          if (!bundles) continue
          // The package built these, so they may say what only a server says.
          if (bundles.length) await host.graph.apply(bundles, { trusted: true })
          return json({ eid })
        }
        await host.graph.apply([{ ...row, $actor: actor }])
        return json({ eid })
      } catch (error) {
        return refuse(error, request)
      }
    },
  }]
}
