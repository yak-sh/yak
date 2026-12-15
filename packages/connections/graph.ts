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
  type Eid,
  mint,
  type Plugin,
  TOMBSTONE,
} from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { after } from '@yaks/fp'
import type { Reply } from '@yaks/tools'
import type { Read } from './integrations.ts'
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

/** A detached key's name disappears with its link. Carry it into the app's
 * pending update in the same transaction, even when another key is removed
 * before the previous delivery finishes. */
export let detachedBindings = (): Plugin => ({
  name: 'connections/detach',
  admission: () => true,
  hooks: {
    rules: hook([TOMBSTONE, '$delete', USES], (bundles, tx) => {
      let killed = new Set(bundles.filter(dead).map((b) => b.entity.eid))
      let changed = bundles.filter((b) => dead(b) || b[USES] === null).map(
        (b) => b.entity.eid,
      )
      if (!changed.length) return bundles
      return after(tx.get(changed, ['edge', USES]), (links) => {
        let removed = new Map<string, string[]>()
        for (let link of links) {
          let app = (link.edge as Comp | undefined)?.from
          let use = link[USES] as Comp | undefined
          if (
            typeof app != 'string' || killed.has(app) || use?.each ||
            typeof use?.binding != 'string'
          ) continue
          removed.set(app, [...removed.get(app) ?? [], use.binding])
        }
        if (!removed.size) return bundles
        return after(
          tx.get([...removed.keys()], ['app', 'connection_binding']),
          (apps) => [
            ...bundles,
            ...apps.flatMap(({ entity, app, connection_binding }) => {
              let prior =
                (connection_binding as { gone?: string[] } | undefined)?.gone
              return app
                ? [
                  updateBindings(entity.eid, [
                    ...new Set([...prior ?? [], ...removed.get(entity.eid)!]),
                  ]),
                ]
                : []
            }),
          ],
        )
      })
    }),
  },
})
