/**
 * The work the directory's connection effects ask of the host that holds the
 * vault (./connections-effects.ts `Connections`): @yaks/connections' own
 * handlers and the directory's, run over the directory's door. What a handler
 * writes is answered, for the run to land.
 *
 * @module
 */
import type { Attempt, Handler, Handlers } from '@yaks/effects'
import type { Bundle, ReadTx, Taken } from '@yaks/graph'
import { type AppAccount, hasAppAccount } from '@yaks/cloudflare/app-scripts'
import type { ConnectionApps } from '@yaks/connections/connection-apps'
import type {
  ConnectionEnv,
  ConnectionReads,
} from '@yaks/connections/connection-reads'
import { keeping, type Kept } from '@yaks/connections/effects'
import type { Mailboxes } from '@yaks/connections/gmail-post'
import {
  type Retirement,
  retireOrphans,
} from '@yaks/connections/mcp-retirement'
import { type Recording, vaultOf } from '@yaks/connections/vault'
import type { PlatformLetters } from '@yaks/mail/platform-letter'
import type { App, Meta } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import { KERNEL } from '@yaks/store/meta'
import { observer } from '@yaks/workerd/defects'
import { ended } from '@yaks/workerd/ended'
import type { Connections, Done } from './connections-effects.ts'
import type { Directory } from './directory.ts'
import { waits } from './maintenance.ts'

/** What the work reads of its host's settings. */
export type ConnectionWorkEnv = ConnectionEnv & AppAccount & {
  CLOCK?: { now: () => number }
}

/** What a host lends the work. */
export type ConnectionWorkHost<E extends ConnectionWorkEnv> =
  & Pick<ConnectionReads<E>, 'ctxOf'>
  & Pick<ConnectionApps<E>, 'rebind'>
  & Pick<Mailboxes<E>, 'pollMailbox'>
  & Pick<PlatformLetters<E>, 'letterRows'>
  & {
    /** the directory's store */
    meta: (env: E) => Meta
    directory: (env: E) => Directory
    /** where the vault records what it erases */
    erasuresOf: (env: E, dir: Directory) => Recording | undefined
    /** the scripts an app's preview links run (@yaks/release/preview-scripts) */
    previewScripts: (env: E, dir: Directory, app: App) => Promise<string[]>
  }

// No handler here reads through its transaction: each has the graph.
let tx = new Proxy({}, {
  get: () => {
    throw new Error('connection work reads the graph it is given')
  },
}) as ReadTx

/** A host's connection work. */
export let connectionWorks = <E extends ConnectionWorkEnv>(
  host: ConnectionWorkHost<E>,
): (env: E) => Connections => {
  // The directory as its own graph reads it: every property, as it now stands.
  let graphOf = (env: E): Kept['graph'] => ({
    read: ((q: Taken) =>
      host.meta(env).query(q as never, {
        trusted: true,
        live: true,
      })) as Kept['graph']['read'],
    apply: (rows) => host.meta(env).apply(rows, KERNEL),
  })

  let handlers = (env: E): Handlers => {
    let graph = graphOf(env), store = host.meta(env), vault = vaultOf(env)
    let dir = host.directory(env)
    let { trash, purgeTrashEntities: purge } = store
    if (!trash || !purge) throw new Error('the directory keeps no trash here')
    let one = async (q: Taken): Promise<Bundle | undefined> =>
      (await graph.read(q))[0]
    return {
      ...keeping(
        {
          graph,
          vault,
          fetch: env.CONNECTION_FETCH,
          now: env.CLOCK?.now,
          observed: observer(),
        },
        { trash, purge },
      ),
      // It writes for itself: a checkpoint another poll has passed is let go.
      gmail_poll: async ({ entity }) => {
        await host.pollMailbox(
          env,
          dir,
          host.ctxOf(env, undefined, graph),
          await one(
            line`.entity.eid=${entity.eid}&.gmail_mailbox&?gmail_cursor`,
          ),
          graph.apply,
        )
      },
      collect_mcp_orphans: () => retireOrphans(graph),
      erase_mcp_credentials: async ({ entity }, _tx, write) => {
        let row = await one(line`.entity.eid=${entity.eid}&.mcp_retirement`)
        let on = row?.mcp_retirement as Retirement | undefined
        if (!on) return
        await vault.erase(on.secrets, host.erasuresOf(env, dir))
        await purge(on.rows)
        await write([
          ...on.notices.flatMap((letter) => host.letterRows(letter, env)),
          { entity, tombstone: {} },
        ])
      },
    }
  }

  let work = (env: E): Connections => ({
    connection: (effect, event) =>
      ended(async () => {
        let done: Done = { bundles: [] }
        let attempt: Attempt = {
          last: () => false,
          progressed: () => Promise.resolve(),
          defer: (ms, reason) => {
            done.defer = { ms, reason }
            return Promise.resolve()
          },
        }
        let run: Handler = handlers(env)[effect]
        await run(event, tx, (rows) => {
          done.bundles.push(...rows)
          return rows
        }, attempt)
        return done
      }, waits),
    bind: (app, gone) =>
      ended(async () => {
        let dir = host.directory(env)
        let target = await dir.appAt(app)
        if (!target || target.app.trashed) return
        let { space, app: live } = target
        let connections = host.ctxOf(env, undefined, graphOf(env))
        await host.rebind(env, space, live, gone, connections)
        // Without a vault or a Cloudflare token `rebind` binds nothing, and
        // there is no namespace to list.
        if (!hasAppAccount(env)) return
        // A preview with no worker has no script, which `rebind` passes over.
        for (let script of await host.previewScripts(env, dir, live)) {
          let shown = { ...live, script, worker: '' }
          await host.rebind(env, space, shown, gone, connections)
        }
      }, waits),
  })

  return work
}
