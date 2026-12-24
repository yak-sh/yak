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
  type ReadTx,
} from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { Stale } from '@yaks/graph/errors'
import { locks } from '@yaks/fp'
import { updateBindings } from './graph.ts'
import { purgeEntities } from '@yaks/graph/trash'
import type { Sealed } from '@yaks/secrets'
import { line } from '@yaks/query'
import { install } from './integrations.ts'
import { given, type Host as Giving } from './given.ts'
import { ended, forgetPurged, grantOf, lapse } from './connections.ts'
import { connectionHistory } from './history.ts'
import { limitsEid, recordKept } from './limits.ts'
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

let disconnected = async (host: Host, owner: string) => {
  let trash = host.graph.storage.trash
  if (!trash) return []
  let ids = [...new Set((await host.vault.trash()).map((one) => one.eid))]
  let rows: Bundle[] = []
  for (let at = 0; at < ids.length; at += 50) {
    let page = ids.slice(at, at + 50)
    let live = new Set(
      (await host.graph.get(page, [CONNECTION])).filter((b) => b[CONNECTION])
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
 * at the broker forgotten once it dies. */
export let effects = (host: Host): Handlers => ({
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
    for (let row of await disconnected(host, event.entity.eid).catch(again)) {
      await ended(c, row.entity.eid, row[CONNECTION] as Comp).catch(again)
      await wiped(host, row.entity.eid).catch(again)
      await purgeEntities(host.graph, [row.entity.eid])
    }
  },
  credential_purged: async ({ entity }, tx, write) => {
    let [row] = await tx.get([entity.eid], ['credential_purge'])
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
        !(await tx.get([connection], [CONNECTION])).some((b) => b[CONNECTION])
      ) {
        await purgeEntities(host.graph, [connection])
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

// A platform that delivers credentials to running apps records one request per
// app. Only the app id is needed. Each attempt reads today's links and vault.
export let bindingEffects = (
  bind: (app: string, gone: string[]) => Promise<void>,
): Handlers => {
  let lock = locks()
  let requests = async (links: Bundle[], tx: ReadTx) => {
    let apps = [
      ...new Set(links.flatMap((b) => {
        let edge = b.edge as Comp | undefined
        return edge?.from && !(b.uses as Comp)?.each ? [String(edge.from)] : []
      })),
    ]
    if (!apps.length) return []
    return (await tx.get(apps, ['app'])).flatMap(({ entity, app }) =>
      app ? [updateBindings(entity.eid)] : []
    )
  }
  return {
    connection_sealed: async ({ entity }, tx, write) => {
      let [current] = await tx.get([entity.eid], [
        'connection',
        'secret',
        'provisional',
        'failed',
      ])
      if (
        !current?.connection || !current.secret || current.provisional ||
        current.failed
      ) return
      let links = await tx.read(line`.edge.to=${entity.eid}&.uses&.edge`)
      let rows = await requests(links, tx)
      if (rows.length) await write(rows)
    },
    connection_limited: async ({ entity }, tx, write) => {
      let links = await tx.read(line`.edge.to=${entity.eid}&.uses&.edge`)
      let rows = await requests(links, tx)
      if (rows.length) await write(rows)
    },
    connection_linked: async ({ entity }, tx, write) => {
      let links = await tx.get([entity.eid], ['edge', 'uses'])
      let rows = await requests(links.filter((b) => b.uses), tx)
      if (rows.length) await write(rows)
    },
    bind_connections: ({ entity }, tx, _write, attempt) =>
      lock(entity.eid, async () => {
        let [app] = await tx.get([entity.eid], ['connection_binding'])
        let previous = app?.connection_binding as {
          request: string
          gone?: string[]
          count: number
          next?: string
        } | undefined
        if (!previous) return
        if (!attempt?.perform) {
          throw Error('Binding an app needs a durable effect pool')
        }
        await attempt.perform({
          previous,
          tries: 12,
          backoff: { baseMs: 5_000, capMs: 300_000 },
          run: () => bind(entity.eid, previous.gone ?? []),
          record: ({ state, attempt }) => ({
            connection_binding: state == 'succeeded' ? null : {
              count: attempt.count,
              next: attempt.next,
            },
            $was: { connection_binding: { request: token(previous.request) } },
          }),
        }).catch((error) => {
          // A newer request already owes an update with the current links.
          if (
            !(error instanceof Stale && error.eid == entity.eid &&
              error.comp == 'connection_binding')
          ) throw error
        })
      }),
  }
}
