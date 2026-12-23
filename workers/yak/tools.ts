export { writesFiles } from '@yaks/platform/file-operation'
import { released } from '@yaks/platform/app-release'
import { releaseHost } from './release-host.ts'
import { appDeclarations, errorSelection } from '@yaks/platform/app-tools-vocab'
import { toolsSaid } from '@yaks/vocab/tools'
import { RAN } from '@yaks/platform/operator-timing'
import { managedBrowserTools } from './managed-browser-tools.ts'
import { transferTool } from './app-transfer.ts'
import { proposalTools } from './app-proposals.ts'
import { friendTools } from './friends.ts'
import { permit } from './newcomer.ts'
import { hostedFeedback } from './feedback.ts'
import { tested } from './app-test.ts'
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
import { BUDGET, paid, seconds, spending } from '@yaks/platform/workbench'
import { workbench } from './sandbox.ts'
import { CWD, TIMEOUT } from '@yaks/sandbox/cloudflare'
import { attachmentBytes } from './attachments.ts'
import {
  machineDeclared,
  machineTools,
  shellReceipt,
} from '@yaks/machine/tools'
import { fileOperation, writesFiles } from '@yaks/platform/file-operation'
import type { Who } from './session.ts'
import { countedSpend } from './meter.ts'
import { refusedSpend } from '@yaks/platform/standing'
import { unfenced } from '@yaks/platform/release-record'
import {
  accounted,
  type Args,
  type Ctx,
  inApp,
  inSpace,
  type Out,
  reacquire,
  runOf,
  type Shape,
  SPACE,
  type Tool,
} from './tool.ts'
import { refuse, str, text } from '@yaks/tools/arguments'
import { type Row, worded } from './tool-words.ts'
import type { Need } from '@yaks/platform/operator-route'
import { background, caught } from '@yaks/workerd/defects'
import { apart as behind } from '@yaks/workerd/hops'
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

// ---- the workbench (sandbox.ts, T-34264) -----------------------------------

/**
 * One turn at the build session's workbench: the container, and the seconds
 * it cost.
 *
 * A caller that holds its own `spend` pays for it itself. A call that arrives
 * with none mints one and pays for its own seconds here, leaving the
 * container to sleep on its own (sandbox.ts `SLEEP`), because the person may
 * well call again in a moment and a fresh container is a fresh `cargo build`.
 *
 * Two things are asked before the container is reached (T-37882, T-37883):
 * the month's sandbox seconds, the account's on a free space, with what this
 * build has held so far; then, in `workbench`, whether other members already
 * hold as many sandboxes awake in this space as its plan allows.
 */
export let bench = async <T>(
  ctx: Ctx,
  space: Space,
  body: (bench: Awaited<ReturnType<typeof workbench>>) => Promise<T>,
): Promise<T> => {
  let spend = ctx.spend ?? spending()
  let no = refusedSpend(space, 'seconds', ctx.env, seconds(spend))
  if (no) throw refuse('limit', no)
  ctx.doing?.(WAKING)
  let { clock } = ctx
  let prepare = () =>
    workbench(ctx.env, space, ctx.person, spend, clock && { time: clock.time })
  let box = await (clock ? clock.time('workbench_prepare', prepare) : prepare())
  try {
    return await body(box)
  } finally {
    // The seconds are counted behind the answer: the count is a directory
    // write, seconds on a busy directory, and none of the caller's latency
    // (bug 860dea81). Counted on the request, it was still its write: the
    // answer read the caller's seat again for it, and its wait was named
    // among the call's stages, so it runs apart from the request's count.
    if (!ctx.spend) {
      background(
        behind(() =>
          paid(spend, (s) => countedSpend(ctx.env, space, 0, s)).then(
            () => {},
            (e) => caught(e, { request: 'sandbox spend', space: space.slug }),
          )
        ),
      )
    }
  }
}

// What a sandbox call still running says while `workbench` wakes its
// container: a sandbox that slept restores its kept files first.
let WAKING = 'the sandbox is waking: starting its container and restoring ' +
  'the files it kept, which takes longer the more it keeps'

// Preparation is shared by every sandbox operation. The command's own timeout
// can only start once the workbench can answer.
export let sandboxJob = (args: Args, ctx: Ctx, fields?: unknown[]) => ({
  key: runOf(args, ctx, fields),
  progress: 'The sandbox is preparing to run your request.',
})

// The machine tools (@yaks/harness), declared there once and listed here as
// sandbox_<name>, run on this space's container (sandbox.ts
// `workbench`). The door adds the space to each one's arguments, says
// what each may do to the world. The result boundary retains large answers.
let HINTS: Record<
  string,
  Pick<Row, 'readOnly' | 'destructive' | 'idempotent' | 'openWorld' | 'slots'>
> = {
  // What a build may spend, out of the one place that decides it
  // (sandbox.ts BUDGET).
  shell: { destructive: true, openWorld: true, slots: { budget: `${BUDGET}` } },
  wait: { readOnly: true },
  // Stopping cancels the command's run.
  stop: { destructive: true, idempotent: true },
  read: { readOnly: true },
  // A path that already holds something is overwritten.
  write: { destructive: true, idempotent: true },
}

// sandbox_exec's arguments as sandbox_shell takes them: `cmd` and seconds.
let shellArgs = (args: Args) => {
  let secs = Number(args.timeout ?? 0)
  return {
    space: args.space,
    command: text(args.cmd, 'cmd'),
    cwd: args.cwd ?? CWD,
    timeout: secs > 0 ? Math.min(secs * 1000, TIMEOUT) : TIMEOUT,
  }
}

// sandbox_shell, under the name, arguments and seconds a directory still lists
// it with, answering what sandbox_shell answers.
// TODO: delete it, `shellArgs` and its words at the next directory listing.
let LISTED_SHELL: Row = {
  name: 'sandbox_exec',
  destructive: true,
  openWorld: true,
  outlasts: sandboxJob,
  resumablePreparation: true,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      cmd: str('the command, run in a shell, e.g. cargo build --release'),
      cwd: str(`the directory to run it in (default ${CWD})`),
      timeout: {
        type: 'number',
        description: `seconds to allow it (default and maximum, ${
          TIMEOUT / 1000
        })`,
      },
    },
    required: ['cmd'],
  },
  run: (ctx, args) => call(ctx, 'sandbox_shell', shellArgs(args)),
  recover: (ctx, args) => recover(ctx, 'sandbox_shell', shellArgs(args)),
}

// What space_set's `logo` takes the logo off with.
// A file the person attached in a conversation with their Operator, which
// sandbox_write puts in the sandbox as its bytes in place of written text: a
// spreadsheet export a script parses, an image a build embeds.
let ATTACHMENT = {
  type: 'string',
  description:
    'an attachment id from the conversation (64 hex characters), naming the bytes of a file',
}

// What sandbox_write writes from an attachment, refused where the space keeps
// no file by that id; none where it writes the text sent as content.
let attachedFile = async (ctx: Ctx, space: Space, args: Args, who: Who) => {
  if ((args.content == null) == (args.attachment == null)) {
    throw refuse('arguments', 'one of content or attachment')
  }
  if (args.attachment == null) return undefined
  let id = text(args.attachment, 'attachment')
  let bytes = await attachmentBytes(ctx.env, space, id, who)
  return { path: text(args.path, 'path'), bytes }
}

let SANDBOX: Row[] = machineDeclared().map((t) => {
  let shape = t.parameters as Omit<Shape, 'type'>
  let writes = t.name == 'write'
  let shell = t.name == 'shell'
  return {
    ...HINTS[t.name],
    name: `sandbox_${t.name}`,
    ...shell ? { resumablePreparation: true as const } : {},
    // Keep the key of commands already running across a deploy.
    outlasts: shell
      ? (args, ctx) => ({
        ...sandboxJob(args, ctx, [args.space, args.command, args.timeout]),
        progress: 'The sandbox is preparing or running your command.',
      })
      : sandboxJob,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        ...shape.properties,
        ...writes ? { attachment: ATTACHMENT } : {},
      },
      required: writes ? ['path'] : shape.required,
    },
    run: async (ctx, args) => {
      let { space, who } = await inSpace(ctx, args, true)
      let file = writes ? await attachedFile(ctx, space, args, who) : undefined
      let said = await bench(
        ctx,
        space,
        async ({ workspace, provider, ref }) => {
          ctx.doing?.(
            shell
              ? 'the sandbox is running the command'
              : t.name == 'wait'
              ? 'the sandbox is checking the process'
              : 'the sandbox is handling your request',
          )
          if (!file) {
            if (shell) await ctx.beforeEffect?.()
            let run = async () =>
              await machineTools(workspace, { cwd: () => CWD, call: ctx.call })
                .find((m) => m.name == t.name)!.run(args)
            return await (shell && ctx.clock ? ctx.clock.time(RAN, run) : run())
          }
          await provider.put(ref, file)
          return `wrote ${file.path}`
        },
      )
      return { text: said, space }
    },
    ...writes || t.name == 'shell'
      ? {
        recover: async (ctx: Ctx, args: Args) => {
          let { space, who } = await inSpace(ctx, args, true)
          let said = await bench(
            ctx,
            space,
            async ({ workspace, provider, ref }) => {
              if (!writes) return shellReceipt(workspace, ctx.call)
              let file = await attachedFile(ctx, space, args, who)
              let path = file?.path ?? text(args.path, 'path')
              let bytes = file?.bytes ??
                new TextEncoder().encode(String(args.content))
              let [found] = await workspace.stat([path])
              if (found?.kind != 'file') return
              for await (let kept of provider.export(ref, [found.canonical])) {
                if (
                  kept.bytes.length == bytes.length &&
                  kept.bytes.every((byte, index) => byte == bytes[index])
                ) return `wrote ${path}`
              }
            },
          )
          return typeof said == 'string' ? { text: said, space } : undefined
        },
      }
      : {},
  }
})

// The platform's own rows. The roster every door serves is these plus what
// the plugins bring — `TOOLS`, at the foot of this file.
// The Worker capabilities for app operations that still depend on its host.
let appWork: Record<string, Pick<Tool, 'run' | 'recover'>> = {
  app_preview: {
    run: async (ctx, args) => (await import('./preview.ts')).preview(ctx, args),
  },
  app_test: { run: tested, recover: tested },
}

// These operations still depend on the worker's lifecycle. Their declarations
// are portable, but run them here until the capabilities can be lent directly.
export let appTools: Tool[] = toolsSaid(appDeclarations).flatMap(
  (definition) => {
    let name = definition.name!
    let work = appWork[name]
    if (!work) return []
    let { inputSchema, security, outlasts, ...said } = definition
    let { additionalProperties: _, ...input } = inputSchema as
      & Shape
      & Record<string, unknown>
    return [{
      ...said,
      ...work,
      name,
      title: said.title ?? name,
      input,
      ...security ? { security: EITHER } : {},
      ...outlasts
        ? {
          outlasts: (args, ctx) => ({
            key: runOf(args, ctx),
            progress: outlasts.progress,
          }),
          ...outlasts.resumable ? { resumablePreparation: true as const } : {},
        }
        : {},
    }]
  },
)

let OURS: Row[] = [
  // The workbench (sandbox.ts, T-34264): the machine tools, and shipping
  // what they built. They are here rather than in a tier of their own because
  // they are the platform's verbs like the rest: an owner or editor of the
  // space calls them, the Operator calls them, and a person's own agent calls
  // them over the connector.
  ...SANDBOX,
  worded(LISTED_SHELL),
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
  ...appTools,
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
