// The work @yaks/directory/connections-effects asks of this Worker, which holds
// the vault: @yaks/connections' own handlers and the directory's, run over the
// directory's door. What a handler writes is answered, for the run to land.
import type { Attempt, Handler, Handlers } from '@yaks/effects'
import type { Bundle, ReadTx, Taken } from '@yaks/graph'
import type { Connections, Done } from '@yaks/directory/connections-effects'
import { keeping, type Kept } from '@yaks/connections/effects'
import {
  type Retirement,
  retireOrphans,
} from '@yaks/connections/mcp-retirement'
import { vaultOf } from '@yaks/connections/vault'
import { KERNEL } from '@yaks/store/meta'
import { line } from '@yaks/query'
import { ended } from '@yaks/workerd/ended'
import { ctxOf, rebind } from './connections.ts'
import { directory, fetch } from './directory.ts'
import type { Env } from './env.ts'
import { letterRows } from './mail.ts'
import { meta } from './speaks.ts'
import { waits } from './wake.ts'

// The directory as its own graph reads it: every property, as it now stands.
let graphOf = (env: Env): Kept['graph'] => ({
  read: ((q: Taken) =>
    meta(env).query(q as never, {
      trusted: true,
      live: true,
    })) as Kept['graph']['read'],
  apply: (rows) => meta(env).apply(rows, KERNEL),
})

let handlers = (env: Env): Handlers => {
  let graph = graphOf(env), store = meta(env), vault = vaultOf(env)
  let dir = directory({ fetch: (req) => fetch(req, env) })
  let { trash, purgeTrashEntities: purge } = store
  if (!trash || !purge) throw new Error('the directory keeps no trash here')
  let one = async (q: Taken): Promise<Bundle | undefined> =>
    (await graph.read(q))[0]
  return {
    ...keeping(
      { graph, vault, fetch: env.CONNECTION_FETCH, now: env.CLOCK?.now },
      { trash, purge },
    ),
    // It writes for itself: a checkpoint another poll has passed is let go.
    gmail_poll: async ({ entity }) => {
      let { pollMailbox } = await import('./gmail-mailbox.ts')
      await pollMailbox(
        env,
        dir,
        ctxOf(env, undefined, graph),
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
      await vault.erase(on.secrets)
      await purge(on.rows)
      await write([
        ...on.notices.flatMap((letter) => letterRows(letter, env)),
        { entity, tombstone: {} },
      ])
    },
  }
}

// No handler here reads through its transaction: each has the graph.
let tx = new Proxy({}, {
  get: () => {
    throw new Error('connection work reads the graph it is given')
  },
}) as ReadTx

/** The directory's connections, kept by this Worker
 * (@yaks/directory/connections-effects `Connections`). */
export let connectionWork = (env: Env): Connections => ({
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
      let target = await directory({ fetch: (req) => fetch(req, env) })
        .appAt(app)
      if (!target || target.app.trashed) return
      await rebind(
        env,
        target.space,
        target.app,
        gone,
        ctxOf(env, undefined, graphOf(env)),
      )
    }, waits),
})
