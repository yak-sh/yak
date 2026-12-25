// What a host does about @yaks/connections when it works the effects: the
// `@yaks/connections/effects` entry point.
//
// `integration_install` (./vocab.json) is a start-up effect (`start: true`).
// The process that starts working them installs the integrations this package
// builds, trusted, since `built` is server-owned (./integrations.ts
// `install`). A graph already holding them as shipped is read once and
// written nothing, so a new build's integrations land when its server starts.
// It also records, once for a vault, what each credential kept before those
// records was given for (./limits.ts `recordKept`).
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
// `connection_owner_gone` finds connections already disconnected when their
// owner is erased. `credential_purged` carries the grant locator across
// permanent deletion of the vault version.

import { effectInvocation, type Handlers } from '@yaks/effects'
import {
  type Bundle,
  type Comp,
  type Graph,
  mint,
  type Storage,
} from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import type { Sealed } from '@yaks/secrets'
import { line } from '@yaks/query'
import { install } from './integrations.ts'
import { given, type Host as Giving } from './given.ts'
import { ended, forgetPurged, grantOf, lapse } from './connections.ts'
import { connectionHistory } from './history.ts'
import { limitsEid, recordKept } from './limits.ts'
import { APPROVING, CONNECTION } from './identity.ts'

/** What the handlers are given: the graph's reads and writes, its vault, the
 * keepers the host lends, and its clock. */
export type Kept = Omit<Giving, 'graph'> & {
  graph: Pick<Graph, 'read' | 'apply'>
  now?: () => number
}

/** What a graph keeps of its deleted rows. */
export type Archive = {
  trash: NonNullable<Storage['trash']>
  /** forget these rows and every version of them */
  purge: (eids: string[]) => unknown
}

/** A host that opens the graph itself. */
export type Host = Kept & { graph: Graph }

// How long a broker that did not answer a forgetting waits before it is asked
// again, in ms.
let AGAIN = 3_600_000

// A broker's failure, to be tried again after `AGAIN`.
let again = (e: unknown) => {
  throw Object.assign(e instanceof Error ? e : new Error(String(e)), {
    retry: { after: AGAIN },
  })
}

type CredentialPurge = {
  connection: string
  version: string
  broker: string
  integration: string
  id: string
}

/** Record broker cleanup before permanently removing a saved version. */
export let purgingCredential = (
  connection: string,
  version: string,
  saved: Sealed | undefined,
  broker: unknown,
): Bundle[] => {
  let grant = grantOf(saved?.value)
  return grant && grant.broker == broker
    ? [{
      entity: { eid: mint() },
      credential_purge: {
        connection,
        version,
        ...grant,
      } satisfies CredentialPurge,
    }]
    : []
}

// Once a connection's owner is erased nothing can restore it, so no version of
// its credential stays, nor what a person allowed of it. Run after the broker
// has forgotten its grants, which are found through these versions.
let wiped = async ({ vault }: Pick<Host, 'vault'>, connection: string) => {
  for (let eid of [connection, limitsEid(connection)]) {
    await vault.lock(eid, async () => {
      if (await vault.read(eid)) await vault.drop(eid)
      for (let one of await vault.trash()) {
        if (one.eid == eid) await vault.purge(one.id)
      }
    })
  }
}

let disconnected = async (host: Kept, { trash }: Archive, owner: string) => {
  let ids = [...new Set((await host.vault.trash()).map((one) => one.eid))]
  let rows: Bundle[] = []
  for (let at = 0; at < ids.length; at += 50) {
    let page = ids.slice(at, at + 50)
    let live = new Set(
      (await host.graph.read(line`.entity.eid=${page}&.${CONNECTION}`))
        .map((b) => b.entity.eid),
    )
    for (
      let row of (await connectionHistory(
        trash,
        page.filter((eid) => !live.has(eid)),
      )).values()
    ) {
      let connection = row[CONNECTION] as Comp
      if (connection.owner == owner) rows.push(row)
    }
  }
  return rows
}

/** The built integrations installed, whenever a process starts working the
 * effects, a given key kept, checked and its asks completed, a grant held
 * for its approver forgotten once its day is out, and what a connection held
 * at the broker forgotten once it dies. Run over any graph's reads,
 * writes and archive, so where the vault is, whichever process that is. */
export let keeping = (host: Kept, archive: Archive): Handlers => ({
  integration_install: async () => {
    let bundles = await install(host.graph.read)
    if (bundles.length) await host.graph.apply(bundles, { trusted: true })
    await recordKept(host)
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
    let [owner] = await host.graph.read(
      line`.entity.eid=${String(was.owner)}`,
    )
    let [back] = await host.graph.read(
      line`.entity.eid=${event.entity.eid}&.${CONNECTION}`,
    )
    if (!owner && !back) await wiped(host, event.entity.eid).catch(again)
  },
  connection_owner_gone: async (event, _tx, write) => {
    let c = { ...host, graph: { read: host.graph.read, apply: write } }
    for (
      let row of await disconnected(host, archive, event.entity.eid).catch(
        again,
      )
    ) {
      await ended(c, row.entity.eid, row[CONNECTION] as Comp).catch(again)
      await wiped(host, row.entity.eid).catch(again)
      await archive.purge([row.entity.eid])
    }
  },
  credential_purged: async ({ entity }, _tx, write) => {
    let { read } = host.graph
    let [row] = await read(line`.entity.eid=${entity.eid}&.credential_purge`)
    let purge = row?.credential_purge as CredentialPurge | undefined
    if (!purge) return
    let { connection, version } = purge
    await host.vault.lock(connection, async () => {
      await host.vault.purge(version)
      let c = { ...host, graph: { read: host.graph.read, apply: write } }
      await forgetPurged(c, connection, purge)
      if (
        !await host.vault.read(connection) &&
        !(await host.vault.trash()).some((s) => s.eid == connection) &&
        !(await read(line`.entity.eid=${connection}&.${CONNECTION}`)).length
      ) {
        await archive.purge([connection])
      }
    }).catch(again)
    await write([{ entity, tombstone: {} }])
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

/** {@link keeping} over the host's own graph. */
export let effects = (host: Host): Handlers =>
  keeping(host, {
    trash: (eids, page) => host.graph.storage.trash?.(eids, page) ?? [],
    purge: (eids) => purgeEntities(host.graph, eids),
  })
