// The stores' own tools (@yaks/platform/store-roster), over this Worker's
// configured plugins and one caller's way into its stores.
import type { Bundle, NamedTool } from '@yaks/graph'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Invoking, rosterOf } from '@yaks/platform/store-roster'
import { worker } from './config.ts'
import { ctxOf } from './connections.ts'
import { load } from './gateway-load.ts'
import { vocabFacets } from './load.ts'
import { shared } from '@yaks/platform/operator-work'
import { operatorWork } from './operator-tools.ts'
import { titling } from './session.ts'
import { meta, storeOf } from './speaks.ts'
import { type Args, type Ctx, inApp, inSpace, noApp } from './tool.ts'

let roster = rosterOf({
  stores: worker.stores,
  facets: vocabFacets,
  load,
  shared,
})
export let { storedTools } = roster

let invoking = (ctx: Ctx): Invoking => ({
  person: ctx.person,
  site: ctx.env,
  // A getter, since reacquiring a target replaces the caller's directory.
  get directory() {
    return ctx.dir
  },
  call: ctx.call,
  app: (args, write) => inApp(ctx, args, write),
  space: (args, write) => inSpace(ctx, args, write),
  missing: (space, slug, apps) => noApp(ctx, space, slug, apps),
  work: (name, args, write) => operatorWork(ctx, name, args, write),
  store: () => storeOf(ctx.env.STORE, PLATFORM_STORE),
  connections: () => ctxOf(ctx.env).graph.read,
  icons: {
    bucket: ctx.env.BLOBS,
    get graph() {
      return meta(ctx.env)
    },
  },
  title: (person) => titling(ctx.dir, person),
})

/** One declared tool, through the store's own call ledger and runner. */
export let invokePackage = (
  ctx: Ctx,
  name: string,
  args: Args,
  source?: string,
): Promise<Bundle[]> => roster.invoke(invoking(ctx), name, args, source)

/** The declared package tools, bound to this connector caller. */
export let packageTools = (ctx: Ctx): NamedTool[] =>
  roster.tools(() => invoking(ctx))
