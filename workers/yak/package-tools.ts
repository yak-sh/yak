// The stores' own tools (@yaks/store/store-roster), over this Worker's
// configured plugins and one caller's way into its stores.
import { DIRECTORY } from '@yaks/platform/names'
import type { Bundle, NamedTool } from '@yaks/graph'
import { type Invoking, rosterOf } from '@yaks/store/store-roster'
import { needIcon } from '@yaks/connections/connection-icons'
import { worker } from './config.ts'
import { ctxOf } from './connections.ts'
import { load } from './gateway-load.ts'
import { vocabFacets } from './vocab-load.ts'
import { shared } from '@yaks/operator/operator-work'
import { operatorWork } from './operator-tools.ts'
import { titling } from '@yaks/identity/session'
import { meta, storeOf } from './speaks.ts'
import { type Args, type Ctx, inApp, inSpace, noApp } from './tool.ts'

let roster = rosterOf({
  stacks: worker.stacks,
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
  store: () => storeOf(ctx.env.STORE, DIRECTORY),
  icon: (input, owner) =>
    needIcon({
      read: ctxOf(ctx.env).graph.read,
      bucket: ctx.env.BLOBS,
      graph: meta(ctx.env),
    })(input, owner),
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
