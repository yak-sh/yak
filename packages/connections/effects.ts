// What a host does about @yaks/connections when it works the effects: the
// `@yaks/connections/effects` entry point.
//
// `integration_install` (./vocab.json) is a start-up effect (`start: true`).
// The process that starts working them installs the integrations this package
// builds, trusted, since `built` is server-owned (./integrations.ts
// `install`). A graph already holding them as shipped is read once and
// written nothing, so a new build's integrations land when its server starts.
//
// `connection_given` hands a key just given to the places its connection's
// `keep` names, checks it, and completes the tasks asking for it (./given.ts).
//
// `connection_hold_lapse` is owed with every grant held for the account that
// approved it (./connections.ts `settle`). It waits, deferred, until the hold
// is a day old (`HOLD`), then forgets the grant at the broker (`lapse`).
// `connection_holds` owes it at start-up for each hold already standing, so
// one written before it was declared lapses too.
//
// `connection_gone` is owed with every connection's death, a disconnect's or
// its owner's, and forgets at the broker what it held there (`ended`): the row
// is gone when it runs, so it asks the broker by the connection's eid.

import { effectInvocation, type Handlers } from '@yaks/effects'
import type { Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { install } from './integrations.ts'
import { given, type Host as Giving } from './given.ts'
import { ended, lapse } from './connections.ts'
import { APPROVING, CONNECTION } from './identity.ts'

/** What the handlers are given: the graph, its vault, the keepers the host
 * lends, and its clock. */
export type Host = Giving & { graph: Graph; now?: () => number }

// How long a broker that did not answer a forgetting waits before it is asked
// again, in ms.
let AGAIN = 3_600_000

// A broker's failure, to be tried again after `AGAIN`.
let again = (e: unknown) => {
  throw Object.assign(e instanceof Error ? e : new Error(String(e)), {
    retry: { after: AGAIN },
  })
}

/** The built integrations installed, whenever a process starts working the
 * effects, a given key kept, checked and its asks completed, a grant held
 * for its approver forgotten once its day is out, and what a connection held
 * at the broker forgotten once it dies. */
export let effects = (host: Host): Handlers => ({
  integration_install: async () => {
    let bundles = await install(host.graph.read)
    if (bundles.length) await host.graph.apply(bundles, { trusted: true })
  },
  connection_given: given(host),
  connection_hold_lapse: async (event, _tx, write, attempt) => {
    let c = { ...host, graph: { read: host.graph.read, apply: write } }
    let left = await lapse(c, event.entity.eid).catch(again)
    if (left) await attempt?.defer?.(left, 'held for its approver')
  },
  connection_gone: async (event, _tx, write) => {
    let was = event.before?.[CONNECTION] as Comp | undefined
    if (!was) return
    let c = { ...host, graph: { read: host.graph.read, apply: write } }
    await ended(c, event.entity.eid, was).catch(again)
  },
  connection_holds: async (_event, _tx, write) => {
    let holds = await host.graph.read(line`.${CONNECTION}&.${APPROVING}`)
    if (holds.length) {
      await write(
        holds.map((b) =>
          effectInvocation('connection_hold_lapse', b.entity.eid)
        ),
      )
    }
  },
})
