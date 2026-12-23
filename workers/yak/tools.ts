export { writesFiles } from '@yaks/platform/file-operation'
import { released } from '@yaks/platform/app-release'
import { releaseHost } from './release-host.ts'
import { errorSelection } from '@yaks/platform/app-tools-vocab'
import { managedBrowserTools } from './managed-browser-tools.ts'
import { transferTool } from './app-transfer.ts'
import { proposalTools } from './app-proposals.ts'
import { friendTools } from './friends.ts'
import { permit } from './newcomer.ts'
import { hostedFeedback } from './feedback.ts'
import { operatorTools } from './operator-tools.ts'
import { connectorTools } from './connector-tools.ts'
import { numberTools } from './numbers.ts'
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
import type { Caller } from './asking.ts'
import { NARROW } from '../../plugins/yaks-app/guide.ts'
import { EITHER, NO_ARGS, PUBLIC, publics, what } from './preauth.ts'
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
import { type Row, worded } from './tool-words.ts'
import type { Need } from '@yaks/platform/operator-route'
import { gmailMailboxTool } from './gmail-mailbox.ts'

// What a tool IS, and the little kit for saying one, live in tool.ts — below
// this module, so a domain can say a row without importing the
// roster it joins. Said again here because this is still the door every other
// part of the Worker knows to ask.
export { type Args, type Ctx, inApp, type Out, type Shape, type Tool }

// The tool list, said out loud: the version that names it and every tool in
// it. It is what `about` adds for a signed-in caller — the answer to "is my
// list still the list", which a client cannot ask any other way.
let rostered = (ctx: Ctx) =>
  ctx.roster
    ? `The tools here right now, roster ${ctx.roster.version}:\n` +
      `${ctx.roster.names.join(', ')}\n\nIf a reply ever says the tool list ` +
      'changed, that is this version moving: reconnect, or call about again ' +
      'to see what is here.'
    : ''

// The apps in reach (standing.ts), whole: what each holds, the notes beside
// it, and what the person has said in the space. `initialize` named the apps
// and left the words out — a host classifies its instructions, and somebody
// else's prose there reads as an attempt to steer the model (T-34632) — so
// this is where they are handed over. Said here anyway for a second reason: a
// client caches the instructions at connect and a person's apps move under it,
// and an app made this morning is one the agent would otherwise not know to
// put this afternoon's recipe in.
let said = async (ctx: Ctx) => await ctx.standing?.() ?? ''

// How a caller got in, said the way a person would say it (identity.ts
// `Caller`).
let HOW: Record<Caller['via'], string> = {
  session: 'in a signed-in browser',
  oauth: 'through a connector you signed in to',
  grant: 'with a CLI grant',
}

// Who is asking, how they got in, and until when — the whoami a CLI has to
// have and had nowhere to ask (T-34385). It rides on `about` rather than
// standing as a tool of its own: "what is this place" and "who am I here" are
// one question, and `about` is the one tool every client may call, signed in
// or not — before signing in the answer to the second half is nobody, which is
// what the fixed text already says.
let whoami = async (ctx: Ctx) => {
  let who = ctx.who
  if (!who) return ''
  let me = await ctx.dir.known(ctx.person)
  return `You are signed in as ${me?.name ?? ctx.person}` +
    `${me ? ` <${me.email}>` : ''}, ${HOW[who.via]}` +
    `${who.grant ? ` ${who.grant}` : ''}` +
    `${
      who.space ? `, which reaches the space ${who.space} and no other` : ''
    }` +
    `${who.until ? `, until ${new Date(who.until * 1000).toISOString()}` : ''}.`
}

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

let OURS: Row[] = [
  hostedFeedback,
  // And the tools anybody may call, signed in or not (preauth.ts, T-33030):
  // each says one fixed text to a stranger and reads nothing. They are lifted
  // here rather than listed only at the door, which is what makes the pre-auth
  // list a subset of this one instead of a second surface that could drift
  // from it.
  ...PUBLIC.map((t): Row => ({
    name: t.name,
    input: NO_ARGS,
    // It says one fixed paragraph and looks nothing up — the readable tool
    // there is, and the one a host should never stop to ask about.
    readOnly: true,
    // And they say so in the signed-in list too, since the same tool cannot
    // need signing in on one list and not the other. Both schemes, because
    // both work: a token is welcome and none is needed (preauth.ts EITHER).
    security: EITHER,
    // A stranger hears the fixed text, which ends in how to sign in. A
    // signed-in caller hears who they are, how they got in and until when
    // (`whoami`, T-34385), what yaks.app is, how a read reaches their apps,
    // the apps themselves, and what this door is listing right now with the
    // version naming that list (T-34277) — so an agent whose cached list is
    // old has one call that settles what it has, without reconnecting. Never
    // the sign-in steps: a model reads those as its next step. The roster is
    // answered as data too, since a client keeps its cached list by that
    // version.
    run: async (ctx) =>
      ctx.person
        ? {
          text: (await Promise.all([
            whoami(ctx),
            what(ctx.env),
            NARROW,
            said(ctx),
            rostered(ctx),
          ])).filter(Boolean).join('\n\n'),
          ...ctx.roster ? { value: { roster: ctx.roster } } : {},
        }
        : { text: publics(ctx.env).find((one) => one.name == t.name)!.text },
  })),
]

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
  worded(gmailMailboxTool),
  ...managedBrowserTools.map(worded),
  worded(transferTool),
  ...friendTools.map(worded),
  ...OURS.map(worded),
  ...proposalTools.map(worded),
  ...operatorTools.map(worded),
  ...connectorTools,
  ...numberTools.map(worded),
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
