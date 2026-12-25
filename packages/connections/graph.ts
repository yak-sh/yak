// The `graph` export (`@yaks/connections/graph`): what a direct tool call is
// answered with beside its own answer. A call whose answer names a connection
// is answered with the integration it goes through too, so whoever asked for
// one (an agent calling connection_need) reads how to get its key without
// asking again. A host composes it like any plugin's graph facet; nothing
// calls it by hand.
//
// Every process composing this package loads this module as it starts, so it
// needs only the names (./identity.ts), never the connection actions.

import { line } from '@yaks/query'
import {
  type Bundle,
  type Comp,
  dead,
  doomed,
  type Eid,
  type Graph,
  mint,
  type Plugin,
  TOMBSTONE,
  type Tx,
} from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { after } from '@yaks/fp'
import type { Reply } from '@yaks/tools'
import type { Integration, Read } from './integrations.ts'
import { boundNames } from './answers.ts'
import { CONNECTION, INTEGRATION, integrationEid, USES } from './identity.ts'

/** What this needs of the host: a read of its graph. */
export type Host = { graph: { read: Read } }

/** The integrations the connections among `bundles` go through, as the graph
 * holds them, but for any `bundles` already carry: what a person and their
 * agent read beside a connection, how to get its key among it. A `uses` link
 * whose connection is not among them is read to find which. */
export let through = async (
  read: Read,
  bundles: Bundle[],
): Promise<Bundle[]> => {
  let names = new Set<string>()
  let ask: Eid[] = []
  for (let b of bundles) {
    let c = b[CONNECTION] as Comp | undefined
    if (typeof c?.integration == 'string') names.add(c.integration)
    else if (b[USES]) ask.push(String((b.edge as Comp | undefined)?.to))
  }
  if (ask.length) {
    for (let b of await read(line`.entity.eid=${ask}&.${CONNECTION}`)) {
      names.add(String((b[CONNECTION] as Comp).integration))
    }
  }
  let have = new Set(
    bundles.filter((b) => b[INTEGRATION]).map((b) => b.entity.eid),
  )
  let wanted = [...names].map(integrationEid).filter((e) => !have.has(e))
  return wanted.length
    ? await read(line`.entity.eid=${wanted}&.${INTEGRATION}`)
    : []
}

/** Beside a direct call's answer: the integrations its connections go
 * through, but for those it already carries. */
export let reply = (host: Host): Reply => (_call, answer) =>
  through(host.graph.read, answer)

/** Reconcile an app's bindings. A key rotation preserves any earlier removals
 * the app has not received. */
export let updateBindings = (eid: Eid, gone?: string[]): Bundle => ({
  entity: { eid },
  connection_binding: {
    request: mint(),
    count: 0,
    next: null,
    ...gone ? { gone } : {},
  },
})

// The names each link gave its app, read while the link, its connection and
// their integration still stand.
let namesGiven = (
  tx: Tx,
  links: Bundle[],
): Map<Eid, string[]> | Promise<Map<Eid, string[]>> => {
  let to = (l: Bundle) => String((l.edge as Comp).to)
  return after(tx.get(links.map(to), [CONNECTION]), (connections) => {
    let through = new Map(
      connections.filter((b) => b[CONNECTION]).map((b) => [
        b.entity.eid,
        integrationEid(String((b[CONNECTION] as Comp).integration)),
      ]),
    )
    return after(
      through.size ? tx.get([...new Set(through.values())], [INTEGRATION]) : [],
      (integrations) => {
        let known = new Map(
          integrations.map((b) => [
            b.entity.eid,
            b[INTEGRATION] as Integration | undefined,
          ]),
        )
        let out = new Map<Eid, string[]>()
        for (let l of links) {
          let app = String((l.edge as Comp).from)
          let binding = String((l[USES] as Comp).binding)
          let i = known.get(through.get(to(l)) ?? '')
          out.set(app, [...out.get(app) ?? [], ...boundNames(binding, i)])
        }
        return out
      },
    )
  })
}

/** A detached key's name disappears with its link, whether the write names the
 * link or deletes what it hangs from: its connection, or the space owning
 * that. Carry it into the app's pending update in the same transaction, even
 * when another key is removed before the previous delivery finishes. */
export let detachedBindings = (): Plugin => ({
  name: 'connections/detach',
  admission: () => true,
  hooks: {
    rules: hook([TOMBSTONE, '$delete', USES], (bundles, tx, _err, context) => {
      let killed = bundles.filter(dead).map((b) => b.entity.eid)
      let cleared = bundles.filter((b) => b[USES] === null)
        .map((b) => b.entity.eid)
      if (!killed.length && !cleared.length) return bundles
      let { vocab } = context!.graph as Graph
      return after(killed.length ? doomed(tx, vocab, killed) : [], (dying) => {
        let gone = new Set(dying)
        let changed = [...new Set([...dying, ...cleared])]
        return after(tx.get(changed, ['edge', USES]), (rows) => {
          let links = rows.filter((l) => {
            let app = (l.edge as Comp | undefined)?.from
            let use = l[USES] as Comp | undefined
            return typeof app == 'string' && !gone.has(app) && !use?.each &&
              typeof use?.binding == 'string'
          })
          if (!links.length) return bundles
          return after(namesGiven(tx, links), (removed) =>
            after(
              tx.get([...removed.keys()], ['app', 'connection_binding']),
              (apps) => [
                ...bundles,
                ...apps.filter((b) => b.app).map((b) => {
                  let prior =
                    (b.connection_binding as { gone?: string[] } | undefined)
                      ?.gone
                  return updateBindings(b.entity.eid, [
                    ...new Set([
                      ...prior ?? [],
                      ...removed.get(b.entity.eid)!,
                    ]),
                  ])
                }),
              ],
            ))
        })
      })
    }),
  },
})
