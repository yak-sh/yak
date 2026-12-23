export { writesFiles } from '@yaks/platform/file-operation'
import { released } from '@yaks/platform/app-release'
import { releaseHost } from './release-host.ts'
import { errorSelection } from '@yaks/platform/app-tools-vocab'
import { permit } from './newcomer.ts'
import { connectorTools } from './connector-tools.ts'
// The connector's platform tools (D-32318 §Code, build, deploy): the least
// that makes an app. The generic graph tier is no longer here — @yaks/mcp
// brings graph_apply, graph_query, graph_show, graph_schema and search over
// the caller's reach as one graph (agent.ts, T-33812), and a second copy of
// them scoped to a (space, app) would be a dimmer one. What is here is the
// sugar: space_new, app_new,
// app_files, app_deploy, app_versions and app_rollback — the deploys an app
// keeps and the word that puts one back (versions.ts, T-32886) — app_set,
// app_delete, app_errors, app_list — the keys an app's worker reads are
// connections now, whose two tools are connections.ts's — the three that
// make an app a plugin: app_publish offers it to
// every space by a platform-wide name, app_unpublish withdraws the offer
// without touching anyone who took it, and app_published is what is on offer
// (T-32888), and the two that take one: app_install copies a published
// version into the caller's space as an ordinary app of theirs — its own
// store, its own R2 prefix, its own worker script, nothing shared but the
// code — pinned to the version it took, and app_update moves that pin,
// keeping the installer's data (T-32889) — and the two that say who an app
// is for: member_add and member_remove, the space
// owner's guest list, beside `app.access`, which is what an app lets a
// stranger with the link do (T-32504). A tool is one row here — name, what it
// does, its input as JSON Schema, and `run` — and agent.ts wears the table as
// a plugin's tools, which is how one server lists these beside the generic
// tier.
//
// src/mcp.ts's registry is the shape mirrored, not imported. Its `IO` seam
// wants fifteen methods — the whole eager graph, work lanes, the provider
// table, verification, the frozen-page upload — and its tools are this
// fleet's own: sessions, claims, memory, spawn. None of that exists in a
// hosted space. The rule for every write is session.ts's:
// an owner or editor of the space writes, a member reads, nobody else is
// answered at all. A deploy in v1 is a version bump, since an
// app's files serve live from its blob store — and the version it bumps to is
// kept, files and all, so app_rollback can put it back.
import { appStore } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
// Only functions, and only ever called: tools.ts and standing.ts are a
// cycle through declared.ts, so nothing from there may be read while this
// module's own body runs.
// The gallery is its own part (gallery.ts): the two stamps, the letter that
// carries the decision, and the listing every door here reads.
import { fileOperation, writesFiles } from '@yaks/platform/file-operation'
import type { Who } from './session.ts'
import { unfenced } from '@yaks/platform/release-record'
import {
  accounted,
  type Args,
  type Ctx,
  inApp,
  type Out,
  reacquire,
  type Shape,
  type Tool,
} from './tool.ts'
import type { Need } from '@yaks/platform/operator-route'

// What a tool IS, and the little kit for saying one, live in tool.ts — below
// this module, so a domain can say a row without importing the
// roster it joins. Said again here because this is still the door every other
// part of the Worker knows to ask.
export { type Args, type Ctx, inApp, type Out, type Shape, type Tool }

/** The app calls that can use platform-admin standing. The connector's
 * early lookup must ask with the same standing as the tool. */
export let appAdminStanding = (name: string, args: Args): boolean => {
  if (name == 'app_files') return !writesFiles(fileOperation(args))
  if (name == 'app_errors') return !errorSelection(args)
  if (name == 'app_deploy') return args.clean_page_links != null
  return name == 'app_versions'
}

/** Each app a refused space push put live, back at the version it served
 * before (git_receive.ts): what the push put live is in no commit on the
 * space's branch. `live` is the version the push put live, by app; an app
 * something has moved on from it since is left where it is. */
export let takenBack = async (
  ctx: Ctx,
  space: Space,
  before: App[],
  live: Map<string, number>,
) => {
  for (let was of before) {
    let ours = live.get(was.eid)
    if (ours == null || !was.version) continue
    let { app, who, store } = await reacquire(ctx, space, was)
    if (app?.version != ours) continue
    let want = await ctx.dir.deployAt(app, was.version)
    if (!want) continue
    await released(releaseHost(ctx), space, app, who, store!, {
      target: want,
      expectedVersion: ours,
    })
  }
}

/** Make an app's live version again as itself, its pages and worker compiled
 * by the toolkit that serves it now, where the toolkit it was compiled with
 * has moved on (toolkit.ts): how a fix in a shared package reaches an app
 * that has not deployed since. Its files and its draft are as they were.
 *
 * It takes the fence `take`, and `left` is the one its last run took (both
 * remake.ts `remade`'s). That run died holding it, so it is lifted here
 * rather than waited out, and the person's edits it held go on. */
export let recompileRelease = async (
  ctx: Ctx,
  space: Space,
  app: App,
  { left, take, behind }: {
    left?: string | null
    take?: string
    /** only when its toolkit moved on: a remake's (remake.ts) */
    behind?: boolean
  } = {},
) => {
  let current = await ctx.dir.app(space, app.slug)
  if (!current || current.eid != app.eid || current.source != app.source) {
    return
  }
  let who: Who = { person: null, role: 'owner', administrative: true }
  if (left && current.fence == left) {
    await unfenced(ctx.dir, current, left, who)
  }
  // A remake's page was served by a kernel whose toolkit had moved on; the
  // kernel the directory's alarm asks can still be the deploy before,
  // with that deploy's catalog. A remake there compiled the old source again
  // and recorded it, so every later page asked again (T-2720). It waits for a
  // page served once the toolkit here is the new one.
  if (behind) {
    let { stale } = await import('@yaks/platform/compiler-toolkit')
    if (!await stale(ctx.env, current.source!)) return
  }
  let live = current.version
    ? await ctx.dir.deployAt(current, current.version)
    : undefined
  if (!live) {
    throw new Error(
      `${space.slug}/${app.slug} serves version ${current.version}, which ` +
        'has no retained release to make again',
    )
  }
  await released(
    releaseHost(ctx),
    space,
    current,
    who,
    appStore(ctx.env.STORE, space, current, ctx.env),
    {
      target: live,
      expectedVersion: live.version,
      recompile: true,
      fence: take,
    },
  )
}

/**
 * One of these tools, run as this caller. The drop door (drop.ts) is a page
 * doing what an agent does — make the app, write its files, release it — and
 * this is how it does exactly that rather than a second implementation of it:
 * every ceiling, guard and sentence is the tool's own.
 */
export let call = (ctx: Ctx, name: string, args: Args): Promise<Out> => {
  let tool = TOOLS.find((t) => t.name == name)
  if (!tool) throw new Error(`no tool ${name}`)
  return tool.run(ctx, args)
}

/** An answer recoverable from the tool's own record of a prior invocation. */
export let recover = (
  ctx: Ctx,
  name: string,
  args: Args,
): Promise<Out | undefined> =>
  TOOLS.find((tool) => tool.name == name)?.recover?.(ctx, args) ??
    Promise.resolve(undefined)

let appTransferTools = new Set([
  'app_files',
  'app_preview',
  'app_deploy',
  'app_versions',
  'app_rollback',
])

let appBuildTools = new Set([
  'app_test',
  'app_set',
  'app_update',
  'sandbox_ship',
])

// The call's ctx is its own (agent.ts `running`); its role holds for this
// call alone, whatever else it calls. A recovery is held to its run's.
let scoped = async <T>(tool: Tool, ctx: Ctx, work: () => Promise<T>) => {
  let was = ctx.need, building = ctx.buildApp
  ctx.need = tool.role
  ctx.buildApp = appTransferTools.has(tool.name)
    ? 'transfer'
    : appBuildTools.has(tool.name)
    ? 'member'
    : undefined
  try {
    return await work()
  } finally {
    ctx.need = was
    ctx.buildApp = building
  }
}

/** The fixed public roster, named once per release (T-34541). */
export let TOOLS: Tool[] = [
  ...connectorTools,
].map(accounted).map((tool) => ({
  ...tool,
  run: async (ctx, args) => {
    await permit(ctx, tool.name)
    return await scoped(tool, ctx, () => tool.run(ctx, args))
  },
  ...tool.recover
    ? {
      recover: (ctx, args) => scoped(tool, ctx, () => tool.recover!(ctx, args)),
    }
    : {},
}))

let declared = new Map(
  TOOLS.flatMap((t) => t.role ? [[t.name, t.role] as const] : []),
)

/** What a call of the platform tool `name` needs, as it declares it
 * (`Tool.role`). */
export let needed = (name: string): Need | undefined => declared.get(name)
