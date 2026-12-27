// Lend what a caller reaches (@yaks/connector/app-reach), the command pool's
// sources (command-sources) and apps' views (app-views) this Worker's
// directory, declarations, connections and doors.
import { appReach } from '@yaks/connector/app-reach'
import { appViews } from '@yaks/connector/app-views'
import {
  type Command,
  commandListing,
  picked,
  runCommand as runIn,
} from '@yaks/connector/command-pool'
import { type Built, commandSources } from '@yaks/connector/command-sources'
import { call } from '@yaks/connections'
import type { Comp } from '@yaks/graph'
import { customerCaller, offeredTo } from '@yaks/selling/customers'
import { observer } from '@yaks/workerd/defects'
import { commandAt, toolsOf } from './app-command.ts'
import { acting } from './apps.ts'
import { listConnectedCommands, runConnectedCommand } from './connected-mcp.ts'
import { ctxOf } from './connections.ts'
import { declarationsFor } from './declaration.ts'
import { appRoleStanding, appStore } from './directory.ts'
import type { Env } from './env.ts'
import { egressOf } from './outbound.ts'
import { listServiceCommands, runServiceCommand } from './service-call.ts'
import type { Ctx } from './tools.ts'

export { at, picked, viewUri } from '@yaks/connector/command-pool'
export type { Reached } from '@yaks/connector/app-reach'
export type { Command }
export { toolsOf }

/** A signed-out caller reaches the pool through an app. */
export type PoolCtx =
  | Ctx
  | (Omit<Ctx, 'person' | 'app'> & {
    person: null
    app: NonNullable<Ctx['app']>
  })

let reach = appReach<Ctx>({
  standing: ({ env }, ...asked) => appRoleStanding(env, ...asked),
  declared: ({ env }, ...asked) => declarationsFor(env, ...asked),
  tools: ({ env }, ...asked) => toolsOf(env, ...asked),
  customer: customerCaller,
  offeredTo,
})
export let { reachable, inReach } = reach

let google = async (): Promise<Built<Env>> =>
  (await import('./operator-google.ts')).connectionTools
let canva = async (): Promise<Built<Env>> => {
  let { tools } = await import('@yaks/canva')
  return (env, _ctx, _space, held) =>
    Promise.resolve(tools((req) => call(ctxOf(env), held.entity.eid, req)))
}
let facebook = async (): Promise<Built<Env>> => {
  let [{ pageTools }, { filed }, { metaOf }] = await Promise.all([
    import('@yaks/visits/facebook-tool'),
    import('./uploads.ts'),
    import('@yaks/store/meta'),
  ])
  return (env, ctx, space, held) => {
    let app = ctx.app?.app
    if (!app || ctx.person != app.eid) return Promise.resolve([])
    let graph = metaOf(appStore(env.STORE, space, app, env))
    let c = ctxOf(env)
    return Promise.resolve(pageTools({
      space,
      app,
      graph,
      account: (req) => call(c, held.entity.eid, req),
      fetch: c.fetch ?? fetch,
      clock: env.CLOCK,
      observe: observer(),
      filed: (...file) => filed(env, space, app, graph, ...file),
    }))
  }
}

export let commandReach = commandSources<Env, Ctx>({
  reach,
  connections: (env) => ctxOf(env),
  egress: egressOf,
  services: { list: listServiceCommands, run: runServiceCommand },
  servers: { list: listConnectedCommands, run: runConnectedCommand },
  built: { 'google-calendar': google, gmail: google, canva, facebook },
  invoke: (env, { space, app, who, tool }, name, args) =>
    commandAt(
      env,
      space,
      app,
      who,
      name,
      tool,
      args,
      acting(env, space, app, who),
    ),
})

export let runCommand = (ctx: PoolCtx, at: string, name: string, args: Comp) =>
  runIn(commandReach(ctx), at, name, args)

export let listCommands = async (ctx: PoolCtx, said = ''): Promise<Command[]> =>
  (await commandListing(commandReach(ctx), said)).commands

export let { listViews, readView } = appViews<Ctx>({
  seated: async (ctx, at) => {
    let mine = await reachable(ctx)
    return await reach.offerings(ctx, at ? picked(mine, at) : mine)
  },
  customers: reach.serving,
})
