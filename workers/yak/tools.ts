export { writesFiles } from '@yaks/platform/file-operation'
import { paused } from '@yaks/platform/app-birth'
import { landedIn } from '@yaks/platform/draft-files'
import {
  closedDeployDraft,
  deployDraftCall,
  mergedSaid,
  plural,
  previewRecovery,
  released,
  releaseFiles,
  them,
} from '@yaks/platform/app-release'
import { releaseHost } from './release-host.ts'
import {
  drafted,
  fannedAt,
  pinning,
  stored,
  wroteAt,
  wrotePinned,
} from '@yaks/platform/draft-files'
import { draftHost } from './draft-files.ts'
import { fullAt } from './usage.ts'
import {
  appDeclarations,
  errorSelection,
  fileInputs,
} from '@yaks/platform/app-tools-vocab'
import { toolsSaid } from '@yaks/vocab/tools'
import { token } from '@yaks/graph/sha256'
import { an } from '@yaks/member/seats'
import { RAN } from '@yaks/platform/operator-timing'
import { managedBrowserTools } from './managed-browser-tools.ts'
import { transferTool } from './app-transfer.ts'
import { proposalTools } from './app-proposals.ts'
import { friendTools } from './friends.ts'
import { permit } from './newcomer.ts'
import { hostedFeedback } from './feedback.ts'
import { toBase64 } from '@yaks/fp'
import { decodeHTML } from 'entities'
import { tested } from './app-test.ts'
import { FILE_BYTES } from '@yaks/code-mode'
import { groupBy, size } from '@yaks/fp'
import { type LinkRewriter, pageLinks } from '@yaks/platform/page-links'
import { merges } from './build-door.ts'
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
import type { Reload } from '@yaks/platform'
import type { Rows } from '@yaks/platform/draft-merge'
import { configured } from '@yaks/platform/app-worker-config'
import { type Config } from '@yaks/platform/app-worker-config'
import { boundOf } from '@yaks/platform/app-bindings'
import { bindingLines } from '@yaks/platform/app-worker-deploy'
import {
  bodyOf,
  holding as heldUpTo,
  type Objects,
  PIECE,
  prefixed,
  type Put,
  stored as streamedTo,
} from '@yaks/blob'
import { Untaken } from '@yaks/blob/upload'
import { belowFloor, uploaded } from './uploads.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { viewOf } from '@yaks/platform/release-files'
import { CallError } from '@yaks/tools'
import { derivedEid } from '@yaks/graph'
import { repairManifest, VOCABS } from '@yaks/platform/manifest'
import { mode } from '@yaks/member'
import { mimeOf, sourceOnly, whereIn } from './files.ts'
import { entryPages } from '@yaks/platform/files'
import { glance, perusal, peruse } from './files_read.ts'
import { appStore, daysLeft, type Listing, mailbox, url } from './directory.ts'
import type { Access, App, Role, Space } from '@yaks/platform/directory-types'
import { unbranched, watching } from './preview.ts'
import { overBudget } from '@yaks/platform/directory-pages'
import { appFolder, landed, listing, sandboxPath } from '@yaks/platform/ship'
import { metaOf } from '@yaks/platform/meta'
// Only functions, and only ever called: tools.ts and standing.ts are a
// cycle through declared.ts, so nothing from there may be read while this
// module's own body runs.
import { subdomainBox } from './space-mail.ts'
// The gallery is its own part (gallery.ts): the two stamps, the letter that
// carries the decision, and the listing every door here reads.
import { expecting } from '@yaks/platform/gallery-review'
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
import { platformFee, selling } from './sell.ts'
import { rate } from '@yaks/platform/fee'
import { plans } from './payments.ts'
import { billedTo } from '@yaks/platform/billing'
import { perUnit } from '@yaks/platform/price'
import { spaceHost } from '@yaks/platform/host'
import { styleGuideRead } from '@yaks/platform/routes'
import { fileAppMatches } from '@yaks/platform/names'
import { fileOperation, writesFiles } from '@yaks/platform/file-operation'
import { part, type Progress } from '@yaks/effects/progress'
import { type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { type Clock, clock } from '@yaks/workerd/timing'
import { type Edit, patching } from '@yaks/platform/app-patch'
import { countedIn } from './unseen.ts'
import { scheduleUse } from './used.ts'
import { countedSpend } from './meter.ts'
import { count } from '@yaks/text/money'
import {
  billing,
  gauged,
  type Held,
  heldAloud,
  refusedSpend,
  standingOf,
} from '@yaks/platform/standing'
import { monthOf, requestUnits } from '@yaks/platform/meter'
import { holding } from './held.ts'
import { aloud, peopleOwned, shown } from './people.ts'
import {
  latest,
  releaseMessage,
  TURN,
  unfenced,
  unheld,
} from '@yaks/platform/release-record'
import {
  addressed,
  type Files,
  noFile,
  noted,
  own,
  recent,
  releases,
  SHA,
  type Version,
} from '@yaks/platform/versions'
import { digest } from '@yaks/graph/sha256'
import { hashed } from '@yaks/platform/written'
import {
  crossedPaths,
  draftDeleted,
  draftPaths,
  draftWords,
  pathWords,
  toolDraft,
} from '@yaks/platform/draft-choice'
import {
  anew,
  type AppDraft,
  type Change,
  deleting,
  discarded,
  type Draft,
  drafting,
  draftsOf,
  type DraftTarget,
  goingBack,
  history,
  keptFile,
  modifying,
  NEW,
  ownBy,
  releasing,
  replaced,
  restoring,
  selecting,
  served,
  shipping,
  strangers,
  when,
  whichDraft,
  type Written,
} from '@yaks/platform/written'
import {
  accounted,
  admin,
  apart,
  type Args,
  byCaller,
  type Ctx,
  inApp,
  inAppFiles,
  inSpace,
  noApp,
  type Out,
  ownSpace,
  reacquire,
  runOf,
  seatIn,
  type Shape,
  SPACE,
  spaceRestoreHint,
  type Tool,
} from './tool.ts'
import { asCaller } from '@yaks/platform/caller'
import {
  bytesOf,
  flag,
  integerIn,
  refuse,
  rejected,
  SAFE_NONNEGATIVE,
  SAFE_POSITIVE,
  str,
  text,
} from '@yaks/tools/arguments'
import { type Row, worded } from './tool-words.ts'
import type { Need } from '@yaks/platform/operator-route'
import { background, caught } from '@yaks/workerd/defects'
import { apart as behind } from '@yaks/workerd/hops'
import { step } from './funnel.ts'
import { sampleProgress } from '@yaks/platform/visits'
import { Stale } from '@yaks/graph/errors'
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

// Whom a funnel step the caller takes is for, and the campaign it counts
// under (funnel.ts `step`).
let stepper = (ctx: Ctx) => ctx.dir.stepper(ctx.person)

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

// What app_files does to a file, in the order an app is built, and what each
// takes: the op's schema and its refusal both say them from here.
let TAKES: Record<string, string> = {
  list: 'an optional draft',
  read: 'path, paths, or neither for every text file',
  write: 'path and content (base64 for bytes), or files: [{path, content}, …]',
  patch: 'path, find and replace, or edits: [{path, find, replace}, …]',
  fetch: 'path and url',
  delete: 'path',
  history: 'path',
  restore: 'path with optional sha or at, or no path to undo the last write',
  discard: 'draft when several drafts are open',
  describe: 'a short title and explanation in message',
}
let OPS = Object.keys(TAKES)
let DEFAULT_OP = 'A call with app and optional space or draft lists files. ' +
  'Omit op to read by path or paths, write with content or files, or patch with find and replace or edits.'

// The names a caller that meant `content` sends it under.
let CONTENTISH = ['contents', 'text', 'body', 'code', 'source', 'html', 'data']

// The refusal of a call with no op and nothing to write (the schema refuses an
// op it does not list): the likely fix first, read off what the call did send,
// then any argument the tool has no use for, since a caller that left the op
// out has often guessed a name too (`contents` for `content`).
let opless = (args: Args) => {
  let stray = Object.keys(args).filter((k) => !Object.hasOwn(fileInputs, k))
  let unused = stray.length ? ` app_files takes no ${stray.join(', ')}.` : ''
  let meant = args.edits != null || args.find != null || args.replace != null
    ? 'patch'
    : args.url != null
    ? 'fetch'
    : args.paths != null
    ? 'read'
    : args.sha != null || args.at != null
    ? 'restore'
    : null
  if (meant) {
    return `Set op: '${meant}'. ${meant} takes ${TAKES[meant]}.`
  }
  let named = stray.find((k) => CONTENTISH.includes(k))
  if (named) {
    return `Send the file's text as content, not ${named}: a write takes ` +
      `${TAKES.write}, and may leave op out.${unused}`
  }
  return DEFAULT_OP + ' The available operations are ' +
    OPS.map((op) => `${op} (${TAKES[op]})`).join('; ') +
    `.${unused}`
}

// Give a terse argument refusal the shape its op takes (T-1031).
// A refusal with its own recovery already says what to send.
let fileReadAdvice = (run: Tool['run']): Tool['run'] => async (ctx, args) => {
  try {
    return await run(ctx, args)
  } catch (error) {
    let op = opOf(args)
    if (!overBudget(error) || !['list', 'read'].includes(op)) {
      throw error
    }
    let { space, app, draft, path, paths, encoding, offset } = args
    let at = { space, app, draft }
    let call = (input: Args) =>
      'app_files ' + JSON.stringify({ ...at, ...input })
    let asked = typeof path == 'string'
      ? path
      : Array.isArray(paths)
      ? paths[0]
      : undefined
    let same = call({ op: args.op, path, paths, encoding, offset })
    let detail = op == 'read' && paths == null && path != null
      ? `Retry when the Store's other reads finish with ${same}.`
      : op == 'read' && asked
      ? `Read one path at a time, starting with ${
        call({ op: 'read', path: asked })
      }.`
      : op == 'list'
      ? `Retry the listing when the Store's other reads finish with ${same}.`
      : `List the paths with ${
        call({ op: 'list' })
      }, then pass one path per read.`
    throw new CallError(
      'Refused',
      'Query page exceeds the Store read budget.',
      detail,
    )
  }
}

let shaped = <T extends Pick<Tool, 'run'>>(tool: T): T => ({
  ...tool,
  run: async (ctx, args) => {
    try {
      return await tool.run(ctx, args)
    } catch (e) {
      let op = opOf(args)
      if (!(e instanceof CallError) || e.code != 'arguments' || e.detail) {
        throw e
      }
      // Which space was meant is no question about what the op takes.
      if (e.summary.startsWith('space: ')) throw e
      if (!OPS.includes(op) || e.summary.includes(TAKES[op])) throw e
      throw new CallError(
        'arguments',
        `${e.summary} — ${op} takes ${TAKES[op]}`,
        e.detail,
      )
    }
  },
})

// The draft a call names (written.ts `chosen`), or none for the caller's own.
let draftArg = (args: Args) =>
  args.draft == null ? null : text(args.draft, 'draft')

// The answer to a write of several drafts (`fannedAt`): the files they share,
// each draft's id with its own files, and what each next step takes.
let fannedOut = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  shared: { path: string; bytes: Uint8Array }[],
  fan: { path: string; bytes: Uint8Array }[][],
  c: Clock,
  asked: DraftTarget,
) => {
  let { sent, each, drafts } = await fannedAt(
    draftHost(ctx.env),
    ctx.dir,
    space,
    app,
    who,
    shared,
    fan,
    c,
    asked,
    ctx.call,
  )
  let said = (fs: typeof sent) =>
    fs.map((f) => `${f.path} — ${stored(f.path, f.bytes, f.sha)}`).join('\n')
  let ids = drafts.filter((d): d is string => !!d)
  return {
    text: `wrote ${ids.length} drafts of ${space.slug}/${app.slug}` +
      (sent.length ? `; shared by all:\n${said(sent)}` : ':') + '\n' +
      drafts.map((d, i) =>
        d
          ? `draft ${d}:\n${said(each[i])}`
          : `drafts[${i}] changed nothing the drafts started from, so ` +
            'opened no draft'
      ).join('\n') +
      "\napp_preview with draft: '<id>' shows one; decision_new with a " +
      "choice per draft, its shows the draft's id, asks the person which; " +
      "app_deploy with draft: '<id>' releases the one chosen.",
    space,
    value: { drafts: ids },
  }
}

export let opOf = fileOperation

// A list argument, forgiving of a model that sends one id bare: a string
// and a list of one mean the same thing, and refusing the string would only
// teach the agent to guess again.
let list = (v: unknown, what: string) =>
  v == null ? [] : (Array.isArray(v) ? v : [v]).map((one) => text(one, what))

/** The app calls that can use platform-admin standing. The connector's
 * early lookup must ask with the same standing as the tool. */
export let appAdminStanding = (name: string, args: Args): boolean => {
  if (name == 'app_files') return !writesFiles(opOf(args))
  if (name == 'app_errors') return !errorSelection(args)
  if (name == 'app_deploy') return args.clean_page_links != null
  return name == 'app_versions'
}

let decoder = new TextDecoder()
let decoded = (bytes?: Uint8Array) => decoder.decode(bytes)

let filePath = (value: unknown, field = 'path') => {
  if (typeof value == 'string' && value) return value
  throw refuse(
    'arguments',
    `${field} is required. Set ${field} to a file path relative to the app root, such as 'index.html'.`,
  )
}

// The many-file form of a write: `files: [{path, content}]`, so an app is one
// call and not one call per file (C-32624 item 5). Each refusal says which
// entry was wrong, since the model sent them all at once.
let files = (
  v: unknown,
  name = 'files',
): { path: string; bytes: Uint8Array<ArrayBuffer> }[] => {
  if (v == null) return []
  if (!Array.isArray(v)) {
    throw refuse('arguments', `${name}: a list of {path, content}`)
  }
  return v.map((one, i) => {
    if (!one || typeof one != 'object') {
      throw refuse('arguments', `${name}[${i}]: {path, content}`)
    }
    let f = one as Record<string, unknown>
    return {
      path: filePath(f.path, `${name}[${i}].path`),
      bytes: bytesOf(f, `${name}[${i}].`),
    }
  })
}

// One entry is a plain write. With several, each entry has its own draft.
let entries = (v: unknown) => {
  if (v == null) return []
  let say =
    'drafts takes one to four entries, each {files: [{path, content}, …]}'
  if (!Array.isArray(v) || !v.length) {
    throw refuse('arguments', say)
  }
  if (v.length > 4) {
    throw refuse(
      'arguments',
      'drafts takes at most four entries per call. Send the rest in later ' +
        'calls with draft: new to start those drafts from the live files.',
    )
  }
  return v.map((one, i) => {
    let own = files(
      (one as Record<string, unknown> | null)?.files,
      `drafts[${i}].files`,
    )
    if (!own.length) throw refuse('arguments', `drafts[${i}]: ${say}`)
    return own
  })
}

let rowCount = (n: number | null) => n == null ? 'rows' : plural(n, 'row')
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

// The release row is also the receipt for this invocation. Its identity is
// fixed before work starts, but the row exists only if the release commits.
let deployReceipt = (call: string) => derivedEid(`app-deploy:${call}`)

// The name the fence of this invocation's release carries, so its recovery
// lifts the fence a run that died left (versions.ts `unheld`).
let deployHolder = (call: string) => derivedEid(`app-deploy-fence:${call}`)

let deployedAnswer = (
  ctx: Ctx,
  space: Space,
  app: App,
  version: number,
  draft?: string | null,
  said = '',
  serves?: string,
): Out => ({
  text:
    `deployed ${space.slug}/${app.slug} v${version}${
      draft ? ` from draft ${draft}` : ''
    }: ${url(space, app, ctx.env)}` + said,
  space,
  value: {
    deployed: true,
    version,
    ...serves && { serves },
    ...draft && { draft },
  },
})

let repairVocab = async (ctx: Ctx, args: Args): Promise<Out> => {
  if (!await admin(ctx)) throw refuse('access', 'platform admin required')
  let base = args.base
  if (!integerIn(base, SAFE_POSITIVE)) {
    throw refuse('arguments', 'base is the live version to repair')
  }
  let message = args.message === undefined
    ? undefined
    : releaseMessage(args.message, 'message')
  let source = repairManifest(text(args.repair_vocab, 'repair_vocab'))
  let { space, app, who, store } = await inApp(ctx, args, true, true)
  let raw = r2RawObjects(ctx.env.BLOBS)
  let [file] = await hashed([{
    path: 'vocab.json',
    bytes: new TextEncoder().encode(source),
  }])
  let { version, said } = await released(
    releaseHost(ctx),
    space,
    app,
    who,
    store,
    {
      expectedVersion: base,
      message,
      patience: TURN,
      repair: true,
      over: async (live) => {
        if (VOCABS.some((path) => path in live)) {
          throw refuse(
            'conflict',
            'the live release already has a vocabulary file',
          )
        }
        let full = await fullAt(ctx.env, space, [file])
        if (full) throw refuse('space_full', full)
        await raw.put(addressed(file.sha), file.bytes)
        return { ...live, [file.path]: file.sha }
      },
    },
  )
  return {
    text: `repaired ${space.slug}/${app.slug} v${version}${said}`,
    space,
    value: { deployed: true, version },
  }
}

declare let HTMLRewriter: { new (): LinkRewriter }

let cleanLinks = async (ctx: Ctx, args: Args): Promise<Out> => {
  if (!await admin(ctx)) throw refuse('access', 'platform admin required')
  let { space, app, who, store } = await inApp(ctx, args, true, true)
  let base = app.version ?? 0
  let raw = r2RawObjects(ctx.env.BLOBS)
  let live = await served(raw, app, ctx.env)
  let paths = own(Object.keys(live))
  let read = async (path: string) =>
    live[path] ? await raw.read(addressed(live[path])) : null
  let { config } = await configured(read)
  let mount = url(space, app, ctx.env)
  let slug = `${app.slug}/`
  let hosts = paths.some((p) => /\.html$/i.test(p))
    ? await ctx.dir.hosts(space)
    : []
  let mounts = [
    mount,
    ...app.home ? [mount + slug] : [],
    ...hosts.flatMap((host) =>
      host.trashed || host.to
        ? []
        : host.serves == app.eid
        ? [`https://${host.name}/`]
        : host.serves == space.eid
        ? [`https://${host.name}/${app.home ? '' : slug}`]
        : []
    ),
  ]
  let { changes, skipped } = await pageLinks(
    paths,
    config,
    mounts,
    !!app.rooted,
    async (path) => {
      let bytes = await read(path)
      return bytes && decoded(bytes)
    },
    () => new HTMLRewriter(),
    decodeHTML,
  )
  let files = changes.map(({ path, count }) => ({ path, count }))
  let target = `${space.slug}/${app.slug}`
  if (!files.length || args.clean_page_links == 'report') {
    return {
      text: `${target} v${base}: ${files.length} files with legacy page links`,
      space,
      value: { deployed: false, version: base, files, skipped },
    }
  }
  if (args.base != base) {
    throw refuse('stale', `v${args.base} is no longer live`)
  }
  let writes = await hashed(changes.map(({ path, content }) => ({
    path,
    bytes: new TextEncoder().encode(content),
  })))
  let { version, said } = await released(
    releaseHost(ctx),
    space,
    app,
    who,
    store,
    {
      expectedVersion: base,
      message: 'Use extensionless links to app pages',
      patience: TURN,
      repair: true,
      over: async (current) => {
        if (writes.some(({ path }) => current[path] != live[path])) {
          throw refuse('stale', 'the live files changed; read the report again')
        }
        let full = await fullAt(ctx.env, space, writes)
        if (full) throw refuse('space_full', full)
        await Promise.all(
          writes.map(({ sha, bytes }) => raw.put(addressed(sha), bytes)),
        )
        return {
          ...current,
          ...Object.fromEntries(writes.map(({ path, sha }) => [path, sha])),
        }
      },
    },
  )
  return {
    text: `updated ${target} v${version}${said}`,
    space,
    value: { deployed: true, version, files, skipped },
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

// Review the immutable release on offer, never the current draft or the
// live files (which can be deployed without publishing).
let galleryFiles = async (ctx: Ctx, args: Args, op: string): Promise<Out> => {
  if (!await admin(ctx)) {
    throw refuse(
      'access',
      'gallery submission files require the platform admin',
    )
  }
  if (
    !['list', 'read'].includes(op) || args.draft != null ||
    args.encoding != null
  ) {
    throw refuse(
      'arguments',
      'gallery submission files take list or text read only',
    )
  }
  let { space, app } =
    (await ctx.dir.offers()).find(({ space, app }) =>
      space.slug === args.space && app.slug === args.app
    ) ?? {}
  if (!space || !app?.published) {
    throw refuse('conflict', 'No published app to review')
  }
  expecting(app, args.submission)
  let version = app.published.version
  let release = await ctx.dir.deployAt(app, version)
  if (!release) throw refuse('missing', `No retained release v${version}`)
  let files = await releaseFiles(releaseHost(ctx), release)
  let paths = own(Object.keys(files)).sort()
  let heading = `Gallery submission: ${space.slug}/${app.slug} v${version}.`
  if (op == 'list') {
    return {
      text: [heading, ...paths].join('\n'),
      value: { version, paths },
      heard: true,
    }
  }
  let named = [...list(args.path, 'path'), ...list(args.paths, 'paths')]
  let view = viewOf(r2RawObjects(ctx.env.BLOBS), 'review', files)
  let read = await peruse(
    named.length ? named : paths,
    (path) =>
      Object.hasOwn(files, path)
        ? view.open(`review/${path}`)
        : Promise.resolve(null),
  )
  return { text: heading + '\n' + perusal(read), heard: true }
}

// Above the former SDK whole-file ceiling, ship puts data in the app's store.
let SHIP_DRAFT_LIMIT = 32 * 1024 * 1024

let shipBlob = async (
  ctx: Ctx,
  { space, app, who, store }: Awaited<ReturnType<typeof inApp>>,
) => {
  let denied = await belowFloor(ctx.env, space, app, who)
  if (denied) throw refuse('access', denied.message)
  let graph = metaOf(store, await byCaller(ctx, who))
  return async (bytes: Put, path: string) => {
    try {
      let file = await uploaded(ctx.env, space, app, graph, bytes, {
        mime: mimeOf(path),
        name: path.split('/').at(-1)!,
      })
      return {
        url: `${url(space, app, ctx.env)}api/blob/${file.path}`,
        eid: file.sha,
        bytes: file.bytes,
      }
    } catch (e) {
      if (e instanceof Untaken) throw refuse(e.code, `${path}: ${e.message}`)
      let status = (e as { status?: number })?.status
      if (status && status < 500 && !(e instanceof CallError)) {
        throw rejected(status, (e as Error).message)
      }
      throw e
    }
  }
}

/**
 * How big the bytes a path's history names are, as a history says it
 * ("4213 B, "): what the write that left them recorded, and where none did,
 * the bucket's word for one asked to `look`, else nothing.
 */
let sizes =
  (blobs: Objects, rows: Written[]) => async (sha: string, look = false) => {
    let n = rows.find((w) => w.sha == sha && w.size != null)?.size ??
      (look ? (await blobs.open(addressed(sha)))?.size : null)
    return n == null ? '' : `${size(n)}, `
  }

/**
 * Where a file answers once a write has landed, in a sentence: its address,
 * or that it is source only, when the app's wrangler `config` serves a folder
 * (files.ts `servedAt`).
 */
let placing = (ctx: Ctx, space: Space, app: App, config: Config) =>
  whereIn(url(space, app, ctx.env), config)

// The names a caller that meant `find` or `replace` sends them under: another
// editor's words for the same two strings.
let EDITISH: Record<string, 'find' | 'replace'> = {
  old_string: 'find',
  old_str: 'find',
  old: 'find',
  search: 'find',
  new_string: 'replace',
  new_str: 'replace',
  new: 'replace',
  replacement: 'replace',
  with: 'replace',
}

/**
 * A patch's edits, from either form of the call: `edits: [{path, find,
 * replace}]`, or the lone `path`, `find` and `replace` it has always taken.
 * Empty is a legal replacement — it is how a line is removed — so `replace`
 * asks for a string rather than for something.
 */
export let edits = (args: Record<string, unknown>): Edit[] => {
  let one = (f: Record<string, unknown>, at: string) => {
    if (typeof f.replace != 'string') {
      let misnamed = Object.keys(f).filter((k) => Object.hasOwn(EDITISH, k))
      throw refuse(
        'arguments',
        `${at}replace is required: ` +
          (misnamed.length
            ? `send ${
              misnamed.map((k) => `${at}${k} as ${at}${EDITISH[k]}`).join(
                ' and ',
              )
            }`
            : `the text that takes find's place, or '' to remove it`),
      )
    }
    return {
      path: filePath(f.path, `${at}path`).replace(/^\/+/, ''),
      find: text(f.find, `${at}find`),
      replace: f.replace,
      ...f.all != null ? { all: flag(f.all, `${at}all`) } : {},
    }
  }
  if (args.edits == null) return [one(args, '')]
  if (args.all != null) {
    throw refuse(
      'arguments',
      'Put all on each edits entry that should replace every match.',
    )
  }
  if (!Array.isArray(args.edits) || !args.edits.length) {
    throw refuse('arguments', 'edits: a list of {path, find, replace}')
  }
  return args.edits.map((f, i) => {
    if (!f || typeof f != 'object') {
      throw refuse('arguments', `edits[${i}]: {path, find, replace}`)
    }
    return one(f as Record<string, unknown>, `edits[${i}].`)
  })
}

/**
 * A file off the web, for `op: fetch` to write into an app — so vendoring a
 * library is one call and not a transcription of minified code (T-34337).
 *
 * https only: an app is made of bytes somebody can vouch for.
 */
export let fetched = async (said: string, send: typeof fetch = fetch) => {
  let at: URL
  try {
    at = new URL(said)
  } catch {
    throw refuse('arguments', `url: ${said} is not a URL`)
  }
  if (at.protocol != 'https:') {
    throw refuse(
      'arguments',
      `url: https only, not ${at.protocol.replace(':', '')}`,
    )
  }
  let r = await send(at)
  if (!r.ok) throw refuse('arguments', `${at} answered ${r.status}`)
  return {
    // As it arrives: a file larger than a write holds streams to its address.
    body: bodyOf(r),
    // What the response said it is, without its parameters. An app serves
    // the file by its path (files.ts mimeOf), so this is a fact about where
    // the bytes came from — and the sentence to read when a `.js` written to
    // a `.txt` path serves as text.
    mime: (r.headers.get('content-type') ?? '').split(';')[0].trim(),
  }
}

// The same digest a `<script integrity>` attribute wants: base64, not hex.
// So a page that goes on loading the file from a CDN can be pinned to the
// bytes this fetch actually got.
export let sri = (sha: string) =>
  btoa(String.fromCharCode(...sha.match(/../g)!.map((b) => parseInt(b, 16))))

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

/** Discard an open draft and let go of its preview. */
export let discardOpen = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  of: AppDraft,
): Promise<Out> => {
  let paths = draftPaths(await ctx.dir.written(app, of.eid))
  try {
    await discarded(ctx.dir, app, of, who)
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    throw refuse(
      'conflict',
      'The draft or its app changed. Check the open drafts and try again.',
    )
  }
  background(
    unbranched(ctx.env, space, app, of).catch((e) =>
      caught(e, {
        request: 'drop draft branch',
        space: space.slug,
        app: app.slug,
      })
    ),
  )
  return {
    text: `discarded draft ${of.eid} of ${space.slug}/${app.slug}: ` +
      'nothing of it was released. What it wrote stays in each ' +
      `file's history (${paths.join(', ') || 'it wrote nothing'}); ` +
      'op: history and op: restore bring a file back.',
    space,
    value: { discarded: of.eid },
  }
}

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
let bench = async <T>(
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

// What an app's access means where it is felt: what happens when the person
// sends someone the link. Said on every tool that sets it, so the agent can
// repeat it and the person is never surprised by who can act on their app.
// The inviter's own message, where they sent one (T-32963): a line or two
// saying what this is, carried at the top of the invitation. A paragraph, not
// a newsletter — an invitation mails an address the sender chose, so free text
// stays modest, and past the cap it is a refusal rather than a silent trim,
// which would send half a sentence in somebody's name. Control characters go
// because a letter is lines; markup cannot happen at all, since mail.ts
// escapes the whole body into the html part.
// The pages the `guide` tool offers, said two ways: the names alone for the
// The caller's spaces holding a live app at `app`, out of their listing: what
// tool.ts `ownSpace` asks them for.
let holdingIn = (listing: Listing, app: string) =>
  listing.seats.map((s) => s.space).filter((space) =>
    !space.trashed &&
    listing.apps.some((a) =>
      a.space == space.eid && a.slug == app && !a.trashed
    )
  )

// The spaces a person's last listing read the trackers of, with the living
// apps it listed in each, kept by this isolate beside the tracker that
// answered. A tracker is asked by the space's eid, which only the directory's
// answer tells, so the next listing asks these again beside its directory
// read (`trackAhead`), and each space it still lists is answered from that
// reading (hops.ts `recall`). One it no longer lists, or no longer seats the
// person in, is read and never said.
type Tracked = { space: Space; role: Who['role']; apps: string[] }
let trackers = new WeakMap<object, Map<string, Tracked[]>>()

let tracking = (ctx: Ctx, listing: Listing) => {
  let tracker = ctx.env.TRACKER
  if (!tracker) return
  let by = trackers.get(tracker) ?? new Map<string, Tracked[]>()
  trackers.set(tracker, by)
  if (by.size > 1000) by.clear()
  by.set(
    ctx.person,
    listing.seats.flatMap(({ space, role }) => {
      let apps = listing.apps.filter((a) => a.space == space.eid && !a.trashed)
      return apps.length && !space.trashed
        ? [{ space, role, apps: apps.map((a) => a.slug) }]
        : []
    }),
  )
}

// Begin the tracker reads this listing is likely to make: of the space named,
// of the spaces holding the app named, or of every space last listed.
let trackAhead = (ctx: Ctx, space: string | null, app: string | null) => {
  let last = ctx.env.TRACKER && trackers.get(ctx.env.TRACKER)?.get(ctx.person)
  for (let at of last ?? []) {
    let likely = space != null
      ? at.space.slug == space
      : app == null || at.apps.includes(app)
    if (!likely) continue
    void countedIn(ctx.env, at.space, asCaller(ctx, at.role))
      .catch(() => {})
  }
}

/** Whether a space takes payments, as its Selling page says (sell.ts), and
 * what yaks.app keeps of a sale (`cut`). */
let sells = (space: Space, cut: string) => {
  let state = selling(space)
  let kept = space.seller?.house
    ? 'on yaks.app’s own account, with no fee'
    : `yaks.app keeps ${perUnit(cut, 'sale')}`
  return state == 'ready'
    ? `It takes payments, ${kept}.`
    : state == 'setup'
    ? `Selling waits on an owner completing setup at Stripe (space_sell gives the link again); then ${kept}.`
    : `It takes no payments yet (space_sell sets that up on the Plus plan; ${kept}).`
}

/** An app's place among published apps: what it offers others, or what it
 * was installed from. */
let sharing = (app: App) =>
  app.published
    ? `published as ${app.published.name} (version ${app.published.version})`
    : app.installed
    ? `installed from a published app at its version ${app.installed.version}${
      app.installed.sandboxed ? ', walled off' : ''
    }`
    : ''

/** Someone in a space or an app, as app_list answers them (people.ts). */
type Someone = ReturnType<typeof shown>

/** One space as app_list answers it as data, `value.spaces`: everything the
 * listing knows, where its words say only what a person needs. `members`,
 * `invited`, `guests` are there only in a space the caller owns. */
export type Listed = {
  slug: string
  title: string
  url: string
  role: Role
  trashed: { days: number } | null
  apps: {
    slug: string
    title: string
    url: string
    mailbox: string
    version: number
    access: Access
    chat?: App['chat']
    errors: number
    sample?: Progress
    home: boolean
    first?: string[]
    drafts?: string[]
    usage: { requests: number; bytes: number } | null
    // Its share of what the space holds against `standing.limits.bytes` and
    // `.files`: its data and its photos and files (held.ts).
    held: Held
    bindings: {
      name: string
      type: string
      resource: string
      pending: boolean
    }[]
    guests?: Someone[]
    invited?: Someone[]
  }[]
  trash: {
    eid: string
    slug: string
    title: string
    days: number
    held: Held
    drafts?: string[]
  }[]
  members?: Someone[]
  invited?: Someone[]
  standing: ReturnType<typeof standingOf>
  // The caller's own machine answers their Operator turns here: the space's
  // tunnel reaches it and they are the admin who owns it
  // (@yaks/platform/operator-machine `machineFor`), so a client can offer the
  // agent standing there.
  machine?: true
}

// The platform's own rows. The roster every door serves is these plus what
// the plugins bring — `TOOLS`, at the foot of this file.
// The Worker capabilities for app operations that still depend on its host.
let appWork: Record<string, Pick<Tool, 'run' | 'recover'>> = {
  app_preview: {
    run: async (ctx, args) => (await import('./preview.ts')).preview(ctx, args),
  },
  app_test: { run: tested, recover: tested },
  app_files: {
    run: shaped({
      run: fileReadAdvice(async (ctx, args) => {
        let batch = files(args.files)
        let fan = entries(args.drafts)
        let op = opOf(args)
        if (!OPS.includes(op)) throw refuse('arguments', opless(args))
        if (args.submission != null) return await galleryFiles(ctx, args, op)
        let allowMissing = args.allow_missing === true
        if (allowMissing && op != 'list') {
          throw refuse('arguments', 'allow_missing requires a file list')
        }
        if (fan.length && op != 'write') {
          throw refuse('arguments', `drafts: for a write, not op: ${op}`)
        }
        if (
          args.encoding != null &&
          (op != 'read' || args.path == null || args.paths != null)
        ) {
          throw refuse('arguments', 'encoding requires op: read with one path')
        }
        if (
          args.offset != null &&
          (args.encoding != 'base64' || typeof args.offset != 'number' ||
            !Number.isSafeInteger(args.offset) || args.offset < 0)
        ) {
          throw refuse(
            'arguments',
            'offset takes a nonnegative integer for a base64 read.',
          )
        }
        let c = ctx.clock ?? clock()
        // Reading is the platform admin's in every space, the way the graph
        // tier is: a gallery code review reads a stranger's files (gallery.ts).
        let write = writesFiles(op)
        let { space, app, who } = await c.time(
          'inApp',
          () => inAppFiles(ctx, args, write, allowMissing),
        )
        if (!app) {
          return {
            text: `No app at ${space.slug}/${args.app}.`,
            space,
            value: { missing: true },
          }
        }
        let blobs = r2RawObjects(ctx.env.BLOBS)
        // `draft: 'new'` opens the draft named for this call, so the call run
        // again after it was cut off lands in it (written.ts `anew`).
        let id = draftArg(args)
        let retry = (draft: string) =>
          `app_files ${
            JSON.stringify({
              space: space.slug,
              app: app.slug,
              op: write ? 'list' : op,
              ...op == 'read' || op == 'history' ? { path: args.path } : {},
              ...op == 'read'
                ? {
                  paths: args.paths,
                  encoding: args.encoding,
                  offset: args.offset,
                }
                : {},
              draft,
            })
          }`
        let choose = (id?: string | null) =>
          toolDraft(
            retry,
            id,
            ctx.env.CLOCK,
            write
              ? `Inspect a draft with app_files op: "list" below. To apply your change, retry your original app_files call with op: "${op}" and add the chosen draft id as "draft", keeping its other arguments. To start separate work from live, use "draft": "new".`
              : undefined,
            ownBy(who),
            !write
              ? {
                onAmbiguity: op == 'list',
                latestOwn: op == 'read' || op == 'history',
                retry: retry(NEW),
              }
              : undefined,
          )
        let asked = id == NEW
          ? anew(NEW, ctx.fileDraftCall ?? ctx.call)
          : choose(id)
        let heldBy = (d: AppDraft | null) => d ? choose(d.eid) : asked
        // A path as the app names it: written.ts keys the draft by app-relative
        // paths, and a leading slash names the same file.
        let named = (path: string) => path.replace(/^\/+/, '')
        // Reuse the draft read for operations that also display open drafts.
        let reading: Promise<AppDraft[]> | undefined
        let drafts = () => reading ??= draftsOf(ctx.dir, app)
        let mine = async () =>
          selecting(ctx.dir, app, await drafts(), who, asked)
        let writing: Promise<Written[]> | undefined
        let writes = () => writing ??= ctx.dir.written(app)
        // Whether a read answers words from outside the space, so the turn
        // hears them (operator.ts `OWN_WORDS`, T-3462): bytes an installed
        // copy's publisher in another space released, or a file no member
        // wrote (`strangers`); a copy's release words, or a given app's from
        // before it came; any file the admin reads in a space they hold no
        // seat in. Its members' files are its own. What it reads of the
        // directory waits on no file, so a read starts it (`around`) beside its
        // own reads, and answering costs no round trip of its own; a read
        // that ends before answering leaves its failure unheard.
        let of = app.installed?.of
        let facts = () =>
          Promise.all([
            ctx.dir.members(space),
            writes(),
            ctx.dir.given(app),
            of ? ctx.dir.appAt(of) : null,
            of ? ctx.dir.deploys({ eid: of }) : [],
          ])
        let facing: ReturnType<typeof facts> | undefined
        let around = () => facing ??= facts()
        let outside = async (files: Files, said: Version[] = []) => {
          let [members, rows, given, source, theirs] = await around()
          let ours = new Set([...members, ctx.person])
          let from = source?.space.eid != space.eid ? theirs : []
          let copied = from.length > 0 || !!given
          return (!!who.administrative && !members.includes(ctx.person)) ||
            strangers(
              files,
              rows,
              (by) => ours.has(by),
              copied,
              from.map((v) => v.files),
            ) ||
            said.some((v) => from.length > 0 || !!given && v.at <= given)
        }
        // The draft names every file it holds by sha (written.ts), so listing,
        // comparing and finding a file read no bytes; only a file asked for
        // whole is read, from its content address.
        let draft = () =>
          c.time(
            'draft',
            () => drafting(blobs, ctx.dir, app, mine()),
          )
        let at = (d: Draft, path: string) => `${d.root}/${path}`
        let selectedDraft = (d: Draft) => d.of?.eid ?? (id == NEW ? id : null)
        let missing = (
          d: Draft,
          path: string,
          where?: string,
          create?: Record<string, unknown>,
        ) => {
          let tree = d.of
            ? `draft ${d.of.eid}`
            : app.version
            ? `live v${app.version}`
            : `unreleased ${app.slug}`
          let draft = selectedDraft(d)
          return noFile(
            path,
            own(Object.keys(d.files)),
            tree,
            { space: space.slug, app: app.slug, draft: draft ?? NEW },
            where,
            create,
          )
        }
        if (op == 'describe') {
          let of = await mine()
          if (!of) {
            throw refuse('missing', 'There is no open draft to describe.')
          }
          let message = releaseMessage(args.message, 'message')
          await ctx.dir.stamp({
            entities: [{
              entity: { eid: of.eid },
              app_draft: { message },
              $was: { app_draft: { app: token(app.eid) } },
            }],
          }, vouched(who))
          return {
            text: `Described draft ${of.eid}.`,
            space,
            value: { draft: of.eid, message },
          }
        }
        if (op == 'discard') {
          // A released draft's preview rows its release left on the branch go
          // with their branch (draft-merge.ts `keptDiscarded`).
          let named = draftArg(args)
          let kept = named && named != NEW
            ? await ctx.dir.draftRows(app, named)
            : null
          if (kept) {
            let { keptDiscarded } = await import('@yaks/platform/draft-merge')
            await keptDiscarded(merges(ctx.env, ctx.dir), space, app, kept, who)
            return {
              text: `discarded the ${rowCount(kept.rows)} released draft ` +
                `${named}'s preview left on its branch of ` +
                `${space.slug}/${app.slug}; the live app never had ` +
                them(kept.rows),
              space,
              value: { discarded: named, rows: kept.rows },
            }
          }
          let all = await drafts()
          let of = await mine()
          if (!of) {
            throw refuse(
              'missing',
              `no open draft of ${space.slug}/${app.slug} ` +
                `to discard${all.length ? `; ${whichDraft(all)}` : ''}`,
            )
          }
          return await discardOpen(ctx, space, app, who, of)
        }
        if (op == 'list') {
          around().catch(() => {})
          let [d, notes, head, rows] = await Promise.all([
            draft(),
            ctx.dir.deployNotes(app),
            ctx.dir.deployHead(app),
            writes(),
          ])
          let live = head.live
          let files: Files = Object.fromEntries(
            Object.entries(d.files).filter(([path]) => own([path]).length),
          )
          let paths = Object.keys(files).sort()
          // Against the release that serves, not the version's row: a remake
          // writes its own lock into the release it makes (esbuild.ts), which
          // the version it remade keeps naming the lock it replaced.
          let unreleased = !live || d.unreleased
          let version = app.version ?? 0
          let { config } = await configured((p) =>
            p in files ? d.view.read(at(d, p)) : Promise.resolve(null)
          )
          let { dir, source } = sourceOnly(config, paths)
          let said = noted(notes)
          // Each open draft as who holds it, which paths it changed and since
          // when: the presence of everyone else editing the app (D-414), which
          // nobody locks.
          let wrote = (eid: string) => rows.filter((w) => w.draft == eid)
          let of = d.of
          let others = (await drafts()).filter((o) => o.eid != of?.eid)
          let names = new Map(
            await Promise.all(
              [...new Set(others.flatMap((o) => o.by ? [o.by] : []))].map(
                async (by) =>
                  [by, (await ctx.dir.nameAt(by)) ?? 'someone'] as const,
              ),
            ),
          )
          let held = (o: AppDraft) =>
            o.by ? `${names.get(o.by)}${o.via ? "'s agent" : ''}` : 'no author'
          let ours = of ? draftPaths(wrote(of.eid)) : []
          // A path it wrote and then took back, such as a file it added and
          // deleted, is no difference from live, and is said apart.
          let differs = ours.filter((p) => d.live[p] != d.files[p])
          let undone = ours.filter((p) => !differs.includes(p))
          let gone = ours.filter((p) => !d.files[p])
          let base = of?.base ?? version
          // A release since the draft opened that touched a path it changed
          // too: what the draft would put back over, said before it does.
          let crossed = of && ours.length && app.version &&
              (of.base ?? 0) < app.version
            ? crossedPaths(
              ours,
              of.base,
              app.version,
              (await Promise.all([
                of.base ? ctx.dir.deployAt(app, of.base) : null,
                ctx.dir.deployAt(app, app.version),
              ])).filter((v) => v != null),
            )
            : []
          // Every fact in the value said in the words too: claude.ai's model
          // reads only the words, and app_deploy's base is the draft's.
          return {
            text: [
              ...paths.length
                ? paths.map((path) => `${path} — sha256 ${files[path]}`)
                : ['(no files)'],
              ...dir
                ? [
                  `The app serves ${dir}/; these are source only, not on the ` +
                  `web: ${source.join(', ') || '(none)'}`,
                ]
                : [],
              !of
                ? id == NEW
                  ? live
                    ? `These are live v${version}.`
                    : 'Nothing is released yet.'
                  : live
                  ? `These are live v${version}.` +
                    (others.length
                      ? ' Pass a draft ID below to open its files.'
                      : ' A write opens a draft.')
                  : 'Nothing is released yet, and this conversation has no ' +
                    'draft of the app; its first write opens one.'
                : !live
                ? `Nothing is released yet. Draft ${of.eid} holds these: ` +
                  `app_deploy(draft: '${of.eid}') releases it.`
                : unreleased
                ? `Draft ${of.eid} differs from live v${version} in ${
                  pathWords(differs, gone).join(', ') || 'nothing it wrote'
                }; app_deploy(draft: '${of.eid}', base: ${base}) releases it.`
                : `Draft ${of.eid} is live v${version}, with nothing unreleased.`,
              ...live && undone.length
                ? [
                  `Written in this draft but now the same as live: ${
                    pathWords(undone, gone).join(', ')
                  }.`,
                ]
                : [],
              ...crossed.length
                ? [
                  `A release since this draft's base v${base} changed ${
                    crossed.join(', ')
                  }, which this draft changed too: read them before releasing.`,
                ]
                : [],
              ...others.length
                ? [
                  'Other open drafts:',
                  ...others.map((o) =>
                    `- ${o.eid} · ${held(o)} · ${
                      draftWords(wrote(o.eid)).join(', ') || 'nothing written'
                    }${o.at ? ` · since ${o.at}` : ''}${
                      o.behind ? ` · left behind by live v${version}` : ''
                    }`
                  ),
                ]
                : [],
              ...said.length ? ['', recent(said)] : [],
            ].join('\n'),
            space,
            value: {
              files: paths.map((path) => ({ path, sha: files[path] })),
              unreleased,
              version,
              draft: of?.eid ?? null,
              ...of ? { base } : {},
              drafts: [...of ? [of] : [], ...others].map((o) => ({
                draft: o.eid,
                by: o.by,
                via: o.via,
                at: o.at,
                ...o.behind ? { behind: true } : {},
                paths: draftPaths(wrote(o.eid)),
                deleted: draftDeleted(wrote(o.eid)),
                ...o == of ? { yours: true } : {},
              })),
              ...dir && { serves: dir, sourceOnly: source },
              releases: releases(said),
            },
            ...await outside(files, said) ? { heard: true as const } : {},
          }
        }
        // One path is that file whole, as what it is (files_read.ts `glance`):
        // text as its text, a picture as one. Several, or none, is the
        // app read back in one call (files_read.ts): what an assistant coming
        // back to an app needs before it changes anything (T-124200). The text
        // rides in the value too, for a program: the words can carry more than
        // the file (the unseen block), and `yak admin push` merges copy.json.
        if (op == 'read' && args.path != null && args.paths == null) {
          around().catch(() => {})
          let d = await draft()
          let path = named(filePath(args.path))
          let binary = args.encoding == 'base64'
          let opened = binary ? await d.view.open(at(d, path)) : null
          let bytes = binary ? null : await d.view.read(at(d, path))
          if (!bytes && !opened) {
            let draft = selectedDraft(d)
            let paths = own(Object.keys(d.files))
            let pages = path == 'index.html' && paths.length
              ? entryPages(
                (await configured((p) => d.view.read(at(d, p)))).config,
                paths,
              )
              : []
            let guide = styleGuideRead('GET', `/${path}`)
            let next = guide
              ? 'This call opens the app’s style guide, which can be generated from its styles.\napp_preview ' +
                JSON.stringify({
                  space: space.slug,
                  app: app.slug,
                  path: 'style-guide/',
                  draft: d.of?.eid ?? null,
                  screenshot: false,
                }) + '\n'
              : pages.length
              ? `Read ${pages.slice(0, 5).join(', ')} for an existing page.\n`
              : draft == NEW && !paths.length
              ? 'A write opens the new draft and saves its first file.\n'
              : ''
            let create = {
              space: space.slug,
              app: app.slug,
              draft: draft ?? NEW,
              op: 'write',
              path,
              content: '<file text>',
            }
            throw new CallError(
              'missing',
              missing(d, path, undefined, create),
              next.trimEnd() || undefined,
            )
          }
          if (opened) {
            let offset = args.offset as number | undefined
            let retry = (offset: number) =>
              'app_files ' + JSON.stringify({
                space: space.slug,
                app: app.slug,
                draft: selectedDraft(d) ?? NEW,
                op: 'read',
                path,
                encoding: 'base64',
                offset,
              })
            let tooLarge = () =>
              new CallError(
                'limit',
                'A base64 read can hold at most 1 MiB.',
                `${path} is ${opened.size} bytes. Read its first byte range with ${
                  retry(0)
                }. ` +
                  'Continue with each returned next_offset and join the decoded bytes.',
              )
            if (offset == null && opened.size > FILE_BYTES) throw tooLarge()
            if (offset != null && offset >= opened.size) {
              throw refuse(
                'arguments',
                `Offset ${offset} is outside ${path} (${opened.size} bytes). Start with ${
                  retry(0)
                }.`,
              )
            }
            let end = Math.min(opened.size, (offset ?? 0) + FILE_BYTES)
            let data = await heldUpTo({
              size: end - (offset ?? 0),
              stream: await opened.read(
                offset == null ? undefined : { from: offset, to: end - 1 },
              ),
            }, FILE_BYTES)
            if (!(data instanceof Uint8Array)) {
              await data.stream.cancel()
              throw tooLarge()
            }
            return {
              text: `Read ${path} as base64 (${size(data.byteLength)}).` +
                (offset != null && end < opened.size
                  ? ` Continue with ${retry(end)}.`
                  : ''),
              space,
              value: {
                base64: toBase64(data),
                size: data.byteLength,
                ...offset == null ? {} : {
                  offset,
                  sha: d.files[path],
                  total_size: opened.size,
                  next_offset: end < opened.size ? end : null,
                },
                version: app.version ?? 0,
              },
              ...await outside({ [path]: d.files[path] })
                ? { heard: true as const }
                : {},
            }
          }
          let { text: said, value, images } = await glance(path, bytes!)
          return {
            text: said,
            space,
            value: { version: app.version ?? 0, ...value },
            ...images ? { images } : {},
            ...await outside({ [path]: d.files[path] })
              ? { heard: true as const }
              : {},
          }
        }
        // The releases' own words come with it: what the agents before this one
        // changed and why, so it builds on them rather than over them.
        if (op == 'read') {
          around().catch(() => {})
          let [d, all] = await Promise.all([draft(), ctx.dir.deployNotes(app)])
          let asked = [...list(args.path, 'path'), ...list(args.paths, 'paths')]
            .map(named)
          let paths = asked.length ? asked : own(Object.keys(d.files)).sort()
          let read = await peruse(paths, (path) => d.view.open(at(d, path)))
          let version = app.version ?? 0
          let said = noted(all)
          return {
            text: [perusal(read, version), recent(said)].filter(Boolean)
              .join('\n\n'),
            space,
            value: {
              files: read.files.map(({ path, sha, size }) => ({
                path,
                sha,
                size,
              })),
              unread: read.unread,
              version,
              releases: releases(said),
            },
            ...await outside(
                Object.fromEntries(read.files.map((f) => [f.path, f.sha])),
                said,
              )
              ? { heard: true as const }
              : {},
          }
        }
        if (op == 'delete') {
          let path = named(filePath(args.path))
          // A delete takes bytes away like a write does, so it keeps them the
          // same way: the file's last write stays in its history the moment it
          // stops being a file, and op restore brings it back (T-34508). One
          // sent again after it landed finds the draft's own delete and says so.
          let { value: gone, draft: into, drafts: open } = await modifying(
            blobs,
            ctx.dir,
            space,
            app,
            who,
            (d, _app, attempt) => Promise.resolve(deleting(d, path, attempt)),
            watching(ctx.env, space, app, ctx.person),
            asked,
          )
          if (!who.administrative) scheduleUse(ctx.env, app.eid)
          return {
            text: `${gone ? 'deleted' : 'already deleted'} ${path} — ` +
              `app_files(app: '${app.slug}', op: 'restore', path: '${path}') ` +
              'brings it back; staged for app_deploy' +
              landedIn(app, who, into, open),
            space,
            value: { draft: into },
          }
        }
        // What this file has been (T-34508): what each write to it the app
        // keeps took away, newest first, each a sha whose bytes are still
        // stored. `now` is at the top because "what is there this second" is
        // half of what somebody reading a history is trying to work out.
        if (op == 'history') {
          let path = named(filePath(args.path))
          let [d, all] = await Promise.all([
            draft(),
            history(ctx.dir, app, path),
          ])
          let now = d.files[path] ?? null
          let gone = replaced(all)
          let sized = sizes(blobs, all)
          let name = async (by: string | null) =>
            (by && await ctx.dir.nameAt(by)) || by || 'someone'
          return {
            text: [
              `${path} in ${space.slug}/${app.slug}:`,
              now
                ? `now — ${await sized(now, true)}sha256 ${now}`
                : 'now — no file there',
              ...await Promise.all(
                gone.map(async (w) =>
                  `- until ${w.at} — ${await sized(
                    w.sha,
                  )}sha256 ${w.sha}, by ${await name(w.by)}`
                ),
              ),
              gone.length
                ? `app_files(app: '${app.slug}', op: 'restore', path: ` +
                  `'${path}') puts back the newest of those; sha or at names ` +
                  'another'
                : 'Nothing has replaced it, so there is nothing to put back.',
            ].join('\n'),
            space,
            value: { now, replaced: gone },
          }
        }
        // And putting one back, as a new write naming the sha it held, so what
        // it replaces is kept in turn and a restore can be undone by another.
        // No bytes move: they are already at their address.
        // Going back, with no path named: every file the app's newest standing
        // write changed returns to what it replaced, as one write.
        if (
          op == 'restore' && args.path == null && args.sha == null &&
          args.at == null
        ) {
          // Going back walks the writes released and this draft's own, never
          // another open draft's.
          let [rows, of] = await Promise.all([ctx.dir.written(app), mine()])
          let others = new Set(
            (await drafts()).filter((o) => o.eid != of?.eid).map((o) => o.eid),
          )
          let back = goingBack(
            rows.filter((w) => !w.draft || !others.has(w.draft)),
          )
          if (!back) {
            throw refuse(
              'missing',
              `nothing to go back to in ${space.slug}/${app.slug} — no write ` +
                'it keeps still stands',
            )
          }
          for (let change of back.changes) {
            if (change.sha) {
              change.sha = await keptFile(
                ctx.env,
                rows,
                change.path,
                change.sha,
              )
            }
          }
          let gone = (await Promise.all(
            back.changes.map(async (c) =>
              c.sha && !await blobs.has(addressed(c.sha)) ? [c.path] : []
            ),
          )).flat()
          if (gone.length) {
            throw refuse(
              'missing',
              `the bytes ${gone.join(', ')} held before ${back.at} are no ` +
                'longer kept — the history goes back 30 days',
            )
          }
          let { config, draft: into, drafts: open } = await drafted(
            draftHost(ctx.env),
            space,
            app,
            who,
            back.changes,
            heldBy(of),
          )
          let where = placing(ctx, space, app, config)
          return {
            text: `went back past the write of ${back.at}: ` +
              back.changes.map((c) =>
                c.sha
                  ? `${c.path} → ${where(c.path)}, sha256 ${c.sha}`
                  : `${c.path} removed`
              ).join('; ') +
              '. This is itself a write; op restore with no path again goes ' +
              'back one more. Staged for app_deploy.' +
              landedIn(app, who, into, open),
            space,
            value: { draft: into },
          }
        }
        if (op == 'restore') {
          let path = named(filePath(args.path))
          let [d, all] = await Promise.all([
            draft(),
            history(ctx.dir, app, path),
          ])
          let now = d.files[path] ?? null
          let gone = replaced(all)
          if (!all.length) {
            throw refuse(
              'missing',
              `no history for ${path} in ${space.slug}/${app.slug} — nothing ` +
                'has replaced it, so what is there is what there has been',
            )
          }
          let { then, want } = restoring(all, now, {
            ...args.at != null
              ? { at: when(text(args.at, 'at')).getTime() }
              : {},
            ...args.sha != null ? { sha: text(args.sha, 'sha') } : {},
          })
          if (!want) {
            throw refuse(
              'missing',
              args.sha != null
                ? `no ${args.sha} in ${path}'s history — op history lists what ` +
                  'it keeps'
                : args.at != null && then === undefined
                ? `${path} has not been written since ${args.at}, so what is ` +
                  'there is already what it was then'
                : args.at != null
                ? `there was no file at ${path} at ${args.at} — op delete ` +
                  'removes it'
                : `nothing has replaced ${path} in ${space.slug}/` +
                  `${app.slug}, so what is there is what there has been`,
            )
          }
          want = await keptFile(ctx.env, all, path, want)
          if (!await blobs.has(addressed(want))) {
            throw refuse(
              'missing',
              `${path}'s bytes ${want} are no longer kept — the history goes ` +
                'back 30 days',
            )
          }
          let until = gone.find((w) => w.sha == want)?.at
          let { config, draft: into, drafts: open } = await drafted(
            draftHost(ctx.env),
            space,
            app,
            who,
            [{
              path,
              sha: want,
              size: all.find((w) => w.sha == want)?.size ?? null,
            }],
            heldBy(d.of),
          )
          let where = placing(ctx, space, app, config)
          return {
            text:
              `put ${path} back to ${
                until ? `what it was until ${until}` : `sha256 ${want}`
              } → ${
                where(path)
              }, sha256 ${want}. This is itself a write, so op ` +
              'history now has the bytes it replaced. Staged for app_deploy.' +
              landedIn(app, who, into, open),
            space,
            value: { draft: into },
          }
        }
        // A read-modify-write of one file, in one call: the loop an agent that
        // miscounted a bracket in a 46 KB file had no cheap way to run.
        if (op == 'patch') {
          let list = edits(args)
          let d = await draft()
          // The draft its edits were read from is the one they land in.
          let held = heldBy(d.of)
          let paths = [...new Set(list.map((e) => e.path))]
          let texts: Record<string, string> = Object.create(null)
          await Promise.all(paths.map(async (p) => {
            let was = await d.view.read(at(d, p))
            if (was) texts[p] = decoded(was)
          }))
          let done = patching(texts, list, {
            batch: args.edits != null,
            missing: (path, where) => missing(d, path, where),
          })
          let sent = paths.map((path) => ({
            path,
            bytes: new TextEncoder().encode(done.texts[path]),
          }))
          // Every file the edits touched, in one write to the draft.
          let { paths: wrote, config, draft: into, drafts: open } =
            await wroteAt(
              draftHost(ctx.env),
              space,
              app,
              who,
              sent,
              c,
              held,
            )
          let where0 = landedIn(app, who, into, open)
          let where = placing(ctx, space, app, config)
          let each = await Promise.all(
            sent.map(async (f, i) =>
              `${wrote[i]} → ${where(wrote[i])} — ${
                stored(wrote[i], f.bytes, await digest(new Uint8Array(f.bytes)))
              }`
            ),
          )
          if (list.length == 1) {
            let { hits } = done.results[0]
            return {
              text: `patched ${each[0]}${
                hits > 1 ? ` (${hits} matches)` : ''
              }; staged for app_deploy${where0}`,
              space,
              value: { draft: into },
            }
          }
          return {
            text: `patched ${
              done.results.reduce((n, r) => n + r.hits, 0)
            } places in ${sent.length} ` +
              `file${sent.length == 1 ? '' : 's'}:\n` +
              done.results.map(({ path, line, hits }, i) =>
                `edits[${i}] ${path}: ${
                  hits > 1 ? `${hits} matches, first at ` : ''
                }line ${line}`
              )
                .join('\n') +
              '\n' + each.join('\n') + '\nStaged for app_deploy.' + where0,
            space,
            value: {
              edits: done.results.map(({ path, line }) => ({ path, line })),
              draft: into,
            },
          }
        }
        // A library vendored, rather than a minified file transcribed by hand.
        if (op == 'fetch') {
          let path = filePath(args.path)
          let got = await c.time('fetch', () => fetched(text(args.url, 'url')))
          let bytes = await heldUpTo(got.body, PIECE)
          let pinned = bytes instanceof Uint8Array ? null : await c.time(
            'pin',
            () => streamedTo(prefixed(r2RawObjects(ctx.env.BLOBS), SHA), bytes),
          )
          let { paths: [p], config, draft: into, drafts: open } = pinned
            ? await wrotePinned(
              draftHost(ctx.env),
              space,
              app,
              who,
              [{
                path: path.replace(/^\/+/, ''),
                sha: pinned.sha,
                size: pinned.size,
              }],
              c,
              asked,
            )
            : await wroteAt(
              draftHost(ctx.env),
              space,
              app,
              who,
              [{ path, bytes: bytes as Uint8Array }],
              c,
              asked,
            )
          let sha = pinned?.sha ??
            await digest(bytes as Uint8Array<ArrayBuffer>)
          let where = placing(ctx, space, app, config)
          return {
            // The integrity hash so a page that goes on loading this from a
            // CDN can be pinned to the very bytes we got; the mime is what the
            // response claimed, and mimeOf(path) is what the app will serve.
            text:
              `fetched ${args.url} → ${where(p)} — ${
                stored(p, pinned?.size ?? bytes as Uint8Array, sha)
              }${got.mime ? `, ${got.mime}` : ''}, integrity sha256-${
                sri(sha)
              }` +
              (mimeOf(p) == 'application/octet-stream'
                ? ' — the app serves it as application/octet-stream; give the ' +
                  'path a known extension to serve it as anything else'
                : '') +
              '; staged for app_deploy' + landedIn(app, who, into, open),
            space,
            value: { draft: into },
          }
        }
        let single = () => ({
          path: filePath(args.path),
          bytes: bytesOf(args),
        })
        let shared = batch.length || args.path == null ? batch : [single()]
        if (fan.length > 1) {
          return await fannedOut(
            ctx,
            space,
            app,
            who,
            shared,
            fan,
            c,
            id == NEW ? NEW : asked,
          )
        }
        let sent = fan.length
          ? [
            ...new Map([...shared, ...fan[0]].map((f) => [named(f.path), f]))
              .values(),
          ]
          : shared.length
          ? shared
          : [single()]
        let { paths, config, already, draft: into, drafts: open } =
          await wroteAt(
            draftHost(ctx.env),
            space,
            app,
            who,
            sent,
            c,
            asked,
          )
        // What landed, per file: the measurement the caller checks its own
        // transcription against. A file the draft already held as sent was not
        // sent again, so a write cut off and sent again says what had landed.
        let there = new Set(already)
        let each = await Promise.all(
          sent.map(async (f, i) =>
            stored(paths[i], f.bytes, await digest(new Uint8Array(f.bytes))) +
            (there.has(paths[i]) ? ', already there' : '')
          ),
        )
        let where = placing(ctx, space, app, config)
        return {
          text: (paths.length == 1
            ? `${there.size ? 'already had' : 'wrote'} ${paths[0]} → ${
              where(paths[0])
            } — ${each[0]}; staged for app_deploy`
            : `wrote ${
              there.size ? `${paths.length - there.size} of ` : ''
            }${paths.length} files → ${url(space, app, ctx.env)}` +
              (there.size
                ? ` (the draft already held ${there.size} of them as sent)`
                : '') +
              ':\n' +
              paths.map((p, i) =>
                `${p}${where.dir ? ` → ${where(p)}` : ''} — ${each[i]}`
              ).join('\n') +
              '\nStaged for app_deploy.') + landedIn(app, who, into, open),
          space,
          value: {
            wrote: paths.filter((p) =>
              !there.has(p)
            ),
            already,
            draft: into,
          },
        }
      }),
    }).run,
  },
  sandbox_ship: {
    run: async (ctx, args) => {
      let destination = await inApp(ctx, args, true)
      let { space, app, who } = destination
      let asked = list(args.paths, 'paths').map(sandboxPath)
      if (!asked.length) {
        throw refuse('arguments', 'paths: at least one file to copy in')
      }
      let into = args.into == null ? '' : appFolder(text(args.into, 'into'))
      let replace = args.replace === true
      if (replace && !into) {
        throw refuse(
          'arguments',
          'replace: needs into, the folder of the app the build replaces',
        )
      }
      let c = ctx.clock ?? clock()
      let named = anew(draftArg(args), ctx.call)
      let target = await shipping(
        ctx.dir,
        app,
        await draftsOf(ctx.dir, app),
        who,
        named,
      )
      let { files, blobs } = await bench(
        ctx,
        space,
        async ({ provider, ref }) => {
          ctx.doing?.('the sandbox is exporting files')
          // One listing expands every glob and walks every folder at once, so
          // a whole build costs one command rather than one per path.
          let found = await provider.exec(ref, listing(asked))
          let landings = landed(asked, found.stdout, into)
          if (!landings.length) {
            throw refuse(
              'missing',
              `nothing in the sandbox matches ${asked.join(', ')} — ` +
                'sandbox_shell `ls` to see what the commands left',
            )
          }
          let pins = pinning(r2RawObjects(ctx.env.BLOBS), PIECE, true)
          let files: Change[] = []
          let blobs = []
          let upload: ReturnType<typeof shipBlob> | undefined
          // A file two paths both named is read once and lands at each.
          for (let [from, to] of groupBy(landings, (l) => l.from)) {
            let bytes = await provider.open(ref, from)
            let path = to[0].to
            try {
              if (bytes.size > SHIP_DRAFT_LIMIT) {
                let put = await (upload ??= shipBlob(ctx, destination))
                let blob = await put(bytes, path)
                blobs.push(...to.map(({ to: path }) => ({ path, ...blob })))
              } else {
                let held = await heldUpTo(bytes, SHIP_DRAFT_LIMIT)
                if (!(held instanceof Uint8Array)) {
                  await held.stream.cancel()
                  throw new Error(`sandbox file grew during export: ${from}`)
                }
                if (held.byteLength != bytes.size) {
                  throw new Error(
                    `sandbox file changed length during export: ${from}`,
                  )
                }
                let pinned = await pins.pin({ path, bytes: held })
                files.push(...to.map(({ to: path }) => ({ ...pinned, path })))
              }
            } finally {
              if (!bytes.stream.locked) {
                await bytes.stream.cancel().catch(
                  () => {},
                )
              }
            }
          }
          await pins.pinned()
          return { files, blobs }
        },
      )
      let kept = blobs.map(({ path, bytes, url }) =>
        `${path} (${size(bytes)}) → ${url}`
      )
      let stored = kept.length
        ? `Stored in the app's blob storage (over 32 MiB): ${kept.join(', ')}.`
        : ''
      if (!files.length && !replace) {
        return {
          text: stored,
          value: { draft: target?.eid ?? null, blobs },
          space,
        }
      }
      ctx.doing?.('the files are being staged in the app draft')
      let { paths, already, draft, drafts, gone } = await wrotePinned(
        draftHost(ctx.env),
        space,
        app,
        who,
        files,
        c,
        target?.eid ?? named,
        replace ? into : undefined,
      )
      // A ship cut off and sent again puts up only what had not landed, and
      // says so.
      return {
        text:
          `shipped ${paths.length} ${paths.length == 1 ? 'file' : 'files'} → ${
            url(space, app, ctx.env)
          }: ${paths.join(', ')}${
            already.length
              ? `; ${already.length} of them the draft already held as built, ` +
                `so they did not go up again: ${already.join(', ')}`
              : ''
          }${
            gone.length
              ? `; deleted ${gone.length} the build no longer makes: ${
                gone.join(', ')
              }`
              : ''
          }; staged for app_deploy` + landedIn(app, who, draft, drafts) +
          (stored ? `\n${stored}` : ''),
        value: { draft, ...blobs.length ? { blobs } : {} },
        space,
      }
    },
  },
  app_deploy: {
    run: async (ctx, args) => {
      // Keep the call for recovery without allowing a resend to pick a new
      // draft or do any of the release's writes a second time.
      await ctx.beforeEffect?.()
      if (args.repair_vocab != null) return await repairVocab(ctx, args)
      if (args.clean_page_links != null) return await cleanLinks(ctx, args)
      let c = ctx.clock ?? clock()
      let { space, app, who, store } = await c.time(
        'inApp',
        () => inApp(ctx, args, true, false, 'first-deploy'),
      )
      let reload = args.reload as Reload | undefined
      if (reload != null && reload != 'optional' && reload != 'required') {
        throw refuse('invalid', 'reload must be optional or required')
      }
      let base = args.base
      if (base != null && !integerIn(base, SAFE_NONNEGATIVE)) {
        throw refuse('invalid', 'base must be a nonnegative integer version')
      }
      if (args.confirm != null && typeof args.confirm != 'boolean') {
        throw refuse('invalid', 'confirm must be a boolean')
      }
      let rows = (args.rows ?? 'none') as Rows
      if (rows != 'none' && rows != 'all') {
        throw refuse('invalid', 'rows must be none or all')
      }
      if (args.skip_gate != null && typeof args.skip_gate != 'boolean') {
        throw refuse('invalid', 'skip_gate must be a boolean')
      }
      // A released draft whose preview rows its release left on the branch
      // is named to merge them, and nothing is released.
      let named = draftArg(args)
      let kept = named && named != NEW
        ? await ctx.dir.draftRows(app, named)
        : null
      if (kept) {
        if (rows != 'all') {
          throw refuse(
            'arguments',
            `draft ${named} was released as v${kept.version}; the ` +
              `${rowCount(kept.rows)} its preview wrote ` +
              `${kept.rows == 1 ? 'stays' : 'stay'} on its branch: rows: ` +
              `'all' merges ${them(kept.rows)} into the live app`,
          )
        }
        let { keptMerged } = await import('@yaks/platform/draft-merge')
        let m = await keptMerged(
          merges(ctx.env, ctx.dir),
          space,
          app,
          kept,
          who,
        )
        return {
          text: `no version of ${space.slug}/${app.slug} was released; ` +
            `of the rows released draft ${named}'s preview left on its ` +
            'branch:' +
            (mergedSaid(m) || '\nnothing was left to merge'),
          space,
          value: {
            deployed: false,
            draft: named,
            merged: m.merged,
            conflicts: m.conflicts.length,
          },
        }
      }
      let message = args.message === undefined
        ? undefined
        : releaseMessage(args.message, 'message')
      paused(space, ctx.env)
      let retry = deployDraftCall(space, app, {
        base,
        confirm: args.confirm,
        reload,
        message: args.message,
        rows: args.rows,
      })
      // Which draft it releases is read while the release reacquires its
      // caller (`released`), since neither waits on the other.
      let draft = draftsOf(ctx.dir, app).then(async (drafts) => {
        if (
          named && named != NEW && !drafts.some((draft) => draft.eid == named)
        ) {
          throw await closedDeployDraft(
            ctx.dir,
            app,
            named,
            retry,
            drafts,
          )
        }
        return releasing(app, drafts, who, retry, named, ctx.env.CLOCK)
      })
      draft.catch(() => {})
      let { version, said, serves, review } = await released(
        releaseHost(ctx),
        space,
        app,
        who,
        store,
        {
          reload,
          base: base as number | undefined,
          confirm: args.confirm as boolean | undefined,
          message,
          draft,
          rows,
          // Every run that names its call keeps a receipt, the Operator's
          // in-process ones included: its recovery reads the receipt to know
          // whether the release committed before a restart ended the run.
          releaseEid: ctx.call ? deployReceipt(ctx.call) : undefined,
          tests: { skip: args.skip_gate === true },
          holder: ctx.call && deployHolder(ctx.call),
          // It outlasts its caller (outlast.ts), so it can wait its turn.
          patience: TURN,
        },
      )
      if (review) {
        return {
          text:
            `${space.slug}/${app.slug} is live at v${version}; base v${review.base} is behind. ` +
            'The draft was kept; no version was deployed.' +
            `\nWould remove: ${review.removed.join(', ') || '(none)'}` +
            `\nWould replace: ${review.replaced.join(', ') || '(none)'}` +
            '\nReview these files, then repeat app_deploy with the same base and confirm: true to release them.',
          space,
          value: { deployed: false, ...review },
        }
      }
      if (version == 1) {
        await part(
          async () =>
            step(ctx.env, 'first_deploy', undefined, await stepper(ctx)),
          (e) =>
            caught(e, {
              request: 'first_deploy',
              space: space.slug,
              app: app.slug,
            }),
        )
      }
      return deployedAnswer(
        ctx,
        space,
        app,
        version,
        (await draft)?.eid,
        said,
        serves,
      )
    },
    recover: async (ctx, args) => {
      let call = ctx.call
      if (!call || args.repair_vocab != null || args.clean_page_links != null) {
        return
      }
      ctx.buildApp = 'transfer'
      let { space, app, who } = await inApp(ctx, args, true)
      let release = await ctx.dir.deployReceipt(app, deployReceipt(call))
      // No release committed: the run died, and a fence it held would keep
      // the next release waiting until it is abandoned. A merge of a released
      // draft's rows (`rows: all`) keeps no receipt, so only a release says
      // for certain that nothing went live.
      if (!release) {
        await unheld(ctx.dir, space, app, deployHolder(call), who)
        if (args.rows == 'all') return
        let live = (await latest(ctx.dir, space, app)).version ?? 0
        return {
          // An update restarts every object and ends a deploy under way.
          // Said as expected, or the Operator reports it with platform_bug.
          text: `no version of ${space.slug}/${app.slug} was released: a ` +
            'restart, as each yaks.app update makes, ended this deploy ' +
            `before its release committed. v${live} is still live. Call ` +
            'app_deploy again with the same arguments to release it. This ' +
            'is the expected recovery, not a fault, and needs no report.',
          space,
          value: { deployed: false, live, interrupted: true },
        }
      }
      let preview = release.draft && await part(
        () => ctx.dir.draftRows(app, release.draft!),
        (error) =>
          caught(error, {
            tool: 'app_deploy',
            request: 'recover preview rows',
          }),
      )
      return deployedAnswer(
        ctx,
        space,
        app,
        release.version,
        release.draft,
        '\nRecovered from the release history after a restart.' +
          (preview && preview.ok && preview.value
            ? previewRecovery(
              space,
              app,
              preview.value.draft,
              args.rows as Rows,
            )
            : args.rows == 'all'
            ? ' The release committed, but this does not confirm the draft rows were merged.'
            : ''),
      )
    },
  },
  app_list: {
    run: async (ctx, args) => {
      // One app asked about is listed alone, in full and with its people
      // named; naming the app names its space, as every other tool reads it.
      apart(args)
      let named = args.app == null ? null : text(args.app, 'app')
      let namedSpace = args.space == null ? null : text(args.space, 'space')
      let reading = ctx.dir.listing(ctx.person)
      trackAhead(ctx, namedSpace, named)
      let listing = await reading
      // An account with no space gains its own. A narrowed credential's
      // `own` names its scope instead, so standing still comes from a seat.
      // Naming an app finds its space as every tool does (tool.ts
      // `ownSpace`), which gains it the same way.
      if (!listing.seats.length && namedSpace == null && named == null) {
        await ctx.dir.own(ctx.person)
        listing = await ctx.dir.listing(ctx.person)
      }
      tracking(ctx, listing)
      // A space's slug given as the app, where no app of theirs answers to
      // it, is the space they meant: listing it is what they asked for.
      if (
        named != null && namedSpace == null &&
        listing.seats.some((s) => s.space.slug == named) &&
        !listing.apps.some((a) => a.slug == named) &&
        !fileAppMatches(listing.apps, named).length
      ) [namedSpace, named] = [named, null]
      let seats = namedSpace != null
        ? await seatIn(ctx, namedSpace, listing.seats)
        : named != null
        ? await seatIn(
          ctx,
          (await ownSpace(ctx, named, holdingIn(listing, named))).slug,
          listing.seats,
        )
        : listing.seats
      // A space named without a seat in the listing (the admin's standing)
      // has its apps and people read for it.
      let seated = new Set(listing.seats.map((s) => s.space.eid))
      if (seats.some((s) => !seated.has(s.space.eid))) {
        listing = await ctx.dir.listingIn(
          seats.map((s) => ({ seat: '', own: false, ...s })),
          ctx.person,
        )
      }
      let held = new Set(seats.map((s) => s.space.eid))
      let whole = listing.apps.filter((a) => held.has(a.space))
      let exact = named == null ? whole : whole.filter((a) => a.slug == named)
      let every = exact.length || named == null
        ? exact
        : fileAppMatches(whole, named)
      if (!exact.length && every.length > 1) {
        throw refuse(
          'arguments',
          'Several apps match. Retry app_list with one of these app slugs: ' +
            every.map((a) => a.slug).sort().join(', '),
        )
      }
      if (named != null && !every.length) {
        throw await noApp(ctx, seats[0]!.space, named, listing.apps)
      }
      let naming = named != null ||
        (args.people != null && flag(args.people, 'people'))
      // Two lists, because they are two different things to say: what the
      // person has, and what they threw away and can still have back
      // (erase.ts, T-34430).
      let living = every.filter((a) => !a.trashed)
      let alive = new Set(living.map((a) => a.eid))
      let preparing = living.filter((a) => a.preparingSample).map((a) => a.eid)
      let samples = preparing.length
        ? await part(
          () => ctx.dir.sampleRuns(preparing),
          (e) => caught(e, { tool: 'app_list', request: 'samples' }),
        )
        : null
      // Who is in each space the caller owns and in each of its apps, and who
      // has yet to accept (people.ts): the owner's to read, as on their
      // dashboard's People page.
      let gathered = peopleOwned(listing, seats, living)
      let bound = boundOf(listing.bound).filter((b) => alive.has(b.app))
      // What is broken in each app, as each space's tracker holds it: one read
      // a space, all at once, and no app's store woken to list it (T-123502),
      // each begun already where the last listing tracked it (`trackAhead`).
      // A space with no app to list has nothing broken to say.
      let tracked = seats.filter(({ space }) =>
        living.some((a) => a.space == space.eid)
      )
      let broken = new Map(
        (await Promise.all(tracked.map(async ({ space, role }) => [
          ...await countedIn(ctx.env, space, asCaller(ctx, role)),
        ]))).flat(),
      )
      let now = new Date()
      // What the Billing and Selling pages show beside the month: whom the
      // provider bills, asked only of the one space its owner names, as the
      // Billing page asks it; and the platform's cut of a sale.
      let [payer, cut] = await Promise.all([
        namedSpace != null && seats.length == 1 &&
          seats[0]!.role == 'owner' && seats[0]!.space.plan?.customer
          ? plans(ctx.env).then((lent) => billedTo(lent, seats[0]!.space))
            .catch((e) => {
              caught(e, { request: 'app_list payer', space: namedSpace })
              return null
            })
          : null,
        seats.some((s) => s.role == 'owner')
          ? listing.fee ?? platformFee(ctx.env)
          : 0,
      ])
      let draftList = (app: App) => {
        let ids = listing.drafts.get(app.eid)
        return ids?.length ? { drafts: ids } : {}
      }
      // Two readers, two forms (M-37853), and each carries every fact: Claude
      // on the web documents the words as what its model reads, Claude Code
      // hands its model the value in their place, and ChatGPT both (sources
      // on T-123946). The words are what an assistant passes on to a person
      // as they are: a space's month in a line, an app a line, and what
      // somebody has to act on besides; the app asked about in full.
      let lines: string[] = []
      let spaces: Listed[] = []
      let tunneled = (s: (typeof seats)[number]) =>
        s.role == 'owner' && !!s.space.tunnel && !s.space.tunnelTrashed
      let chief = seats.some(tunneled) && await admin(ctx)
      for (let { space, role, ...seat } of seats) {
        // The admin reading a space they hold no seat in (tool.ts `seatIn`).
        let borrowed = 'administrative' in seat
        let mine = every.filter((a) => a.space == space.eid)
        let them = gathered.get(space.eid)
        let apps = mine.filter((a) => !a.trashed)
        // Everything in the space counts against it, whichever app was asked
        // about: every app it has against the app ceiling, and what they all
        // hold, those in the trash too, against the stored ones (held.ts).
        let theirs = whole.filter((a) => a.space == space.eid)
        let alive = theirs.filter((a) => !a.trashed).length
        let hold = holding(space, theirs)
        let at = `https://${spaceHost(ctx.env, space.slug)}/`
        let listed = apps.map((app) => {
          let here = them?.apps.find((a) => a.app.eid == app.eid)
          // What this app spent this month, as the hourly sweep last read it
          // (usage.ts); null before its first reading.
          let its = app.meter?.month == monthOf(now) ? app.meter : null
          return {
            slug: app.slug,
            title: app.title,
            url: url(space, app, ctx.env),
            // Where its letters leave from and where a reader writes back
            // (directory.ts `mailbox`).
            mailbox: [
              mailbox(space, app, ctx.env),
              subdomainBox(ctx.env, space, app),
            ]
              .filter(Boolean).join(', '),
            version: app.version ?? 0,
            ...draftList(app),
            access: mode(app.access),
            chat: app.chat ?? 'off',
            errors: broken.get(app.eid) ?? 0,
            ...app.preparingSample && samples
              ? {
                sample: samples.ok
                  ? sampleProgress(samples.value.get(app.eid) ?? {})
                  : {
                    state: 'waiting' as const,
                    message:
                      'We couldn’t check the sample. Check app_list again.',
                  },
              }
              : {},
            // The one the space's bare address opens (T-32947).
            home: app.home,
            // The front page's `first` globs, so an owner adding a route
            // reads what app_set(first) would replace.
            ...app.home ? { first: app.first } : {},
            usage: its
              ? { requests: requestUnits(its), bytes: its.bytes }
              : null,
            held: hold.apps.get(app.eid)!,
            bindings: bound.filter((b) => b.app == app.eid).map((b) => ({
              name: b.name,
              type: b.type,
              resource: b.resource,
              pending: !b.id,
            })),
            ...here
              ? {
                guests: here.guests.map((p) => shown(p, ctx.env)),
                invited: here.invited.map((p) => shown(p, ctx.env)),
              }
              : {},
          }
        })
        // What was thrown away and can still be had back (erase.ts, T-34430).
        let trash = mine.filter((a) => a.trashed).map((a) => ({
          eid: a.eid,
          slug: a.slug,
          title: a.title,
          days: daysLeft(a.trashed!),
          held: hold.apps.get(a.eid)!,
          ...draftList(a),
        }))
        spaces.push({
          slug: space.slug,
          title: space.title,
          url: at,
          // What the caller is here — the directory's `member` row, which this
          // listing already read to answer at all. A client that asked an
          // app's `/who` for it instead would wake a Durable Object per space
          // to learn what this one answer already knows (T-35384).
          role,
          // The space itself may be in the trash (erase.ts, T-34431), and then
          // nothing under it answers, however true the rest still is.
          trashed: space.trashed ? { days: daysLeft(space.trashed) } : null,
          apps: listed,
          trash,
          ...them
            ? {
              members: them.members.map((p) => shown(p, ctx.env)),
              invited: them.invited.map((p) => shown(p, ctx.env)),
            }
            : {},
          standing: standingOf(
            space,
            alive,
            now,
            ctx.env,
            hold,
            listing.unsure.get(space.eid),
          ),
          ...chief && !borrowed && tunneled({ space, role })
            ? { machine: true }
            : {},
        })
        let home = apps.find((a) => a.home)
        lines.push(
          `${space.slug} — ${at}${home ? ` opens ${home.title}` : ''} — you ` +
            `${
              borrowed
                ? 'are the platform admin, with no seat in it'
                : `are ${an(role)} ${role}`
            }${
              space.trashed
                ? ` — in the trash: ${
                  spaceRestoreHint(space.slug, role == 'owner')
                }`
                : ''
            }`,
          // Its plan and whom it bills, and whether it takes payments, as
          // its Billing and Selling pages say them.
          billing(space, now, payer) +
            (role == 'owner' ? ` ${sells(space, rate(space.fee ?? cut))}` : ''),
          // Where the space stands this month (T-32758), so the agent knows
          // before it makes the sixth app, not when the door says no.
          ...alive
            ? [
              gauged(
                { ...space, freeMonthly: listing.freeMonthly },
                alive,
                now,
                ctx.env,
                hold,
                listing.unsure.get(space.eid),
              ),
            ]
            : [],
          ...listed.flatMap((a, i) => [
            `- ${a.title}: ${a.url} — ${
              [
                a.access,
                a.first?.length
                  ? `answers ${a.first.join(', ')} first (app_set first ` +
                    'replaces this whole list)'
                  : '',
                a.chat != 'off' || named != null
                  ? `Operator chat: ${a.chat}`
                  : '',
                // Its address serves nothing yet (T-135905).
                a.version ? '' : 'not deployed: no link to give yet',
                a.drafts ? `open drafts ${a.drafts.join(', ')}` : '',
                a.errors
                  ? `${a.errors} open ${a.errors == 1 ? 'error' : 'errors'}`
                  : '',
                heldAloud(a.held),
                sharing(apps[i]!),
                a.sample?.message,
              ].filter(Boolean).join(', ')
            }`,
            ...named == null ? [] : [
              `  email ${a.mailbox} · version ${a.version} · this month ${
                a.usage
                  ? `${count(a.usage.requests)} request units`
                  : 'not read yet'
              }`,
              ...bindingLines(bound.filter((b) => b.app == apps[i]!.eid))
                .map((line) => `  ${line}`),
            ],
          ]),
          ...listed.length ? [] : ['- no apps yet'],
          ...trash.length
            ? [
              `In the trash: ${
                trash.map((a) =>
                  [
                    `${a.title} (${a.slug})`,
                    'kept until restored or purged',
                    a.drafts ? `open drafts ${a.drafts.join(', ')}` : '',
                    heldAloud(a.held),
                  ].filter(Boolean).join(', ')
                ).join('; ')
              } — app_restore brings one back`,
            ]
            : [],
          // Who else is here (people.ts): an invitation somebody may be
          // waiting on, and everyone else as a count and where to see them,
          // or by name when asked.
          ...them ? aloud(them, ctx.person, ctx.env, naming) : [],
        )
      }
      return {
        text: lines.join('\n'),
        value: { spaces },
        // Only one space in hand has an unseen channel to append to, and only
        // a member's: the admin reading it takes none of its news.
        space: seats.length == 1 && !('administrative' in seats[0]!)
          ? seats[0]!.space
          : undefined,
      }
    },
  },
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
      ...name == 'app_files'
        ? { looksUp: (args: Args) => !writesFiles(opOf(args)) }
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
    // The call's ctx is its own (agent.ts `running`); its role holds for
    // this call alone, whatever else it calls.
    let was = ctx.need, building = ctx.buildApp
    ctx.need = tool.role
    ctx.buildApp = appTransferTools.has(tool.name)
      ? 'transfer'
      : appBuildTools.has(tool.name)
      ? 'member'
      : undefined
    try {
      return await tool.run(ctx, args)
    } finally {
      ctx.need = was
      ctx.buildApp = building
    }
  },
}))

let declared = new Map(
  TOOLS.flatMap((t) => t.role ? [[t.name, t.role] as const] : []),
)

/** What a call of the platform tool `name` needs, as it declares it
 * (`Tool.role`). */
export let needed = (name: string): Need | undefined => declared.get(name)
