// The app and connections a call names, as a turn's approvals know them. A host
// lends its admission and its directory's connections.
import type {
  ConnectionEnv,
  ConnectionReads,
} from '@yaks/connections/connection-reads'
import type { Admission, Admitting } from '@yaks/identity/admission'
import { sandboxed } from '@yaks/platform/installs'
import { text } from '@yaks/tools/arguments'
import type { Turn } from './operator-approval-policy.ts'

/** The caller a turn works for. */
export type ConnectionsCtx = Admitting & { env: ConnectionEnv }

/** What a host lends. */
export type AppConnectionsHost<C extends ConnectionsCtx> =
  & Pick<Admission<C>, 'inApp' | 'inSpace'>
  & Pick<
    ConnectionReads<C['env']>,
    'connectionNamed' | 'outsiders' | 'spaceConnections'
  >

/** What a turn's approvals know of the app and connection a call names
 * (./operator-approval-policy.ts `Turn`), each app found as its tool
 * finds it, by slug, eid, or space/slug: who outside the space a connection
 * given to it would reach, how the person knows both, and the space's
 * connections it already uses, which an act widening it opens further. An
 * update of a copy out of the sandbox brings only code its space vets, so it
 * opens none. */
export let appConnectionsOf = <C extends ConnectionsCtx>(
  host: AppConnectionsHost<C>,
): (
  ctx: C,
) => Required<Pick<Turn, 'ours' | 'named' | 'connections'>> =>
(ctx) => ({
  ours: async (connection, app, anyone, space) => {
    // An app's name can stand in several of their spaces.
    let at = await host.inApp(
      { ...ctx },
      { app, ...space == null ? {} : { space } },
    )
    return host.outsiders(ctx.env, at.space, connection, at.app.eid, anyone)
  },
  named: async (args) => {
    let [at, named] = await Promise.all([
      args.app == null ? undefined : host.inApp({ ...ctx }, { ...args }),
      host.connectionNamed(ctx.env, String(args.connection)),
    ])
    return {
      ...at ? { app: at.app.title || at.app.slug } : {},
      ...named ?? { service: String(args.connection) },
    }
  },
  connections: async (args, tool) => {
    let scope = { ...ctx }
    let call = { ...args }
    if (tool == 'member_add') {
      let { space } = await host.inSpace(scope, call)
      let app = await scope.dir.app(space, text(call.app, 'app'))
      return app && !app.trashed
        ? host.spaceConnections(ctx.env, space, app)
        : []
    }
    let { space, app } = await host.inApp(scope, call)
    return tool == 'app_update' && !sandboxed(app)
      ? []
      : host.spaceConnections(ctx.env, space, app)
  },
})
