// What yaks.app lends the integration tools (@yaks/connections/tools), and
// what a turn's approvals ask of the connections a call names.
import { meta } from './speaks.ts'
import { discoverIcon, suppliedIcon } from '@yaks/connections/connection-icons'
import {
  instructionsOf,
  integrationDirectory,
} from '@yaks/connections/connection-catalog'
import { url } from '@yaks/platform/host'
import { type Ctx, inApp, inSpace } from './tool.ts'
import { text } from '@yaks/tools/arguments'
import { sandboxed } from '@yaks/platform/installs'
import type { Turn } from '@yaks/operator/operator-approval-policy'
import { serviceOffer } from './app-services.ts'
import { addAt, rated, rating } from '@yaks/gallery/integrations-page'
import { INTEGRATIONS } from '@yaks/site/listed-pages'
import type { Reach } from '@yaks/connections/reach'
import { connectionNamed, outsiders, spaceConnections } from './connections.ts'

/** What the integration tools (@yaks/connections/tools) reach. */
export let integrationsReach = (ctx: Ctx): Reach['integrations'] => ({
  page: url(ctx.env, INTEGRATIONS.path),
  find: async (words) => {
    let offers = await integrationDirectory(ctx.env, ctx.dir, words)
    let services = (await Promise.all(
      offers.filter((i) => i.service).map((i) =>
        serviceOffer(ctx.env, ctx.dir, i)
      ),
    )).filter((i) => i != null)
    let all = await rating(ctx.dir, [
      ...offers.filter((i) => !i.service),
      ...services,
    ])
    return all.map((i) => ({
      ...i,
      standing: rated(i),
      add: addAt(ctx.env, i.name),
    }))
  },
  instructions: (i) => instructionsOf(ctx.env, i),
  icons: {
    supplied: (name, owner, at) =>
      suppliedIcon(ctx.env.BLOBS, meta(ctx.env), name, owner, at),
    discover: (i) => discoverIcon(ctx.env.BLOBS, meta(ctx.env), i),
  },
})

/** What a turn's approvals know of the app and connection a call names
 * (@yaks/operator/operator-approval-policy `Turn`), each app found as its tool
 * finds it, by slug, eid, or space/slug: who outside the space a connection
 * given to it would reach, how the person knows both, and the space's
 * connections it already uses, which an act widening it opens further. An
 * update of a copy out of the sandbox brings only code its space vets, so it
 * opens none. */
export let appConnections = (
  ctx: Ctx,
): Required<Pick<Turn, 'ours' | 'named' | 'connections'>> => ({
  ours: async (connection, app, anyone) => {
    let at = await inApp({ ...ctx }, { app })
    return outsiders(ctx.env, at.space, connection, at.app.eid, anyone)
  },
  named: async (args) => {
    let [{ app }, named] = await Promise.all([
      inApp({ ...ctx }, { ...args }),
      connectionNamed(ctx.env, String(args.connection)),
    ])
    return {
      app: app.title || app.slug,
      ...named ?? { service: String(args.connection) },
    }
  },
  connections: async (args, tool) => {
    let scope = { ...ctx }
    let call = { ...args }
    if (tool == 'member_add') {
      let { space } = await inSpace(scope, call)
      let app = await scope.dir.app(space, text(call.app, 'app'))
      return app && !app.trashed ? spaceConnections(ctx.env, space, app) : []
    }
    let { space, app } = await inApp(scope, call)
    return tool == 'app_update' && !sandboxed(app)
      ? []
      : spaceConnections(ctx.env, space, app)
  },
})
