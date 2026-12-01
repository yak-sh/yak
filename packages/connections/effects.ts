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

import { effectInvocation, type Handlers } from '@yaks/effects'
import type { Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { install } from './integrations.ts'
import { given, type Host as Giving } from './given.ts'
import { lapse } from './connections.ts'
import { APPROVING, CONNECTION } from './identity.ts'

/** What the handlers are given: the graph, its vault, the keepers the host
 * lends, and its clock. */
export type Host = Giving & { graph: Graph; now?: () => number }

// How long a broker that did not answer a lapsed hold's forgetting waits
// before it is asked again, in ms.
let AGAIN = 3_600_000

/** The built integrations installed, whenever a process starts working the
 * effects, a given key kept, checked and its asks completed, and a grant held
 * for its approver forgotten once its day is out. */
export let effects = (host: Host): Handlers => ({
  integration_install: async () => {
    let bundles = await install(host.graph.read)
    if (bundles.length) await host.graph.apply(bundles, { trusted: true })
  },
  connection_given: given(host),
  connection_hold_lapse: async (event, _tx, write, attempt) => {
    let c = { ...host, graph: { read: host.graph.read, apply: write } }
    let left = await lapse(c, event.entity.eid).catch((e) => {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), {
        retry: { after: AGAIN },
      })
    })
    if (left) await attempt?.defer?.(left, 'held for its approver')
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
