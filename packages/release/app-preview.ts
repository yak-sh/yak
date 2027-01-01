// A draft's private preview link (D-136180, D-453): the app as one of its
// drafts stands at each request, the draft's newest `written` rows over the
// release (written.ts), on a branch of the app's own store (the store's
// `#onBranch`): the live rows as of the branch's fork, under the preview's own
// writes, which the live app sees only once a release of the draft asks for
// them (app_deploy rows: all, draft-merge.ts). Each draft has a link and a branch of its own,
// made when it is first previewed, so several drafts of one app preview side
// by side, each with its own writes; once a release takes the draft, its link
// serves what was released, over the live rows. Discarding the draft drops its
// branch. Nothing here selects a release in the directory.
//
// Each state of the draft is served as a release named for its source and toolkit,
// built by the first request that finds it missing (`following`) and found
// again by any isolate after. A state starts from the one before the newest
// write: what that one compiled carries over, so a page script is compiled
// once per sha (@yaks/esbuild/app-compiler), and the worker, the branch's vocabulary and its
// seed rows are set up again only by the write that changed them. Each write
// is told to the link's pages (`watching`); public/release.js takes it there.
//
// The rules are @yaks/release/preview's: where a link is mounted, whom its
// ticket admits, which door a request goes to, where a state is kept and
// what building it sets up again. This file does the reading and building
// they name: the directory, the draft's rows, R2 and the dispatch namespace.
import { copyFor, pageLinksAt, partialsFor } from '@yaks/serving/app-release'
import { unwritten } from '@yaks/serving/app-icons'
import { previewStage, shownDraft } from './app-preview-tool.ts'
import { ACCEPTED } from '@yaks/store/door'
import {
  DIRECTORY_STALL,
  directoryStalled,
  HELD as STALLED,
  LOOP_HELD,
  loopHeld,
  stalledOn,
  STORE_TIMEOUT,
} from '@yaks/workerd/defects-runtime'
import { FORM } from '@yaks/forms/routes'
import type { App, Shown, Space } from '@yaks/platform/directory-types'
import { background, caught, defect } from '@yaks/workerd/defects'
import { carried } from './app-worker-modules.ts'
import {
  drop,
  hasAppAccount,
  type Module,
  scriptsTagged,
} from '@yaks/cloudflare/app-scripts'
import { previewsTag } from '@yaks/platform/names'
import { grantee } from './app-worker-run.ts'
import { upload } from './app-worker-upload.ts'
import {
  bearing,
  cors,
  navigating,
  previewRead,
  previewWait,
  previewWaiting,
  styleGuideRead,
} from '@yaks/platform/routes'
import { granted } from './app-worker-grant.ts'
import { answered } from '@yaks/store/meta'
import { newest } from './draft-choice.ts'
import { writes } from '@yaks/member'
import { ours } from '@yaks/identity/authorization'
import { type Compiled, hashing, pageInputs } from '@yaks/esbuild/app-compiler'
import { maker } from '@yaks/esbuild/compiler-toolkit'
import { hashedRelease, packedPages } from './compiler.ts'
import { pagesPacked } from '@yaks/serving/page-packs'
import { configured, sourceOf } from '@yaks/store/app-worker-config'
import { baseOf } from '@yaks/serving/woven'
import { pageMove, sitemapPath, sitemapResponse } from '@yaks/serving/files'
import { page as pagePath, seedy } from '@yaks/platform/file-rules'
import { assetAtPage, moduleAt } from '@yaks/serving/kept'
import { moduleNamed, moduleServed } from '@yaks/serving/app-file'
import { prefixOf } from '@yaks/blob/file-root'
import { door as filesDoor, fileBytes } from '@yaks/serving/file-reads'
import { CLEAN_PAGE } from '@yaks/serving/release-file'
import { spaceHost } from '@yaks/platform/host'
import { appCodes, appStanding } from '@yaks/member/app-authority'
import { r2RawObjects, servedObjects } from '@yaks/platform/bucket'
import { firstFound, system } from '@yaks/fp'
import { BucketUnavailable, type Objects } from '@yaks/blob'
import { Unavailable } from '@yaks/cloudflare/api'
import { evicted, jittered, retried } from '@yaks/durable-object/resets'
import { Unsent } from '@yaks/host/senders'
import { mint } from '@yaks/graph/identity'
import { atRelease, filesIn, filesOf, staged } from './release-files.ts'
import { loaded, pinned } from '@yaks/store/seed'
import {
  admits,
  aimed,
  buildOf,
  type Built,
  codeOf,
  door,
  entered,
  linkFor,
  linkMount,
  linkTag,
  outside,
  type PreparedPreview,
  previewHome,
  type PreviewWork,
  PRIVATE,
  reading,
  RECORD,
  resets,
  scriptOf,
  seeding,
  settling,
  shows,
  starting,
  stateOf,
  stillPreparing,
  type Ticket,
  undone,
  viewer,
} from './preview.ts'
import { vouched, type Who } from '@yaks/platform/caller'
import { clock } from '@yaks/workerd/timing'
import { headed } from '@yaks/workerd/upgrade'
import { refuse, rejected } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { misfit, unheard } from '@yaks/graph/errors'
import { addressed, LOCK, type Version } from '@yaks/platform/versions'
import { digest } from '@yaks/graph/sha256'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import {
  type AppDraft,
  type Branches,
  type Draft,
  type Drafted,
  drafting,
  openDraft,
  overlaid,
  previewed,
  served,
  type Tell,
  withLegacy,
} from './written.ts'
import { walled } from '@yaks/platform/installs'
import { sharing } from '@yaks/workerd/shared'
import {
  left,
  tagged,
  waiting,
  watching as byDeadline,
} from '@yaks/workerd/waits'
import { apart } from '@yaks/workerd/hops'
import { admin } from '@yaks/identity/admission'
import type { Directory } from '@yaks/directory/directory'
import type { PreviewLink } from '@yaks/platform/directory-client'
import { releaseOf } from '@yaks/platform/platform-helpers'
import type { Role } from '@yaks/platform/directory-types'
import type { Door } from '@yaks/durable-object/door'
import type { AppAccount } from '@yaks/cloudflare/app-scripts'
import type { Env as CompileEnv } from '@yaks/esbuild/app-compiler'
import type { AppPages } from '@yaks/serving/app-pages'
import type { IconEnv } from '@yaks/serving/app-icons'
import type { ServingEnv } from '@yaks/serving/app-serving'
import type { Declaration } from '@yaks/store/declaration'
import type { StoreWords } from '@yaks/store/store-words'
import type { Clock } from '@yaks/workerd/timing'
import type { compiled } from './compiler.ts'

/** The bindings a preview reads for itself. */
export type PreviewEnv = ServingEnv & IconEnv & AppAccount & CompileEnv & {
  SESSION_SECRET?: string
  /** the objects that finish a preview's build after its caller has gone,
   * none on a host that builds in the request */
  OUTLAST?: {
    idFromName(name: string): unknown
    get(id: unknown): {
      preparePreview(
        work: PreviewWork,
        wait: number,
        after?: number,
      ): Promise<PreparedPreview | null>
    }
  }
  ESBUILD?: CompileEnv['ESBUILD'] & { warm(): Promise<void> }
}

/** Who asks for a preview, and how the work says where it is. */
export type PreviewCtx<E> = {
  env: E
  dir: Directory
  person: string
  clock?: Clock
  doing?: (step: string) => void
}

/** What a host lends its previews. */
export type PreviewHost<E extends PreviewEnv> = {
  /** a fresh view of the platform directory */
  directory: (env: E) => Directory
  store: (env: E, space: Space, app: App) => Door
  stated: StoreWords['stated']
  declarationOf: (env: E, space: Space, app: App) => Promise<Declaration>
  /** the bindings of the connections an app's worker uses */
  connected: (env: E, app: App) => Promise<Record<string, string>>
  compiled: ReturnType<typeof compiled>
  /** read the space, the app and the caller's standing again */
  reacquire: (ctx: PreviewCtx<E>, space: Space, app: App) => Promise<
    { space: Space; app?: App; who: Who }
  >
  /** who a paired TV shows for */
  screen: (dir: Directory, eid: string) => Promise<{ person: string } | null>
  /** the platform's frame around a draft, for a member signed in */
  framePage: (
    req: Request,
    env: E,
    space: Space,
    app: App,
    mount: string,
    draft?: string,
  ) => Promise<Response | null>
  feedback: (
    req: Request,
    env: E,
    dir: Directory,
    from: { app: { space: Space; app: App }; person: string | null },
  ) => Promise<Response>
  forms: (
    asked: {
      req: Request
      env: E
      space: Space
      app: App
      path: string
      who: Who
    },
  ) => Promise<Response | null>
  /** the app's doors under its `/api/`, by the router the released app has */
  api: (
    req: Request,
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    path: string,
    who: Who,
    c: Clock,
    mount: string,
    visitor: Request,
  ) => Promise<Response>
  /** waits for the script just uploaded for `app` to answer */
  answering: (env: E, space: Space, app: App) => Promise<void>
  /** what the app's worker answers */
  ran: (
    env: E,
    space: Space,
    app: App,
    req: Request,
    who: Who,
    options: { preview: boolean; deadline?: number },
  ) => Promise<Response | null>
  woven: AppPages<E>['woven']
  /** what a walled page keeps in place of the browser's storage */
  storing: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    at: string,
  ) => Promise<string>
}

/** A preview link's address: where it is mounted, and the whole of it. */
export type LinkAt = { mount: string; at: string }

/** A draft marked as previewed, and its link. */
export type Linked = LinkAt & { draft: AppDraft; link: string }

/** A host's previews. */
export type AppPreviews<E> = {
  branches: (env: E, space: Space, app: App) => Branches
  branchWords: (
    env: E,
    space: Space,
    app: App,
    store: Door,
    who: Who,
    keys: string[],
    read: (path: string) => Promise<Uint8Array | null>,
  ) => Promise<void>
  unbranched: (env: E, space: Space, app: App, d: AppDraft) => Promise<void>
  unscripted: (
    env: E,
    app: App,
    d: Pick<AppDraft, 'eid' | 'by'>,
  ) => Promise<void>
  buildPreview: (env: E, work: PreviewWork) => Promise<PreparedPreview>
  watching: (env: E, space: Space, app: App, person?: string | null) => Tell
  linkOf: (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    who: Who,
    of: AppDraft,
    screen?: string,
  ) => Promise<Linked>
  issued: (
    ctx: Pick<PreviewCtx<E>, 'env' | 'dir' | 'person'>,
    space: Space,
    app: App,
    of: string | { version: number },
    screen?: string,
  ) => Promise<LinkAt>
  preparedDraft: (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    who: Who,
    of: AppDraft,
    args: Record<string, unknown>,
  ) => Promise<Linked & { space: Space; app: App; frontend?: string[] }>
  fetch: (req: Request, env: E) => Promise<Response>
}

/** Where a preview's person stands on what it opens. */
export type Targeted =
  & Omit<Awaited<ReturnType<Directory['target']>>, 'role'>
  & { role: Role | null }

let encode = (value: string) => new TextEncoder().encode(value)

let decode = (value: Uint8Array | null) =>
  value && new TextDecoder().decode(value)

let privateResponse = (res: Response) => {
  let headers = new Headers(res.headers)
  for (let [name, value] of Object.entries(PRIVATE)) headers.set(name, value)
  return walled(headed(res, headers))
}

let no = (status = 404) =>
  privateResponse(new Response('Preview unavailable', { status }))

/** Why the preview's store refused what a draft's file `from` gave it: the
 * store's own message, and, where the refusal is a misfit (@yaks/graph
 * `Misfit`), that the file names a word the draft's vocabulary does not
 * declare, or a value of another type than the word's.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   storeSaid('seed.json', '{"error":"Refused","message":"unknown component: note","misfit":true}'),
 *   'seed.json does not fit the draft’s vocabulary: unknown component: note. ' +
 *     'A misfit is a component or property the vocab file does not declare, ' +
 *     'or a value of another type than it declares: declare it there, or ' +
 *     'change seed.json to the words it declares',
 * )
 * assertEquals(
 *   storeSaid('vocab.yml', '{"error":"Refused","message":"a name is held"}'),
 *   'vocab.yml was refused: a name is held',
 * )
 * assertEquals(storeSaid('vocab.yml', 'gone'), 'vocab.yml was refused: gone')
 * ```
 */
export let storeSaid = (from: string, text: string): string => {
  let said: { message?: unknown; misfit?: unknown } = {}
  try {
    said = JSON.parse(text) ?? {}
  } catch { /* a body that is not JSON is the message itself */ }
  let message = typeof said.message == 'string' ? said.message : text
  return misfit(said)
    ? `${from} does not fit the draft’s vocabulary: ${message}. A misfit is ` +
      'a component or property the vocab file does not declare, or a value ' +
      `of another type than it declares: declare it there, or change ${from} ` +
      'to the words it declares'
    : `${from} was refused: ${message}`
}

let post = (
  store: Door,
  path: string,
  from: string,
  value: unknown,
  who: Who,
  headers: Record<string, string> = {},
) =>
  store.consume(
    path,
    async (res) => {
      if (!res.ok) throw rejected(res.status, storeSaid(from, await res.text()))
      await res.arrayBuffer()
    },
    { method: 'POST', body: JSON.stringify(value) },
    {
      ...vouched(who),
      'content-type': 'application/json',
      'x-yak-kernel': '1',
      ...headers,
    },
  )

// The app as its link serves one state of its draft: the app's store on the
// draft's branch, and its own dispatch script where the state has a worker.
// A link whose draft is closed has no branch, and reads the live app's rows,
// as a viewer (@yaks/platform/preview `viewer`).
// The store is told of the app as it serves (its release and access), since
// it is the live app's. What it shows (`shows`) goes with it, so a break
// there is filed as the preview's.
let previewing = (
  space: Space,
  app: App,
  link: string,
  source: string | null,
  mount: string,
  branch: number | null,
  shows: Shown,
  state?: Built,
): App => {
  let script = state?.worker
    ? state.script ?? scriptOf(app.eid, link)
    : undefined
  return {
    ...app,
    ...branch != null ? { branch } : {},
    shows,
    source,
    files: `${source}/private`,
    // Upload rows stay on the branch. Their immutable bytes use the app's
    // prefix so a later merge can serve them without copying them.
    blobs: blobPrefix(space, app),
    version: null,
    declaration: releaseOf(app),
    lenses: undefined,
    scope: 'store',
    script,
    worker: script ?? '',
    mount,
  }
}

// The names of the connections' bindings are part of it, never their values:
// a link whose worker was uploaded without one uploads again.
let fingerprint = async (
  modules: Module[],
  config: unknown,
  names: string[],
) =>
  await digest(JSON.stringify([
    config,
    ...names.length ? [names.toSorted()] : [],
    ...await Promise.all(
      modules.map(async (m) => [m.name, await digest(m.bytes)]),
    ),
  ]))

/** The state of a draft's link before its last write, `previous`, and its
 * files: null where that write left the link's state as it was. A state's
 * build compiles from it, and its branch setup starts from it, so the two
 * find it apart and run side by side. */
let priorOf = async (
  raw: Objects,
  space: Space,
  app: App,
  link: string,
  d: Pick<Draft, 'rows'>,
  source: string,
) => {
  let last = newest(d.rows)[0]?.at
  let files = overlaid(
    await served(raw, app),
    d.rows.filter((w) => w.at != last),
  )
  let before = stateOf(space.store, app.eid, link, files)
  return { files, previous: before == source ? null : before }
}

let readyAt = (source: string, branch: number) =>
  `${source}/.preview-branch-${branch}`

// The states this isolate has found or built, so a page's assets ask once.
let states = new Map<string, Built>()

let branchesReady = new Map<string, void>()

let HELD = 256

/** Passing storage, compiler, and upload failures keep the job preparing. */
export let retryPreview = (error: unknown): number | undefined =>
  error instanceof Unsent
    ? error.retry.after
    : error instanceof BucketUnavailable || error instanceof Unavailable ||
        evicted(error) || unheard(error) ||
        error instanceof CallError && error.code == 'unavailable' ||
        (error as { status?: number } | null)?.status == 503
    ? 1_000
    : undefined

/** A state that moved while it was being prepared is not the state's answer:
 * the next ask prepares it again. A draft nobody edited can read as moved for
 * a moment, as during a deploy, and that answer, kept, left its preview
 * "still preparing" for every later ask. */
export let movedPreview = (answer: PreparedPreview): boolean =>
  'moved' in answer

export let failedPreview = (
  work: PreviewWork,
  reason: string,
  error?: unknown,
): PreparedPreview => {
  if (!(error instanceof CallError) || retryPreview(error) != null) {
    defect(error ?? Error(reason), {
      request: 'prepare a preview',
      space: work.space,
      app: work.app,
      stage: 'branch' in work ? 'branch' : 'build',
    })
  }
  return {
    failed: {
      code: error instanceof CallError ? error.code : 'unavailable',
      reason,
    },
  }
}

let RESELECT = 3

class PreviewMoved extends CallError {
  constructor() {
    super('conflict', 'The draft kept changing during preview preparation.')
  }
}

// The builds each call has under way, by state (`previewFiles`).
let asking = new WeakMap<object, Map<string, Promise<Built | null>>>()

// Each draft's notices, one after another: a page hears its writes in order.
let queued = new Map<string, Promise<void>>()

let inTurn = (key: string, work: () => Promise<void>) => {
  let next = (queued.get(key) ?? Promise.resolve()).then(work, work)
  queued.set(key, next)
  void next.finally(() => {
    if (queued.get(key) == next) queued.delete(key)
  })
  return next
}

// A modules compile's stages (@yaks/esbuild/app-compiler `hashedRelease`) as a preview names
// them, under its own `preview_modules`: its scripts, its server's upload,
// and each package it waited on the compiler's container to pack.
let STAGES: Record<string, string> = { modules: 'scripts' }

/** A preview opens a person's current access to the app's source. */
export let targetOf = async (
  dir: Pick<Directory, 'target' | 'platform' | 'sitting'>,
  space: string,
  person: string,
  app?: string,
): Promise<Targeted> => {
  let found = await dir.target(space, person, app)
  if (!found.space) return found
  let code = appStanding(found.role, found.grants)
  if (appCodes(code)) return { ...found, role: code.role }
  if (await admin({ dir, person })) return { ...found, role: 'owner' as const }
  return found.grants?.length
    ? { ...found, role: writes(code.role) ? null : code.role }
    : found
}

// What a stored link opens, read as a ticket would be (`admits`): none for
// one revoked.
let ticketOf = (l: PreviewLink | null): Ticket | null =>
  l && {
    app: l.app,
    space: l.space,
    person: l.person,
    of: l.draft,
    ...l.version != null ? { version: l.version } : {},
    ...l.screen ? { screen: l.screen } : {},
  }

// What a preview link keeps of its deadline to answer once its app's worker
// has timed out.
let ANSWER = 500

// The least a preview's worker is given to answer in. A link whose
// preparation left less says it is still preparing: a worker called then
// would time out on the platform's time, filed as its app's break.
let WORKER = 1_000

// The least it is given when preparing took longer than what is left. The next
// ask finds the preview prepared and has the whole wait, so it is worth asking
// again: a page whose own queries took 1.1 s each was started with 2 s left,
// and they ran out of time (bug a3aabb6b, 2026-12-30). A preview that was
// already prepared gains nothing by it, so it keeps the shorter least.
let PREPARED = 4_000

// A preview read an app's worker makes (its FILES door) is answered before
// the request carrying it gives up (`left`, which the worker's own deadline
// sets through the shim): a preview still preparing then says so to the app,
// instead of the app's worker timing out behind it.
let previewMs = () =>
  Math.max(0, Math.min(previewWait.kernel, (left() ?? Infinity) - ANSWER))

/** Previews over a host's directory, stores, pages and app workers. */
export let appPreviews = <E extends PreviewEnv>(
  host: PreviewHost<E>,
): AppPreviews<E> => {
  /** The branches of the app's store a draft's preview is given (written.ts
   * `previewed`). One is made on a draft's first preview (the store's
   * `#branching`): the store's first branch turns its versions on, and waits
   * while its live rows become their first versions; one that would wait past
   * that bound makes none yet, which is said for the caller to try again. One
   * another preview of the draft
   * stamped first is dropped, and a drop that fails is reported, since the
   * preview already has its branch. */
  let branches = (env: E, space: Space, app: App): Branches => ({
    make: () => branching(env, space, app),
    drop: async (branch) => {
      let { dropBranch } = await import('./draft-merge.ts')
      await dropBranch(host.store(env, space, app), branch).catch((e) =>
        caught(e, { request: 'drop branch', space: space.slug, app: app.slug })
      )
    },
  })

  /** Set the branch's app vocabulary from the selected draft. */
  let branchWords = async (
    env: E,
    space: Space,
    app: App,
    store: Door,
    who: Who,
    keys: string[],
    read: (path: string) => Promise<Uint8Array | null>,
  ): Promise<void> => {
    let vocabFile = keys.includes('vocab.yml') ? 'vocab.yml' : 'vocab.json'
    let doc = host.stated(
      decode(await read(vocabFile)) ?? '{}',
      vocabFile,
      decode(await read('package.json')) ?? undefined,
    )
    // A word the app's release already declares stays the app's here as in
    // its deploys (vocab.ts `unsaid`), though the link's store never held it.
    let held = Object.keys(
      (await host.declarationOf(env, space, app)).vocab.$defs ?? {},
    )
    await post(store, '/vocab', vocabFile, doc, who, {
      [ACCEPTED]: JSON.stringify(held),
    })
  }

  let branching = (env: E, space: Space, app: App) =>
    host.store(env, space, app).consume(
      '/branches',
      async (res) => {
        if (res.status == 503) {
          await res.body?.cancel()
          throw refuse(
            'unavailable',
            `${space.slug}/${app.slug} is still keeping its live rows as ` +
              'versions to preview drafts on, past what one call waits for; ' +
              'try again in a minute',
          )
        }
        if (!res.ok) throw await answered(res)
        return (await res.json() as { branch: { id: number } }).branch.id
      },
      { method: 'POST', body: '{}' },
      { 'x-yak-kernel': '1' },
    )

  /** A discarded draft's preview let go of: its branch dropped, with
   * everything its preview wrote, and its link's worker. */
  let unbranched = async (
    env: E,
    space: Space,
    app: App,
    d: AppDraft,
  ) => {
    if (d.branch != null) {
      let { dropBranch } = await import('./draft-merge.ts')
      await dropBranch(host.store(env, space, app), d.branch)
    }
    if (hasAppAccount(env)) {
      // The script its states shared before each worker had its own, untagged.
      await drop(env, scriptOf(app.eid, linkFor(app, d)), true)
    }
    await unscripted(env, app, d)
  }

  /** The scripts of a closed draft's link let go of. The link from before each
   * draft had its own serves the next draft too, whose states may run them. */
  let unscripted = async (
    env: E,
    app: App,
    d: Pick<AppDraft, 'eid' | 'by'>,
  ) => {
    let link = linkFor(app, d)
    if (link != d.eid || !hasAppAccount(env)) return
    for (let script of await scriptsTagged(env, linkTag(link))) {
      await drop(env, script, true)
    }
  }

  let recorded = async (env: E, source: string) => {
    let bytes = await servedObjects(env).read(`${source}/${RECORD}`)
    return bytes ? JSON.parse(decode(bytes)!) as Built : null
  }

  /**
   * Build one state of a draft for its link: stage its files, compile what the
   * state before it did not, upload its worker if that changed, and publish
   * the file index independently of the graph branch.
   */
  let built = async (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    link: string,
    d: Pick<Draft, 'files' | 'rows'>,
    source: string,
    draft: boolean,
    toolkit?: string,
  ): Promise<Built> => {
    let output = buildOf(source, toolkit)
    let raw = r2RawObjects(ctx.env.BLOBS)
    let inputs = ctx.clock?.since()
    let had = await recorded(ctx.env, output)
    if (had) return had
    let { files: beforeFiles, previous } = await priorOf(
      raw,
      space,
      app,
      link,
      d,
      source,
    )
    let prior = previous && buildOf(previous, toolkit)
    let before = prior ? await atRelease(raw, prior) : null
    // A rollout can reuse the old index's source texts and lock, but the
    // compiler still validates its outputs against the serving toolkit.
    if (!before && previous && prior != previous) {
      prior = previous
      before = await atRelease(raw, previous)
    }
    let prev = before && filesOf(before)
    let was = prev && prior ? await recorded(ctx.env, prior) : null
    let start = starting(
      d.files,
      prev,
      beforeFiles,
      d.rows.some((w) => w.path == LOCK),
    )
    // What the state before and the release know of the same bytes (their
    // texts and checks, and the release's fingerprints) is taken, not read and
    // written again: built from nothing, a state read every script, stylesheet
    // and file of the app twice over, most of 12 to 18 s of a preview (bug
    // 8afb4151).
    let release = app.source ? await atRelease(raw, app.source) : null
    let files = staged(raw, start, output, undefined, before, release, true)
    let read = (path: string) => files.files.read(`${output}/${path}`)
    let parsed = await configured(read)
    if (parsed.refused.length) {
      throw refuse('arguments', parsed.refused.join('\n'))
    }
    let bound = outside(parsed.config)
    if (!draft && bound.length) {
      throw refuse(
        'arguments',
        refusalWords(
          `This version's wrangler config binds ${bound.join(', ')}, which ` +
            'only its live release runs with. Open the current release with ',
          commandRef('app_preview', {
            space: space.slug,
            app: app.slug,
            released: true,
          }),
          '.',
        ),
      )
    }
    let frontend = bound.length > 0
    let keys = Object.keys(start)
    inputs?.('preview_inputs')
    ctx.doing?.('the draft is building its preview files')
    let main = sourceOf(parsed.config, (path) => keys.includes(path))
    // A space whose releases are modules of their own previews its drafts as
    // they will release (D-499), beside the preview before where it was built,
    // else the release (a draft's first write leaves a state before it that no
    // preview built, and compiling beside nothing compiled every script and
    // package again); the bundle compile makes what cannot be.
    let hashed = hashing(ctx.env, space)
      ? await previewStage(ctx, 'preview_modules', () =>
        hashedRelease(
          ctx.env,
          files.files,
          `${output}/`,
          frontend
            ? () => {
              let pages = files.manifest()
              delete pages[main]
              return pages
            }
            : files.manifest,
          !frontend && keys.includes(main) ? main : null,
          prev ? prior : app.source,
          (stage, work, of) =>
            previewStage(ctx, `preview_${STAGES[stage] ?? stage}`, work, of),
        ))
      : null
    let made: Compiled = hashed
      ? { lines: [], ...hashed.worker ? { worker: hashed.worker } : {} }
      : await previewStage(ctx, 'preview_compile', () =>
        host.compiled(
          ctx,
          space,
          { ...app, source: output },
          frontend ? { ...parsed.config, frontend } : parsed.config,
          keys,
          files.files,
          files.manifest,
        ))
    // The compiler can reread the toolkit if its catalog changed mid-build.
    if (toolkit && toolkit != await maker(ctx.env)) throw new PreviewMoved()
    let carrying = ctx.clock?.since()
    let modules = frontend ? null : made.worker?.modules ??
      (keys.includes(main) ? await carried(read, main) : null)
    let config = { ...parsed.config, main: made.worker?.main ?? main }
    // Bound as a release's worker is. The egress holds each call to the level
    // of the link it was made through.
    let secrets = modules ? await host.connected(ctx.env, app) : {}
    let worker = modules &&
      await fingerprint(modules, config, Object.keys(secrets))
    let script = worker ? scriptOf(app.eid, link, worker) : undefined
    carrying?.('preview_carry')
    if (modules && script && script != was?.script) {
      if (!hasAppAccount(ctx.env)) {
        throw refuse(
          'unavailable',
          'This platform has no app worker upload credential',
        )
      }
      ctx.doing?.('the draft worker is being uploaded')
      let send = () =>
        upload(
          ctx.env,
          script,
          modules,
          config,
          [],
          undefined,
          secrets,
          [previewsTag(app.eid), linkTag(link)],
        )
      await previewStage(ctx, 'worker_upload', send)
      // Its pages ask for it once it answers, as a release's do.
      await previewStage(
        ctx,
        'worker_start',
        () =>
          host.answering(ctx.env, space, { ...app, script, worker: script }),
      )
    }
    ctx.doing?.('the draft preview files are being published')
    let record: Built = {
      worker,
      ...script ? { script } : {},
      previous,
      ...frontend ? { frontend: bound } : {},
    }
    let text = JSON.stringify(record)
    await files.files.put(`${output}/${RECORD}`, encode(text))
    // The index contains RECORD, which tells other preview requests they
    // can skip this build. Do not expose it while the packs are still being
    // made: a concurrent preview would load all the loose modules instead.
    await previewStage(ctx, 'preview_publish_files', () =>
      files.finish(
        frontend ? { main, assets: parsed.config.assets } : {},
        null,
        { [RECORD]: text },
        hashed?.hashed,
        hashed
          ? (assets) =>
            previewStage(ctx, 'preview_packs', () =>
              pagesPacked(
                ctx.env,
                output,
                parsed.config,
                keys,
                read,
                assets,
                packedPages,
                (stage, work, of) =>
                  previewStage(ctx, `preview_${stage}`, work, of),
              )
                .catch((e) =>
                  caught(e, { request: 'preview page packs', source: output })
                ))
          : undefined,
      ))
    return record
  }

  let stood = async (env: E, raw: Objects, source: string, branch: number) => {
    if (await raw.has(readyAt(source, branch))) return true
    let old = await recorded(env, source)
    return !!old && old.previous === undefined
  }

  // The preview branch takes the words and seed rows of the file state before
  // running a page, from the state before it (`priorOf`), so it needs nothing
  // the state's build makes and runs beside it. A failed setup leaves the state
  // available to static reads and is retried by the next page.
  let standing = async (
    env: E,
    space: Space,
    app: App,
    candidate: App,
    link: string,
    files: Draft['files'],
    before: Awaited<ReturnType<typeof priorOf>>,
    branch: number,
    who: Who,
  ) => {
    let raw = r2RawObjects(env.BLOBS)
    let source = candidate.source!
    if (await raw.has(readyAt(source, branch))) return
    let prev = before.previous && await stood(env, raw, before.previous, branch)
      ? before.files
      : null
    let read = (path: string) =>
      files[path] ? raw.read(addressed(files[path])) : Promise.resolve(null)
    let store = host.store(env, space, candidate)
    await post(store, '/draft-runtime', 'draft runtime', candidate, who)
    if (resets(files, prev)) {
      await branchWords(env, space, app, store, who, Object.keys(files), read)
    }
    // A store not yet seeded takes the seed files that moved, whole. One seeded
    // before takes its draft's whole seed, merged as the next release would
    // merge it (graph.ts `#branchSeed`).
    let seeds = seeding(files, prev)
    if (seeds.length) {
      let paths = app.seeded ? Object.keys(files).filter(seedy) : seeds
      let seed = loaded(
        await Promise.all(paths.map(async (path) => ({
          path,
          text: decode(await read(path)) ?? '',
        }))),
      )
      if (seed.length) {
        let door = '/apply'
        let bundles = pinned(seed, link)
        if (app.seeded) {
          let moved = seeding(files, await served(raw, app)).length > 0
          door = '/seed?' +
            new URLSearchParams({
              from: app.eid,
              ...moved ? { moved: '1' } : {},
            })
          // A release merges by fixed eid and never writes a `$alias` row
          // again, so those keep their aliases.
          bundles = seed.map((s) => s.bundle)
        }
        await post(store, door, paths.join(', '), bundles, who)
      }
    }
    await raw.put(readyAt(source, branch), encode('1'))
  }

  /** Reopen the admitted target and build only the snapshot the caller asked
   * for. A newer edit gets its own job and never inherits this result. */
  let buildPreview = async (
    env: E,
    work: PreviewWork,
  ): Promise<PreparedPreview> => {
    let timing = clock()
    let opening = timing.since()
    // The log says which check found the state moved, so an edit can be told
    // from two kernels disagreeing during a deploy.
    let outdated = (why: string): PreparedPreview => {
      console.log('preview moved', why)
      return { moved: true }
    }
    let dir = host.directory(env)
    let { space, app, role } = await targetOf(
      dir,
      work.space,
      work.person,
      work.app,
    )
    if (!space || !app || space.trashed || app.trashed || !writes(role)) {
      throw refuse('missing', 'This preview is no longer available.')
    }
    let raw = r2RawObjects(env.BLOBS)
    let draft = 'draft' in work
      ? await openDraft(dir, app, work.draft).catch((e) => {
        if (e instanceof CallError && e.code == 'missing') return null
        throw e
      })
      : null
    if ('draft' in work && !draft) return outdated('draft closed')
    let d = 'version' in work
      ? await dir.deployAt(app, work.version).then((release) =>
        release && { files: release.files, rows: [] }
      )
      : await drafting(raw, dir, app, draft)
    if (
      !d || stateOf(space.store, app.eid, work.link, d.files) != work.source
    ) {
      if (draft) return outdated('state')
      throw refuse(
        'conflict',
        'The preview changed while preparing. Open the link again.',
      )
    }
    opening('preview_open')
    let ctx = { env, dir, person: work.person, clock: timing }
    let { source, link } = work
    if (!('branch' in work) || work.branch == null) {
      // For a while after a deploy the asker and this job can run different
      // versions. This one compiles with its own toolkit and says where that
      // put the files: answering "moved" refused every ask until they agreed.
      let asked = 'draft' in work ? work.toolkit : undefined
      let toolkit = asked && await maker(env)
      try {
        let state = await built(
          ctx,
          space,
          app,
          link,
          d,
          source,
          'draft' in work,
          toolkit,
        )
        return {
          built: toolkit == asked
            ? state
            : { ...state, output: buildOf(source, toolkit) },
          timing: timing.stages(),
        }
      } catch (e) {
        if (e instanceof PreviewMoved) return outdated('build')
        throw e
      }
    }
    let branch = work.branch
    if (!draft || draft.branch != branch) return outdated('branch')
    let before = await priorOf(raw, space, app, link, d, source)
    await previewStage(ctx, 'preview_branch_setup', () =>
      standing(
        env,
        space,
        app,
        previewing(space, app, link, source, '', branch, { draft: draft.eid }),
        link,
        d.files,
        before,
        branch,
        {
          person: work.person,
          role: work.viewer ? 'viewer' : role,
          via: work.via,
          actor: work.actor,
        },
      ))
    return { standing: true, timing: timing.stages() }
  }

  let prepare = async (
    ctx: Pick<PreviewCtx<E>, 'env' | 'clock'>,
    work: PreviewWork,
    deadline?: number,
    after?: number,
  ): Promise<PreparedPreview | null> => {
    let { env } = ctx
    let objects = env.OUTLAST!
    let id = objects.idFromName(previewHome(work))
    let time = env.CLOCK ?? system
    let ask = (wait: number) =>
      retried(
        () => objects.get(id).preparePreview(work, wait, after),
        true,
        evicted,
        jittered(time),
      )
    // The first ask waits, so the job runs in it rather than when the object's
    // alarm rings (@yaks/durable-object `job`); a deadline already passed only
    // starts the job.
    let wait = () =>
      deadline == null ? 30_000 : Math.max(0, deadline - time.now())
    let asking = ctx.clock?.since()
    let out = await waiting('preview_prepare', () => ask(wait()))
    while (!out && deadline == null) {
      out = await waiting('preview_prepare', () => ask(wait()))
    }
    asking?.('branch' in work ? 'preview_branch_job' : 'preview_files_job')
    ctx.clock?.include(out?.timing ?? null)
    if (out && 'moved' in out) throw new PreviewMoved()
    if (out && 'failed' in out) throw refuse(out.failed.code, out.failed.reason)
    return out
  }

  let previewFiles = (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    d: Pick<Draft, 'files' | 'rows'>,
    work: PreviewWork,
    deadline?: number,
  ): Promise<Built | null> => {
    let output = buildOf(
      work.source,
      'draft' in work ? work.toolkit : undefined,
    )
    let state = states.get(output)
    if (state) return Promise.resolve(state)
    // One call asking for a state twice at once (a preview's early build and
    // its `following`) shares the one build, with or without an invocation
    // scope for `sharing` to share it in.
    let mine = asking.get(ctx) ?? new Map<string, Promise<Built | null>>()
    asking.set(ctx, mine)
    let had = mine.get(output)
    if (had) return had
    let build = filesFor(ctx, space, app, d, work, output, deadline)
    let forget = () => void mine.delete(output)
    build.then(forget, forget)
    mine.set(output, build)
    return build
  }

  let filesFor = async (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    d: Pick<Draft, 'files' | 'rows'>,
    work: PreviewWork,
    output: string,
    deadline?: number,
  ): Promise<Built | null> => {
    let { source, link } = work
    if (!ctx.env.OUTLAST) {
      return sharing(
        states,
        output,
        () =>
          built(
            ctx,
            space,
            app,
            link,
            d,
            source,
            'draft' in work,
            'draft' in work ? work.toolkit : undefined,
          ),
        HELD,
      )
    }
    let found = async () => {
      let finding = ctx.clock?.since()
      let state = await recorded(ctx.env, output)
      finding?.('preview_recorded')
      if (state) return state
      let out = await prepare(ctx, work, deadline)
      if (!out) return null
      if (!('built' in out)) throw Error('The preview build omitted its files.')
      return out.built
    }
    let had = await found()
    return had && sharing(states, output, () => Promise.resolve(had), HELD)
  }

  /** A draft as it stands now, and the job that builds that state for its
   * link. A preview, a page and a write that ask for one state name one job. */
  let draftWork = async (
    ctx: Pick<PreviewCtx<E>, 'env' | 'dir' | 'person'>,
    space: Space,
    app: App,
    of: AppDraft,
    link: string,
  ) => {
    let d = await drafting(r2RawObjects(ctx.env.BLOBS), ctx.dir, app, of)
    let source = stateOf(space.store, app.eid, link, d.files)
    // A new write can restore an earlier file hash. Its preparation must not
    // reuse the moved result of a job that observed the intervening edit.
    let revision = `${app.version ?? 0}:${newest(d.rows)[0]?.eid ?? ''}`
    let work = {
      space: space.eid,
      app: app.eid,
      person: ctx.person,
      link,
      source,
      draft: of.eid,
      revision,
      toolkit: await maker(ctx.env),
    }
    return { d, work }
  }

  /** Start building the state a write left in a draft, so the preview after it
   * finds the compile done or under way rather than starting it. The build runs
   * in Outlast's preview job, as a preview's does: at once for a write that
   * came alone, and for one in a burst once the writes settle (`settling`), so
   * of a burst only the first and last states are compiled, the others' jobs
   * finding their draft moved on. A preview asking
   * for the state sooner starts it then. */
  let building = async (
    env: E,
    space: Space,
    app: App,
    person: string,
    draft: string,
    link: string,
  ) => {
    if (!env.OUTLAST) return
    let dir = host.directory(env)
    let of = await openDraft(dir, app, draft)
    let ctx = { env, dir, person }
    let { d, work } = await draftWork(ctx, space, app, of, link)
    if (await recorded(env, buildOf(work.source, work.toolkit))) return
    // The build compiles once the writes settle, and a compiler idle for two
    // minutes has slept: it wakes while they settle, not once the build asks
    // (bug 8afb4151).
    if (env.ESBUILD) {
      background(
        env.ESBUILD.warm().catch((e) =>
          caught(e, {
            request: 'compiler warm',
            space: space.slug,
            app: app.slug,
          })
        ),
      )
    }
    await prepare(ctx, work, 0, settling(d.rows)).catch((e) => {
      // A draft that does not build is said to the preview that asks for it.
      if (!(e instanceof CallError)) throw e
    })
  }

  // The directory still admits every request. The marker names the already
  // built files without replaying all of the draft's writes for each asset.
  let draftAsset = (space: Space, app: App, of: AppDraft) =>
    `${space.store}/.draft-builds/${app.eid}/${of.eid}.json`
  let assetRevision = (
    app: App,
    of: AppDraft,
    link: string,
    head: string | null,
    toolkit: string,
  ) =>
    JSON.stringify([
      app.source,
      app.version,
      app.commit,
      of.commit,
      link,
      head,
      toolkit,
    ])

  /** The app as a draft stands now, built for the link where no isolate has
   * served this state before, or as released once it is closed; or as an
   * earlier `release` shipped it, built the same way over the live rows. */
  let following = async (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    of: AppDraft | null,
    link: string,
    mount: string,
    who: Who,
    release: Version | null = null,
    staticFile = false,
    deadline?: number,
  ): Promise<(App & { frontend?: string[] }) | null> => {
    let target = { space: space.eid, app: app.eid, person: ctx.person, link }
    if (!of && release && release.version != app.version) {
      let { files } = release
      // A version that shipped with no worker is its release's files, already
      // built, so its link waits on no preparation (T-7836). One with a worker
      // is built for the link: its released script holds the live app's
      // bindings.
      if (
        release.source && !release.worker &&
        await atRelease(r2RawObjects(ctx.env.BLOBS), release.source)
      ) {
        return previewing(space, app, link, release.source, mount, null, {
          version: release.version,
        })
      }
      let source = stateOf(space.store, app.eid, link, files)
      let state = await previewFiles(ctx, space, app, { files, rows: [] }, {
        ...target,
        source,
        version: release.version,
      }, deadline)
      return state &&
        previewing(space, app, link, source, mount, null, {
          version: release.version,
        }, state)
    }
    // A closed draft's link shows what was released, which the app already
    // serves built: its release's files and its own worker. Building that
    // release again as a preview put a compile and a worker upload in front of
    // the first visit after every release, and one that never finished held
    // every visit for the request's whole minute (90344f8c).
    if (!of) {
      return {
        ...previewing(space, app, link, app.source ?? null, mount, null, {
          version: app.version,
        }),
        script: app.script,
        worker: app.worker ?? '',
      }
    }
    let raw = r2RawObjects(ctx.env.BLOBS)
    let key = draftAsset(space, app, of)
    let [head, toolkit] = await Promise.all([
      ctx.dir.draftHead(app, of.eid),
      maker(ctx.env),
    ])
    let revision = assetRevision(app, of, link, head, toolkit)
    if (staticFile) {
      let kept = await raw.read(key).then((bytes) =>
        bytes && JSON.parse(decode(bytes)!) as {
          revision: string
          source: string
          state: Built
        }
      ).catch((error) => {
        caught(error, { request: 'read draft asset build', app: app.eid })
        return null
      })
      if (kept?.revision == revision && !kept.state.worker) {
        let candidate = previewing(
          space,
          app,
          link,
          kept.state.output ?? buildOf(kept.source, toolkit),
          mount,
          of.branch,
          { draft: of.eid },
          kept.state,
        )
        candidate.files = `${kept.source}/private`
        return kept.state.frontend
          ? { ...candidate, frontend: kept.state.frontend }
          : candidate
      }
    }
    let drafted = ctx.clock?.since()
    let { d, work } = await draftWork(ctx, space, app, of, link)
    drafted?.('preview_work')
    let { source } = work
    let branch = of.branch
    // The branch is set up from the state before this one (`standing`), so it
    // is prepared beside the build rather than after it; a static file reads
    // the branch only through a worker, which only the build says it has.
    let stand = async (branch: number) => {
      let key = readyAt(source, branch)
      if (branchesReady.has(key)) return true
      if (ctx.env.OUTLAST) {
        let raw = r2RawObjects(ctx.env.BLOBS)
        let standing = ctx.clock?.since()
        let stood = await raw.has(key)
        standing?.('preview_branch_ready')
        if (!stood) {
          let out = await prepare(ctx, {
            ...work,
            branch,
            via: who.via,
            actor: who.actor,
            viewer: who.role == 'viewer',
          }, deadline)
          if (!out) return false
          if (!('standing' in out)) {
            throw Error('The preview branch did not finish setup.')
          }
        }
        await sharing(branchesReady, key, () => Promise.resolve(), HELD)
        return true
      }
      let raw = r2RawObjects(ctx.env.BLOBS)
      await sharing(
        branchesReady,
        key,
        () =>
          previewStage(ctx, 'preview_branch_setup', async () =>
            standing(
              ctx.env,
              space,
              app,
              previewing(space, app, link, source, mount, branch, {
                draft: of.eid,
              }),
              link,
              d.files,
              await priorOf(raw, space, app, link, d, source),
              branch,
              who,
            )),
        HELD,
      )
      return true
    }
    let beside = branch != null && !staticFile ? stand(branch) : null
    // The build's refusal is the one said; the branch's waits behind it.
    beside?.catch(() => {})
    let state = await previewFiles(ctx, space, app, d, work, deadline)
    if (!state) return null
    let candidate = previewing(
      space,
      app,
      link,
      state.output ?? buildOf(source, work.toolkit),
      mount,
      branch,
      { draft: of.eid },
      state,
    )
    // Private data paths are tied to the draft source, not its build.
    candidate.files = `${source}/private`
    let after = !beside && branch != null && state.previous !== undefined &&
      !!state.worker
    if (after || beside) ctx.doing?.('the draft data branch is being prepared')
    if (!await (beside ?? (after ? stand(branch!) : true))) return null
    if (branch != null && !staticFile) {
      await post(
        host.store(ctx.env, space, candidate),
        '/draft-runtime',
        'draft runtime',
        candidate,
        who,
      )
    }
    if (!state.worker) {
      // A write during a paged history read can change the snapshot. Do not
      // publish it under the earlier head. The next page can publish its build.
      ctx.dir.reread()
      try {
        if (await ctx.dir.draftHead(app, of.eid) == head) {
          await raw.put(
            key,
            encode(JSON.stringify({ revision, source, state })),
          )
        }
      } catch (error) {
        caught(error, { request: 'keep draft asset build', app: app.eid })
      }
    }
    return state.frontend
      ? { ...candidate, frontend: state.frontend }
      : candidate
  }

  // The last plan a page could have loaded. Writes can arrive before a page
  // asks for their state, so walk past those unbuilt states to the last built
  // one. Undoing the draft's writes ends at the serving release's source files.
  // Each state is a read of its index, so they are looked for several at once
  // (`firstFound`): a write is told after it lands, and a draft written many
  // times since its last build would otherwise wait a round trip per write.
  let reached = async (
    env: E,
    space: Space,
    app: App,
    news: Drafted,
    before?: Draft,
  ): Promise<Drafted> => {
    if (!before) return news
    let raw = r2RawObjects(env.BLOBS)
    let plan = async () => {
      let toolkit = await maker(env)
      let index = await firstFound(
        undone(before.files, newest(before.rows)),
        async (files) => {
          let source = stateOf(space.store, app.eid, news.link, files)
          return await filesIn(raw, buildOf(source, toolkit)) ??
            await filesIn(raw, source)
        },
      )
      if (index) {
        return pageInputs((path) =>
          index[path] ? raw.read(addressed(index[path])) : Promise.resolve(null)
        )
      }
      return app.source
        ? pageInputs((path) => before.view.read(`${app.source}/${path}`))
        : null
    }
    let pages = await plan()
    return pages ? { ...news, files: entered(news.files, pages) } : news
  }

  /** Each write to a draft, and its release, told to the pages of the draft's
   * preview link the way a release is told to the app's (the store's
   * `/drafted`); a draft nobody previewed has none (written.ts `previewed`). A
   * write by `person` starts building the state it left for the link
   * (`building`), apart from the write, previewed or not: the preview after it
   * finds the compile done or under way, as the link is the draft's from its
   * first write (`linkFor`). */
  let watching =
    (env: E, space: Space, app: App, person?: string | null): Tell =>
    (news, before) => {
      let { branch, ...told } = news
      if (person && news.draft) {
        background(
          building(env, space, app, person, news.draft, news.link).catch((e) =>
            caught(e, {
              request: 'draft build',
              space: space.slug,
              app: app.slug,
            })
          ),
        )
      }
      // A link's pages are on its draft's branch; a draft with none has none.
      if (branch == null) return Promise.resolve()
      // The pages hear of the write apart from it: the write has landed, and
      // the caller waits on neither the walk to the last built state nor the
      // app's store, which a busy store held for seconds (T-5250). Notices
      // of one draft go out in the order its writes landed (`inTurn`).
      background(
        inTurn(
          news.draft ?? news.link,
          () => apart(() => notify(env, space, app, branch, told, before)),
        ),
      )
      return Promise.resolve()
    }

  let notify = async (
    env: E,
    space: Space,
    app: App,
    branch: number,
    told: Omit<Drafted, 'branch'>,
    before?: Draft,
  ) => {
    try {
      told = await reached(env, space, app, told as Drafted, before)
    } catch (e) {
      caught(e, { request: 'draft entries', space: space.slug, app: app.slug })
    }
    try {
      await host.store(env, space, { ...app, branch }).consume(
        '/drafted',
        async (res) => {
          if (!res.ok) throw await answered(res)
          await res.arrayBuffer()
        },
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ draft: told }),
        },
        { 'x-yak-kernel': '1' },
      )
    } catch (e) {
      caught(e, { request: 'draft notice', space: space.slug, app: app.slug })
    }
  }

  /** A draft's preview link for the caller (`ctx.person`), with the draft
   * marked as previewed, so its writes are told to the link's pages from now
   * on: where it is mounted, and its address. Nothing is built until a page
   * or a later write asks for it (`watching`). A link for a paired TV names its
   * `screen`. */
  let linkOf = async (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    who: Who,
    of: AppDraft,
    screen?: string,
  ) => {
    let marking = ctx.clock?.since()
    let draft = await previewed(
      ctx.dir,
      space,
      app,
      of,
      who,
      branches(ctx.env, space, app),
    )
    marking?.('preview_marked')
    let issuing = ctx.clock?.since()
    let code = await issued(ctx, space, app, draft.eid, screen)
    issuing?.('preview_issued')
    return { draft, link: linkFor(app, draft), ...code }
  }

  /** The link to a draft by its id alone, marking nothing, or to one
   * `version` of the app: a draft no longer open shows what was released, and
   * a version that release of the app, read-only (`target`). It is a stored
   * `preview_link` whose random code its address carries, for the caller
   * (`ctx.person`) and the screen it is for. One already standing for them is
   * the same link, so an address sent to somebody keeps opening until it is
   * revoked (`revoked`) or its draft is discarded. */
  let issued = async (
    ctx: Pick<PreviewCtx<E>, 'env' | 'dir' | 'person'>,
    space: Space,
    app: App,
    of: string | { version: number },
    screen?: string,
  ) => {
    let shows = typeof of == 'string' ? { draft: of } : of
    let held = (await ctx.dir.previewLinks(
      typeof of == 'string' ? of : { app: app.eid, version: of.version },
    )).find((l) =>
      l.app == app.eid && l.person == ctx.person &&
      l.screen == (screen ?? null)
    )
    let code = held?.code
    if (!code) {
      code = codeOf(crypto.getRandomValues(new Uint8Array(12)))
      await ctx.dir.stamp({
        entities: [{
          entity: { eid: mint() },
          preview_link: {
            code,
            app: app.eid,
            space: space.eid,
            person: ctx.person,
            ...shows,
            ...screen ? { screen } : {},
          },
        }],
      }, vouched({ person: ctx.person, role: null }))
    }
    let mount = linkMount(app.slug, code)
    return {
      mount,
      at: `https://${spaceHost(ctx.env, space.slug)}${mount}`,
    }
  }

  /** Build a draft for its private link, following it while writes land. */
  let preparedDraft = async (
    ctx: PreviewCtx<E>,
    space: Space,
    app: App,
    who: Who,
    of: AppDraft,
    args: Record<string, unknown>,
  ) => {
    for (let attempt = 0;; attempt++) {
      // Marking the draft previewed changes nothing its files build from, so
      // the build starts now, beside it, and `following` joins it.
      let building = draftWork(ctx, space, app, of, linkFor(app, of))
        .then(({ d, work }) => previewFiles(ctx, space, app, d, work))
      building.catch(() => {})
      ctx.doing?.('the private draft link is being prepared')
      let held = await previewStage(
        ctx,
        'preview_link',
        () => linkOf(ctx, space, app, who, of),
      )
      let { draft, link, mount } = held
      ctx.doing?.('the draft is building for its private link')
      try {
        let preview = await previewStage(
          ctx,
          'preview_draft',
          () => following(ctx, space, app, draft, link, mount, who),
        )
        return { ...held, space, app, frontend: preview?.frontend }
      } catch (e) {
        if (!(e instanceof PreviewMoved)) throw e
        if (attempt == RESELECT) {
          throw refuse(
            e.code,
            refusalWords(
              `${e.message} When writes settle, retry `,
              commandRef('app_preview', {
                ...args,
                space: space.slug,
                app: app.slug,
                draft: of.eid,
              }),
            ),
          )
        }
      }
      ctx.dir.reread()
      let now = await host.reacquire(ctx, space, app)
      space = now.space
      app = now.app!
      who = now.who
      of = (await shownDraft(
        { directory: ctx.dir, time: ctx.env.CLOCK },
        space,
        app,
        who,
        of.eid,
        args,
      ))!
    }
  }

  let target = async (req: Request, env: E) => {
    let url = new URL(req.url)
    let aim = aimed(url.pathname)
    if (!aim || !env.SESSION_SECRET) return null
    let dir = host.directory(env)
    let entry = await dir.previewLink(aim.code)
    let ticket = ticketOf(entry)
    if (!entry || !ticket) return null
    let [found, paired, rows, release] = await Promise.all([
      targetOf(dir, ticket.space, ticket.person, ticket.app),
      ticket.screen ? host.screen(dir, ticket.screen) : null,
      dir.drafts({ eid: ticket.app } as App),
      ticket.version == null
        ? null
        : dir.deployAt({ eid: ticket.app } as App, ticket.version),
    ])
    let { space, app: held, role } = found
    if (
      !space || !held || (ticket.version != null && !release) ||
      !admits(ticket, { space, app: held, role }, {
        host: url.hostname,
        app: aim.app,
        paired: paired?.person,
      }, env)
    ) return null
    // The draft it shows while that draft is open, and the release once it is
    // closed, read-only; or the release of the version it names.
    let of = release ? null : shows(ticket, withLegacy(held, rows))
    let link = of ? linkFor(held, of) : release?.eid ?? ticket.of
    let { mount } = aim
    let staticFile = ['GET', 'HEAD'].includes(req.method) &&
      !aim.path.startsWith('/api/') && !pagePath(aim.path)
    // An open draft previewed before drafts had branches takes one now, as the
    // person whose link it is. One its store cannot make yet is made later, and
    // its pages' doors wait for it (`fetch`).
    if (of && of.branch == null && !staticFile) {
      of = await previewed(
        dir,
        space,
        held,
        of,
        { person: ticket.person, role: role!, via: ticket.app },
        branches(env, space, held),
      ).catch((e) => {
        if (e instanceof CallError) return of
        throw e
      })
    }
    let app = previewing(
      space,
      held,
      link,
      held.source ?? null,
      mount,
      of?.branch ?? null,
      of ? { draft: of.eid } : { version: release?.version ?? held.version },
    )
    // A worker callback must hold this preview's grant, but gets no data
    // authority beyond the link itself, including through env.APP.
    let grant = await granted(req, env.SESSION_SECRET, grantee(space, app))
    if (bearing(req) && !grant) return null
    return {
      dir,
      space,
      app: held,
      person: ticket.person,
      role: role!,
      of,
      release,
      link,
      preview: app,
      who: viewer(ticket, role!, !!of, entry.eid),
      reads: reading(ticket, !!of),
      path: aim.path,
      mount,
      staticFile,
    }
  }

  let serve = async (
    req: Request,
    env: E,
    signal?: AbortSignal,
    deadline?: number,
    attempt = 0,
  ): Promise<Response> => {
    let found = await waiting('preview_admission', () => target(req, env))
    signal?.throwIfAborted()
    if (!found) return no()
    let { dir, space, who, path, mount } = found
    let visitor = req
    // A page of the link opened in a tab by a signed-in member of the app is
    // the platform's frame page, which wears their side-car around the walled
    // draft; the frame's own request is answered below, as anyone's is.
    if (
      !found.staticFile && !path.startsWith('/api/') &&
      !path.startsWith(FORM) &&
      !bearing(req)
    ) {
      let page = navigating(req) &&
        await host.framePage(req, env, space, found.app, mount, found.of?.eid)
      if (page) return page
    }
    // No ambient platform login follows a preview or reaches its app code.
    let headers = new Headers(req.headers)
    headers.delete('cookie')
    // The wall gives the draft's page no origin, and the app's code checks for
    // its own. Whoever holds the link may ask it anything, so its page's
    // requests say the address they are made at, as the released app's do.
    if (headers.get('origin') == 'null') {
      headers.set('origin', new URL(req.url).origin)
    }
    if (ours(headers.get('authorization'))) headers.delete('authorization')
    req = new Request(req, {
      headers,
      ...signal ? { signal: AbortSignal.any([req.signal, signal]) } : {},
    })
    // A draft link identifies the app. The visitor gets their own private
    // chat receipt, even when the link itself names a signed-in writer.
    if (path == '/api/feedback') {
      return privateResponse(
        await host.feedback(req, env, dir, {
          app: { space, app: found.app },
          person: null,
        }),
      )
    }
    // A form is shown and filled on the draft's branch. A sign-up there
    // is kept with the draft and sends no letter.
    if (path.startsWith(FORM) && ['GET', 'POST'].includes(req.method)) {
      if (found.of && found.of.branch == null) return no(503)
      if (found.reads && req.method == 'POST') return no(403)
      let answer = await host.forms({
        req,
        env,
        space,
        app: found.preview,
        path: path.slice(4),
        who,
      })
      return answer ? privateResponse(answer) : no()
    }
    let to = door({
      path,
      method: req.method,
      reads: found.reads,
      waiting: !!found.of && found.of.branch == null,
    })
    if (to.to == 'nothing') {
      if (!to.message) return no(to.status)
      return privateResponse(
        Response.json({ error: { message: to.message } }, {
          status: to.status,
        }),
      )
    }
    if (to.to == 'api') {
      // The seller's side of a sale (its customers' files, quotes and refunds)
      // is its worker's to ask, as on the released app. A page is a shopper.
      if (to.door.startsWith('/pay/') && !bearing(req)) {
        who = { ...who, role: 'viewer' }
      }
      let page = await host.api(
        req,
        env,
        dir,
        space,
        found.preview,
        to.door,
        who,
        clock(),
        mount,
        visitor,
      )
      return privateResponse(to.door == '/line' ? cors(page) : page)
    }
    // A script the page loads by its compiled module's name (the draft's
    // modules, as its release will serve them: @yaks/esbuild/app-compiler `hashedRelease`).
    // Its bytes are immutable; admission above already checked the link.
    let named = moduleNamed(req, path)
    if (named) {
      let got = await filesDoor(env).fetch(new Request(moduleAt(named)))
      return privateResponse(await moduleServed(req, got, false) ?? no())
    }
    let app: Awaited<ReturnType<typeof following>>
    let time = env.CLOCK ?? system
    let began = time.now()
    try {
      app = await waiting('preview_target', () =>
        following(
          { env, dir, person: found.person },
          space,
          found.app,
          found.of,
          found.link,
          mount,
          { person: found.person, role: found.role, via: found.app.eid },
          found.release,
          found.staticFile,
          deadline,
        ))
    } catch (e) {
      if (e instanceof PreviewMoved) {
        dir.reread()
        return attempt < RESELECT
          ? serve(req, env, signal, deadline, attempt + 1)
          : privateResponse(cors(previewWaiting(req, true)))
      }
      // What stops a state being built is the draft's to fix, said where the
      // person watching it will read it.
      if (!(e instanceof CallError)) throw e
      let what = found.release ? 'version' : 'draft'
      return privateResponse(
        new Response(`This ${what} does not build: ${e.message}`, {
          status: 409,
        }),
      )
    }
    if (!app) return privateResponse(cors(previewWaiting(req, true)))
    let took = time.now() - began
    signal?.throwIfAborted()
    let asset = assetAtPage(req, path)
    let internal = bearing(req)
    let guide = !internal && styleGuideRead(req.method, path)
    let read = () =>
      fileBytes(
        env,
        app.eid,
        prefixOf(space, app),
        path,
        app.source!,
        null,
        req.method,
        asset,
      )
    let works = !internal && !guide && !app.frontend && app.worker !== ''
    if (works && deadline != null) {
      let room = deadline - ANSWER - time.now()
      if (room < (took > room ? PREPARED : WORKER)) {
        return privateResponse(cors(previewWaiting(req, true)))
      }
    }
    let worker = !works ? null : await host.ran(env, space, app, req, who, {
      preview: true,
      // The worker's own timeout files a stalled worker on its app; it has
      // to end before the link's deadline does, with time left to answer.
      deadline: deadline == null ? undefined : deadline - ANSWER,
    })
    // The worker's 404 is its pass, as on the released app (apps.ts): the
    // draft's files answer behind it, and where they hold nothing either, that
    // 404 is the app's answer.
    let pass = worker?.status == 404 ? worker : null
    if (pass) worker = null
    let res = worker ?? await read()
    if (guide) {
      let { guidePage } = await import('@yaks/serving/app-style-guide')
      res = await guidePage(
        res,
        partialsFor(env, space, app),
        app.title || app.slug,
        new URL(mount, req.url).href,
      )
    }
    if (!worker && !internal && !asset) {
      let clean = res.status == 200 &&
        pageMove(req, res.headers.get(CLEAN_PAGE))
      let folder = res.status == 307 && res.headers.get('location')
      if (clean || folder) {
        await res.body?.cancel()
        await pass?.body?.cancel()
        return privateResponse(
          new Response(null, {
            status: clean ? 308 : 307,
            headers: { location: clean || folder + new URL(req.url).search },
          }),
        )
      }
    }
    if (!worker && res.status == 404) {
      let generated = await unwritten(req, env, space, app, path, mount)
      if (generated) {
        await res.body?.cancel()
        res = generated
      }
    }
    if (pass && res.status == 404) {
      await res.body?.cancel()
      res = pass
    } else await pass?.body?.cancel()
    if (
      res.status == 200 &&
      res.headers.get('content-type')?.startsWith('text/html')
    ) {
      let html = await host.woven(
        env,
        await res.text(),
        mount,
        mount,
        app,
        // The preview is walled (`privateResponse`), so the browser's own
        // storage throws in it; the page gets the platform's, as a sandboxed
        // app's does, kept in the preview's own store.
        //
        // A page the draft's worker asked for (its `env.FILES`) is woven on
        // its way out in the worker's answer, as a release's is, so it gets
        // no tags, scripts, copy or module map here: a page that ran the
        // hold on its first paint twice stayed hidden.
        internal
          ? ''
          : await host.storing(env, space, found.preview, who, mount),
        internal ? null : { badge: null, draft: found.link },
        baseOf(mount, res.headers.get('x-yak-file') ?? to.file.slice(1), false),
        req.url,
        // The draft's own copy, so a preview shows the copy as drafted.
        internal ? null : await copyFor(env, space, app, req, mount),
        undefined,
        app.source,
        internal ? undefined : partialsFor(env, space, app),
        internal ? 'worker' : 'modules',
      )
      // The URL already grants this preview. Its opaque-origin document
      // reads the same HTML with no credentials when a draft write arrives.
      return privateResponse(cors(
        new Response(req.method == 'HEAD' ? null : encode(html), {
          status: res.status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ))
    }
    if (sitemapPath(path)) {
      res = sitemapResponse(
        path,
        res,
        await pageLinksAt(env, app, mount, req.url),
      )
    }
    // The draft's own files answer its page, which has no origin, so it can
    // draw its pictures into its own picture (@yaks/feedback/svg-image).
    let file = new Response(res.body, res)
    return privateResponse(worker ? file : cors(file))
  }

  let fetch = (req: Request, env: E): Promise<Response> =>
    previewRead(req)
      ? ((ms) =>
        byDeadline(
          (signal) => serve(req, env, signal, (env.CLOCK ?? system).now() + ms),
          ms,
          (elapsed, waits, waited) => {
            if (stillPreparing(waits, waited, elapsed)) {
              return privateResponse(cors(previewWaiting(req, true)))
            }
            let tags = {
              request: 'preview link',
              elapsed_ms: String(elapsed),
              waiting: tagged(waits, 'handler'),
              waited: tagged(waited, 'none'),
            }
            // A link an app's store held for most of its time met that store
            // stalled, such as one the runtime has not started again after a
            // deploy: the store's bug, filed with every other door that waited
            // on it.
            let held = loopHeld(waits, waited, elapsed)
            let store = stalledOn(waits, elapsed)
            if (held) {
              defect(
                Error('The event loop was held past the preview link deadline'),
                { ...tags, held: JSON.stringify(held) },
                { fault: LOOP_HELD },
              )
            } else if (store) {
              defect(
                Error('The Store did not answer the preview link in time'),
                {
                  ...tags,
                  store,
                },
                { fault: STORE_TIMEOUT },
              )
            } else if (directoryStalled(waits, elapsed)) {
              defect(
                Error('The directory did not answer the preview link in time'),
                tags,
                { fault: DIRECTORY_STALL },
              )
            } else if (elapsed >= STALLED) {
              // A read answered sooner had a caller that spent its time before
              // asking, such as an app's worker after a slow store call. What
              // spent it is filed where it was (bug ce81d789).
              caught(
                Error('The preview link missed its response deadline'),
                tags,
              )
            }
            return privateResponse(cors(previewWaiting(req)))
          },
          env.CLOCK,
        ))(previewMs())
      : serve(req, env)

  return {
    branches,
    branchWords,
    unbranched,
    unscripted,
    buildPreview,
    watching,
    linkOf,
    issued,
    preparedDraft,
    fetch,
  }
}
