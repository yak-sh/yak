// A draft's private preview link (D-136180, D-453): the app as one of its
// drafts stands at each request, the draft's newest `written` rows over the
// release (written.ts), on a branch of the app's own store (graph.ts
// `#onBranch`): the live rows as of the branch's fork, under the preview's own
// writes, which the live app sees only once a release of the draft asks for
// them (app_deploy rows: all, draft-merge.ts). Each draft has a link and a branch of its own,
// made when it is first previewed, so several drafts of one app preview side
// by side, each with its own writes; once a release takes the draft, its link
// serves what was released, over the live rows. Discarding the draft drops its
// branch. Nothing here selects a release in the directory.
//
// Each state of the draft is served as a release named for the source it holds,
// built by the first request that finds it missing (`following`) and found
// again by any isolate after. A state starts from the one before the newest
// write: what that one compiled carries over, so a page script is compiled
// once per sha (@yaks/platform/app-compiler), and the worker, the branch's vocabulary and its
// seed rows are set up again only by the write that changed them. Each write
// is told to the link's pages (`watching`); public/release.js takes it there.
//
// The rules are @yaks/platform/preview's: where a link is mounted, whom its
// ticket admits, which door a request goes to, where a state is kept and
// what building it sets up again. This file does the reading and building
// they name: the directory, the draft's rows, R2 and the dispatch namespace.
import { stated } from './vocab.ts'
import {
  ACCEPTED,
  DIRECTORY_STALL,
  directoryStalled,
  LOOP_HELD,
  loopHeld,
  stalledOn,
  STORE_TIMEOUT,
} from '@yaks/platform/door'
import { FORM } from '@yaks/forms/routes'
import { declarationOf } from './declaration.ts'
import {
  copyFor,
  pageLinksAt,
  partialsFor,
  previewDoor,
  storeApi,
  storing,
  unwritten,
  woven,
} from './apps.ts'
import {
  appStore,
  type Directory,
  directory,
  type PreviewLink,
  releaseOf,
  url as appUrl,
} from './directory.ts'
import type { App, Shown, Space } from '@yaks/platform/directory-types'
import * as directoryPart from './directory.ts'
import { copyOf } from '@yaks/platform/directory-copy'
import {
  background,
  caught,
  defect,
  within as observing,
} from '@yaks/workerd/defects'
import { carried } from '@yaks/platform/app-worker-modules'
import { drop, hasAppAccount, type Module } from '@yaks/cloudflare/app-scripts'
import { ran } from './dispatch.ts'
import { grantee } from '@yaks/platform/app-worker-run'
import { upload } from '@yaks/platform/app-worker-upload'
import { bearing } from '@yaks/platform/routes'
import { granted } from '@yaks/platform/app-worker-grant'
import { bound, type Env } from './env.ts'
import { answered } from '@yaks/platform/meta'
import { report } from '@yaks/platform/preview-audit'
import { fitted } from '@yaks/platform/preview-fit'
import { BROWSED, WAITED } from '@yaks/platform/operator-timing'
import { firstPreview, newest, toolDraft } from '@yaks/platform/draft-choice'
import { mode, reads, writes } from '@yaks/member'
import { ours } from '@yaks/platform/authorization'
import { admin } from './tool.ts'
import { compiled } from './esbuild.ts'
import {
  type Compiled,
  hashedRelease,
  hashing,
  pageInputs,
  pagesPacked,
} from '@yaks/platform/app-compiler'
import { configured } from '@yaks/platform/app-worker-config'
import { baseOf } from '@yaks/platform/woven'
import {
  page as pagePath,
  pageMove,
  sitemapPath,
  sitemapResponse,
} from '@yaks/platform/files'
import { assetAtPage, moduleAt } from '@yaks/platform/kept'
import { moduleNamed, moduleServed } from '@yaks/platform/app-file'
import { CLEAN_PAGE, door as filesDoor, fileBytes, prefixOf } from './files.ts'
import { spaceHost } from '@yaks/platform/host'
import { appCodes, appStanding } from '@yaks/platform/app-authority'
import { r2Objects, r2RawObjects, servedObjects } from '@yaks/platform/bucket'
import { COOKIE, sign } from '@yaks/platform/token'
import { onHold } from './model-spend.ts'
import { coldReadFiles, copyText } from '@yaks/platform/copy-files'
import { copies } from './copy-files.ts'
import { TOOLKIT } from '../../plugins/yaks-app/content.ts'
import { handRolledIn } from '@yaks/platform/toolkit'
import { type Odd, oddLines, onPage } from '@yaks/copy'
import { ModelError } from '@yaks/model'
import { firstFound, system, within as waitWithin } from '@yaks/fp'
import { BucketUnavailable } from '@yaks/blob'
import { Unavailable } from '@yaks/cloudflare/api'
import { evicted, jittered, retried } from '@yaks/durable-object/resets'
import { Unsent } from '@yaks/host/senders'
import { mint } from '@yaks/graph/identity'
import {
  atRelease,
  filesIn,
  filesOf,
  staged,
} from '@yaks/platform/release-files'
import type { Index } from '@yaks/platform/release-index'
import { loaded, pinned } from '@yaks/platform/seed'
import {
  admits,
  aimed,
  type Built,
  codeOf,
  door,
  entered,
  linkFor,
  linkMount,
  outside,
  type PreparedPreview,
  PREVIEW_PATH_HELP,
  type PreviewWork,
  PRIVATE,
  reading,
  RECORD,
  resets,
  scriptOf,
  seeding,
  SETTLE,
  shows,
  starting,
  stateOf,
  type Ticket,
  undone,
  viewer,
  within,
} from '@yaks/platform/preview'
import { type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { clock } from '@yaks/workerd/timing'
import { headed } from '@yaks/workerd/upgrade'
import { type Args, type Ctx, inPreviewApp, reacquire } from './tool.ts'
import { integerIn, refuse, rejected } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { misfit, unheard } from '@yaks/graph/errors'
import {
  addressed,
  type Files,
  LOCK,
  own,
  type Version,
} from '@yaks/platform/versions'
import { digest } from '@yaks/graph/sha256'
import { fromBase64 } from '@yaks/fp'
import { blobPrefix } from './blob-key.ts'
import {
  type AppDraft,
  type Branches,
  type Draft,
  type Drafted,
  drafting,
  draftsOf,
  openDraft,
  overlaid,
  ownBy,
  previewed,
  served,
  type Tell,
  withLegacy,
} from '@yaks/platform/written'
import type { Objects } from '@yaks/blob'
import {
  asCheck,
  type Cookie,
  PREVIEW_VIEW,
  previewDelay,
  previewSteps,
  previewTime,
  slowScroll,
  type Step,
  type View,
  type Visit,
} from '@yaks/platform/browser-visit'
import { sourceOf } from '@yaks/platform/app-worker-config'
import { walled } from '@yaks/platform/installs'
import { screen as screenAt } from '@yaks/platform/screen-pair'
import { sharing } from '@yaks/workerd/shared'
import { browserDollars } from '@yaks/platform/meter'
import {
  cors,
  navigating,
  previewRead,
  previewWait,
  previewWaiting,
  styleGuideRead,
} from '@yaks/platform/routes'
import {
  left,
  tagged,
  waiting,
  watching as byDeadline,
} from '@yaks/workerd/waits'
import { apart } from '@yaks/workerd/hops'
import { previewHome } from './outlast-home.ts'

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

export let viewport = (args: Args) => {
  let dimension = (name: 'width' | 'height') => {
    let { minimum, maximum, default: fallback } = PREVIEW_VIEW[name]
    let value = args[name] ?? fallback
    if (!integerIn(value, PREVIEW_VIEW[name])) {
      throw refuse(
        'arguments',
        `${name}: an integer from ${minimum} to ${maximum}`,
      )
    }
    return value
  }
  // A wait asked for is waited out; the default ends once the page settles.
  return {
    width: dimension('width'),
    height: dimension('height'),
    wait: previewDelay(args.wait ?? PREVIEW_VIEW.wait.default),
    ...args.wait == null ? { settle: true } : {},
  }
}

let page = (value: unknown) => {
  let path = within(value)
  if (path == null) {
    throw refuse('arguments', `path: ${PREVIEW_PATH_HELP}`)
  }
  return path
}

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
  store: ReturnType<typeof appStore>,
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
  worker = false,
): App => {
  let script = worker ? scriptOf(app.eid, link) : undefined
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

/** The branches of the app's store a draft's preview is given (written.ts
 * `previewed`). One is made on a draft's first preview (graph.ts
 * `#branching`): the store's first branch turns its versions on, and waits
 * while its live rows become their first versions; one that would wait past
 * that bound makes none yet, which is said for the caller to try again. One
 * another preview of the draft
 * stamped first is dropped, and a drop that fails is reported, since the
 * preview already has its branch. */
export let branches = (env: Env, space: Space, app: App): Branches => ({
  make: () => branching(env, space, app),
  drop: async (branch) => {
    let { dropBranch } = await import('@yaks/platform/draft-merge')
    await dropBranch(appStore(env.STORE, space, app, env), branch).catch((e) =>
      caught(e, { request: 'drop branch', space: space.slug, app: app.slug })
    )
  },
})

/** Set the branch's app vocabulary from the selected draft. */
export let branchWords = async (
  env: Env,
  space: Space,
  app: App,
  store: ReturnType<typeof appStore>,
  who: Who,
  keys: string[],
  read: (path: string) => Promise<Uint8Array | null>,
): Promise<void> => {
  let vocabFile = keys.includes('vocab.yml') ? 'vocab.yml' : 'vocab.json'
  let doc = stated(
    decode(await read(vocabFile)) ?? '{}',
    vocabFile,
    decode(await read('package.json')) ?? undefined,
  )
  // A word the app's release already declares stays the app's here as in
  // its deploys (vocab.ts `unsaid`), though the link's store never held it.
  let held = Object.keys(
    (await declarationOf(env, space, app)).vocab.$defs ?? {},
  )
  await post(store, '/vocab', vocabFile, doc, who, {
    [ACCEPTED]: JSON.stringify(held),
  })
}

let branching = (env: Env, space: Space, app: App) =>
  appStore(env.STORE, space, app, env).consume(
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
export let unbranched = async (
  env: Env,
  space: Space,
  app: App,
  d: AppDraft,
) => {
  if (d.branch != null) {
    let { dropBranch } = await import('@yaks/platform/draft-merge')
    await dropBranch(appStore(env.STORE, space, app, env), d.branch)
  }
  if (hasAppAccount(env)) {
    await drop(env, scriptOf(app.eid, linkFor(app, d)), true)
  }
}

let recorded = async (env: Env, source: string) => {
  let bytes = await servedObjects(env).read(`${source}/${RECORD}`)
  return bytes ? JSON.parse(decode(bytes)!) as Built : null
}

let fingerprint = async (modules: Module[], config: unknown) =>
  await digest(JSON.stringify([
    config,
    ...await Promise.all(
      modules.map(async (m) => [m.name, await digest(m.bytes)]),
    ),
  ]))

/**
 * A release of a draft's files, starting from what the draft's preview built
 * of exactly those files: its compiled pages, worker and compile cache, and
 * the lock it compiled with where the release has the draft's manifest and
 * lock, named by the shas already stored, so the release's compile finds them
 * current and asks the compiler nothing. Where the preview has not finished
 * building these files, the release starts from `files` alone and compiles as
 * it would. `built` is the preview state's index, whose texts and checks of
 * the same bytes the release takes (release.ts `staged`).
 */
export let fromPreview = async (
  raw: Objects,
  space: Pick<Space, 'store'>,
  app: App,
  of: AppDraft,
  drafted: Files,
  files: Files,
): Promise<{ files: Files; built: Index | null }> => {
  let built = await atRelease(
    raw,
    stateOf(space.store, app.eid, linkFor(app, of), drafted),
  )
  return { files: starting(files, built && filesOf(built), drafted), built }
}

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

/**
 * Build one state of a draft for its link: stage its files, compile what the
 * state before it did not, upload its worker if that changed, and publish
 * the file index independently of the graph branch.
 */
let built = async (
  ctx: Ctx,
  space: Space,
  app: App,
  link: string,
  d: Pick<Draft, 'files' | 'rows'>,
  source: string,
): Promise<Built> => {
  let raw = r2RawObjects(ctx.env.BLOBS)
  let inputs = ctx.clock?.since()
  let had = await recorded(ctx.env, source)
  if (had) return had
  let { files: beforeFiles, previous } = await priorOf(
    raw,
    space,
    app,
    link,
    d,
    source,
  )
  let before = previous ? await atRelease(raw, previous) : null
  let prev = before && filesOf(before)
  let was = prev && previous ? await recorded(ctx.env, previous) : null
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
  let files = staged(raw, start, source, undefined, before, release)
  let read = (path: string) => files.files.read(`${source}/${path}`)
  let parsed = await configured(read)
  if (parsed.refused.length) {
    throw refuse('arguments', parsed.refused.join('\n'))
  }
  let bound = outside(parsed.config)
  if (bound.length) {
    throw refuse(
      'arguments',
      `A draft preview runs on the app's graph store alone, and this ` +
        `draft's wrangler config binds ${bound.join(', ')}, which only a ` +
        'release runs with. Release the draft with app_deploy, then call ' +
        `app_preview with ${
          JSON.stringify({ space: space.slug, app: app.slug, released: true })
        }; or take ${bound.join(', ')} out of the draft's wrangler config ` +
        'to preview it as a draft.',
    )
  }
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
        `${source}/`,
        files.manifest,
        keys.includes(main) ? main : null,
        prev ? previous : app.source,
        (stage, work, of) =>
          previewStage(ctx, `preview_${STAGES[stage] ?? stage}`, work, of),
      ))
    : null
  let made: Compiled = hashed
    ? { lines: [], ...hashed.worker ? { worker: hashed.worker } : {} }
    : await previewStage(ctx, 'preview_compile', () =>
      compiled(
        ctx,
        space,
        { ...app, source },
        parsed.config,
        keys,
        files.files,
        files.manifest,
      ))
  let carrying = ctx.clock?.since()
  let modules = made.worker?.modules ??
    (keys.includes(main) ? await carried(read, main) : null)
  let config = { ...parsed.config, main: made.worker?.main ?? main }
  let worker = modules && await fingerprint(modules, config)
  carrying?.('preview_carry')
  if (modules && worker != was?.worker) {
    if (!hasAppAccount(ctx.env)) {
      throw refuse(
        'unavailable',
        'This platform has no app worker upload credential',
      )
    }
    ctx.doing?.('the draft worker is being uploaded')
    let send = () => upload(ctx.env, scriptOf(app.eid, link), modules, config)
    await previewStage(ctx, 'worker_upload', send)
  }
  ctx.doing?.('the draft preview files are being published')
  let record: Built = { worker, previous }
  let text = JSON.stringify(record)
  await files.files.put(`${source}/${RECORD}`, encode(text))
  // The index contains RECORD, which tells other preview requests they
  // can skip this build. Do not expose it while the packs are still being
  // made: a concurrent preview would load all the loose modules instead.
  await previewStage(ctx, 'preview_publish_files', () =>
    files.finish(
      {},
      null,
      { [RECORD]: text },
      hashed?.hashed,
      hashed
        ? (assets) =>
          previewStage(ctx, 'preview_packs', () =>
            pagesPacked(
              ctx.env,
              source,
              parsed.config,
              keys,
              read,
              assets,
              (stage, work, of) =>
                previewStage(ctx, `preview_${stage}`, work, of),
            )
              .catch((e) =>
                caught(e, { request: 'preview page packs', source })
              ))
        : undefined,
    ))
  return record
}

let readyAt = (source: string, branch: number) =>
  `${source}/.preview-branch-${branch}`

let stood = async (env: Env, raw: Objects, source: string, branch: number) => {
  let record = await recorded(env, source)
  return record && (record.previous === undefined ||
    await raw.has(readyAt(source, branch)))
}

// The preview branch takes the words and seed rows of the file state before
// running a page, from the state before it (`priorOf`), so it needs nothing
// the state's build makes and runs beside it. A failed setup leaves the state
// available to static reads and is retried by the next page.
let standing = async (
  env: Env,
  space: Space,
  app: App,
  candidate: App,
  link: string,
  files: Draft['files'],
  before: string | null | undefined,
  branch: number,
  who: Who,
) => {
  let raw = r2RawObjects(env.BLOBS)
  let source = candidate.source!
  if (await raw.has(readyAt(source, branch))) return
  let prev = before && await stood(env, raw, before, branch)
    ? await filesIn(raw, before)
    : null
  let read = (path: string) =>
    files[path] ? raw.read(addressed(files[path])) : Promise.resolve(null)
  let store = appStore(env.STORE, space, candidate, env)
  if (resets(files, prev)) {
    await branchWords(env, space, app, store, who, Object.keys(files), read)
  }
  let seeds = app.seeded ? [] : seeding(files, prev)
  if (seeds.length) {
    let seed = loaded(
      await Promise.all(seeds.map(async (path) => ({
        path,
        text: decode(await read(path)) ?? '',
      }))),
    )
    if (seed.length) {
      await post(store, '/apply', seeds.join(', '), pinned(seed, link), who)
    }
  }
  await raw.put(readyAt(source, branch), encode('1'))
}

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

/** Reopen the admitted target and build only the snapshot the caller asked
 * for. A newer edit gets its own job and never inherits this result. */
export let buildPreview = async (
  env: Env,
  work: PreviewWork,
): Promise<PreparedPreview> => {
  let timing = clock()
  let opening = timing.since()
  let dir = directoryAt(env)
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
  if ('draft' in work && !draft) return { moved: true }
  let d = 'version' in work
    ? await dir.deployAt(app, work.version).then((release) =>
      release && { files: release.files, rows: [] }
    )
    : await drafting(raw, dir, app, draft)
  if (!d || stateOf(space.store, app.eid, work.link, d.files) != work.source) {
    if (draft) return { moved: true }
    throw refuse(
      'conflict',
      'The preview changed while preparing. Open the link again.',
    )
  }
  opening('preview_open')
  let ctx = { env, dir, person: work.person, clock: timing }
  let { source, link } = work
  if (!('branch' in work) || work.branch == null) {
    let state = await built(ctx, space, app, link, d, source)
    return { built: state, timing: timing.stages() }
  }
  let branch = work.branch
  if (!draft || draft.branch != branch) return { moved: true }
  let { previous } = await priorOf(raw, space, app, link, d, source)
  await previewStage(ctx, 'preview_branch_setup', () =>
    standing(
      env,
      space,
      app,
      previewing(space, app, link, source, '', branch, { draft: draft.eid }),
      link,
      d.files,
      previous,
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

let RESELECT = 3
class PreviewMoved extends CallError {
  constructor() {
    super('conflict', 'The draft kept changing during preview preparation.')
  }
}

let prepare = async (
  ctx: Pick<Ctx, 'env' | 'clock'>,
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
  ctx: Ctx,
  space: Space,
  app: App,
  d: Pick<Draft, 'files' | 'rows'>,
  work: PreviewWork,
  deadline?: number,
): Promise<Built | null> => {
  let state = states.get(work.source)
  if (state) return Promise.resolve(state)
  // One call asking for a state twice at once (a preview's early build and
  // its `following`) shares the one build, with or without an invocation
  // scope for `sharing` to share it in.
  let mine = asking.get(ctx) ?? new Map<string, Promise<Built | null>>()
  asking.set(ctx, mine)
  let had = mine.get(work.source)
  if (had) return had
  let build = filesFor(ctx, space, app, d, work, deadline)
  let forget = () => void mine.delete(work.source)
  build.then(forget, forget)
  mine.set(work.source, build)
  return build
}

// The builds each call has under way, by state (`previewFiles`).
let asking = new WeakMap<object, Map<string, Promise<Built | null>>>()

let filesFor = async (
  ctx: Ctx,
  space: Space,
  app: App,
  d: Pick<Draft, 'files' | 'rows'>,
  work: PreviewWork,
  deadline?: number,
): Promise<Built | null> => {
  let { source, link } = work
  if (!ctx.env.OUTLAST) {
    return sharing(
      states,
      source,
      () => built(ctx, space, app, link, d, source),
      HELD,
    )
  }
  let found = async () => {
    let finding = ctx.clock?.since()
    let state = await recorded(ctx.env, source)
    finding?.('preview_recorded')
    if (state) return state
    let out = await prepare(ctx, work, deadline)
    if (!out) return null
    if (!('built' in out)) throw Error('The preview build omitted its files.')
    return out.built
  }
  let had = await found()
  return had && sharing(states, source, () => Promise.resolve(had), HELD)
}

/** A draft as it stands now, and the job that builds that state for its
 * link. A preview, a page and a write that ask for one state name one job. */
let draftWork = async (
  ctx: Pick<Ctx, 'env' | 'dir' | 'person'>,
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
  let work: PreviewWork = {
    space: space.eid,
    app: app.eid,
    person: ctx.person,
    link,
    source,
    draft: of.eid,
    revision,
  }
  return { d, work }
}

/** Start building the state a write left in a draft, so the preview after it
 * finds the compile done or under way rather than starting it. The build runs
 * in Outlast's preview job, as a preview's does, once the draft's writes
 * settle (`SETTLE`): of a burst of writes only the last one's state is
 * compiled, the others' jobs finding their draft moved on. A preview asking
 * for the state sooner starts it then. */
let building = async (
  env: Env,
  space: Space,
  app: App,
  person: string,
  draft: string,
  link: string,
) => {
  if (!env.OUTLAST) return
  let dir = directoryAt(env)
  let of = await openDraft(dir, app, draft)
  let ctx = { env, dir, person }
  let { work } = await draftWork(ctx, space, app, of, link)
  if (await recorded(env, work.source)) return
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
  await prepare(ctx, work, 0, SETTLE).catch((e) => {
    // A draft that does not build is said to the preview that asks for it.
    if (!(e instanceof CallError)) throw e
  })
}

/** The app as a draft stands now, built for the link where no isolate has
 * served this state before, or as released once it is closed; or as an
 * earlier `release` shipped it, built the same way over the live rows. */
let following = async (
  ctx: Ctx,
  space: Space,
  app: App,
  of: AppDraft | null,
  link: string,
  mount: string,
  who: Who,
  release: Version | null = null,
  staticFile = false,
  deadline?: number,
): Promise<App | null> => {
  let target = { space: space.eid, app: app.eid, person: ctx.person, link }
  if (!of && release && release.version != app.version) {
    let { files } = release
    let source = stateOf(space.store, app.eid, link, files)
    let state = await previewFiles(ctx, space, app, { files, rows: [] }, {
      ...target,
      source,
      version: release.version,
    }, deadline)
    return state &&
      previewing(space, app, link, source, mount, null, {
        version: release.version,
      }, !!state.worker)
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
            (await priorOf(raw, space, app, link, d, source)).previous,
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
    source,
    mount,
    branch,
    { draft: of.eid },
    !!state.worker,
  )
  let after = !beside && branch != null && state.previous !== undefined &&
    !!state.worker
  if (after || beside) ctx.doing?.('the draft data branch is being prepared')
  if (!await (beside ?? (after ? stand(branch!) : true))) return null
  return candidate
}

// The last plan a page could have loaded. Writes can arrive before a page
// asks for their state, so walk past those unbuilt states to the last built
// one. Undoing the draft's writes ends at the serving release's source files.
// Each state is a read of its index, so they are looked for several at once
// (`firstFound`): a write is told after it lands, and a draft written many
// times since its last build would otherwise wait a round trip per write.
let reached = async (
  env: Env,
  space: Space,
  app: App,
  news: Drafted,
  before?: Draft,
): Promise<Drafted> => {
  if (!before) return news
  let raw = r2RawObjects(env.BLOBS)
  let plan = async () => {
    let index = await firstFound(
      undone(before.files, newest(before.rows)),
      (files) => filesIn(raw, stateOf(space.store, app.eid, news.link, files)),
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
 * preview link the way a release is told to the app's (graph.ts
 * `/drafted`); a draft nobody previewed has none (written.ts `previewed`). A
 * write by `person` starts building the state it left for the link
 * (`building`), apart from the write, previewed or not: the preview after it
 * finds the compile done or under way, as the link is the draft's from its
 * first write (`linkFor`). */
export let watching =
  (env: Env, space: Space, app: App, person?: string | null): Tell =>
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

let notify = async (
  env: Env,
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
    await appStore(env.STORE, space, { ...app, branch }, env).consume(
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
export let linkOf = async (
  ctx: Ctx,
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
export let issued = async (
  ctx: Pick<Ctx, 'env' | 'dir' | 'person'>,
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

/** Preview links revoked by a writer of their app: a draft's by its id, open or
 * released, or with none named every link the app has. Each address stops
 * opening, and the next one asked for has a new code. */
let revoked = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  draft: unknown,
) => {
  if (draft != null && (typeof draft != 'string' || !draft)) {
    throw refuse('arguments', 'draft: the id of the draft whose links to end')
  }
  let links = (await ctx.dir.previewLinks(draft ? draft : { app: app.eid }))
    .filter((l) => l.app == app.eid)
  if (links.length) {
    await ctx.dir.stamp({
      entities: links.map((l) => ({
        entity: { eid: l.eid },
        $delete: true as const,
      })),
    }, vouched(who))
  }
  let of = draft ? `draft ${draft} of ` : ''
  return {
    text: links.length
      ? `Revoked ${links.length} preview ${
        links.length == 1 ? 'link' : 'links'
      } to ${of}${space.slug}/${app.slug}. Those addresses no longer open; app_preview gives a draft a new one.`
      : `There is no preview link to ${of}${space.slug}/${app.slug} to revoke.`,
    space,
    value: { revoked: links.length },
  }
}

let shownDraft = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  asked: unknown,
  options: Args = {},
) => {
  if (asked != null && typeof asked != 'string') {
    throw refuse('arguments', "draft: the id of one of the app's drafts")
  }
  let retry = (draft: string | null) =>
    `app_preview ${
      JSON.stringify({
        ...options,
        space: space.slug,
        app: app.slug,
        released: draft == null,
        draft,
        ...(draft == null ? { steps: undefined } : {}),
      })
    }`
  return await toolDraft(
    retry,
    asked,
    ctx.env.CLOCK,
    undefined,
    ownBy(who),
    { retry: retry(null) },
  )(
    ctx.dir,
    app,
    await draftsOf(ctx.dir, app),
  )
}

let preparedDraft = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  of: AppDraft,
  args: Args,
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
      await previewStage(
        ctx,
        'preview_draft',
        () => following(ctx, space, app, draft, link, mount, who),
      )
      return { ...held, space, app }
    } catch (e) {
      if (!(e instanceof PreviewMoved)) throw e
      if (attempt == RESELECT) {
        throw refuse(
          e.code,
          `${e.message} When writes settle, retry app_preview ${
            JSON.stringify({
              ...args,
              space: space.slug,
              app: app.slug,
              draft: of.eid,
            })
          }`,
        )
      }
    }
    ctx.dir.reread()
    let now = await reacquire(ctx, space, app)
    space = now.space
    app = now.app!
    who = now.who
    of = (await shownDraft(ctx, space, app, who, of.eid, args))!
  }
}

// A page as yak-browser rendered it, held on the space's budget for the most
// browser time a load and its check can take (@yaks/platform/browser-visit;
// a page that draws WebGL is visited again, charged past the hold),
// refused there in the directory's own transaction, and charged
// the time it took, failing or not (model-spend.ts `onHold`). Opening a page
// is safe to repeat, as a reload is, and a draft's steps write to its own
// branch; only steps on the released app act on live rows, so only they
// keep a restart from opening the page again.
let rendering = async (
  ctx: Ctx,
  space: Space,
  app: App,
  visit: Visit,
  live = false,
  beside?: Reads,
) => {
  ctx.doing?.('the browser is opening and checking the page')
  let { render } = await import('@yaks/platform/browser-render')
  // The budget's hold before the browser and its settlement after, each a
  // directory write, are stages of their own beside it.
  let holding = ctx.clock?.since()
  let settling: ((name: string) => void) | undefined
  let rendered = await onHold(
    ctx.env,
    space,
    browserDollars(previewTime(visit)),
    'models',
    (spent) =>
      previewStage(
        ctx,
        'preview_browser',
        async () => {
          holding?.('browser_hold')
          if (live && visit.steps?.some((step) => !('wait' in step))) {
            await ctx.beforeEffect?.()
          }
          return await render(
            ctx.env,
            { ...visit, repeatable: !live },
            (duration) => {
              spent(browserDollars(duration))
              return Promise.resolve()
            },
            { space: space.slug, app: app.slug },
            // A refused visit says where its time went too: a step that
            // waited out its element is the browser's longest stage. The
            // page's own load is the app's time, not the tool's, so the
            // tool's budget leaves it out (operator-timing.ts `BROWSED`).
            ({ opening, page, diagnostics, waited }) =>
              ctx.clock?.include(
                `browser_opening;dur=${opening}, ${BROWSED};dur=${page}, browser_diagnostics;dur=${diagnostics}, ${WAITED};dur=${waited}`,
              ),
          )
        },
      ).finally(() => settling = ctx.clock?.since()),
    { source: 'browser', person: ctx.person },
  ).catch((e) => {
    throw e instanceof ModelError && e.code == 'limit'
      ? refuse('limit', e.message)
      : e
  }).finally(() => settling?.('browser_settle'))
  let { image, text, shots: _, ...diagnostics } = rendered
  let scroll = diagnostics.scroll
  let reading = beside?.odd
  let read = text.trim() && reading
    ? await previewStage(
      ctx,
      'preview_copy_grace',
      () => waitWithin(reading, COLD_READ_GRACE, ctx.env.CLOCK),
    )
    : undefined
  let kit = await beside?.kit ?? ''
  let odd = read && onPage(read, text)
  let readPending = read === null
  return {
    png: image,
    cost: browserDollars(rendered.duration),
    diagnostics: {
      ...diagnostics,
      ...odd ? { odd } : {},
      ...readPending ? { coldReadPending: true } : {},
    },
    images: visit.screenshot === false || !image
      ? []
      : [{ data: image, mime_type: 'image/png' }],
    said: (where: string) =>
      `${where}\n${visit.view.width} × ${visit.view.height}; HTTP ${rendered.status}.\n${
        rendered.loading == 'document'
          ? 'The page was still loading when captured.\n'
          : rendered.loading == 'data'
          ? 'A page data request was still pending when captured.\n'
          : ''
      }${
        rendered.softwareGL
          ? 'Its WebGL was drawn on the CPU, so it is slower here than on a device: read no frame rate off it.\n'
          : ''
      }Text: ${JSON.stringify(text)}\n${
        rendered.elements?.length
          ? `Visible controls\n${rendered.elements.join('\n')}\n`
          : ''
      }Console: ${JSON.stringify(rendered.console)}\nErrors: ${
        JSON.stringify(rendered.errors)
      }\n${rendered.fit ? fitted(rendered.fit) + '\n' : ''}${
        scroll
          ? `Scroll: ${scroll.blocking} ms blocking across ${scroll.tasks} long tasks.\n`
          : ''
      }${report(rendered.accessibility)}${kit}${
        odd
          ? `\n${oddSaid(odd)}`
          : readPending
          ? '\nThe copy review is still running. Preview again later to see its findings.'
          : ''
      }`,
  }
}

// Give an almost-complete copy review a short chance to join the reply,
// without putting a slow model on the critical path after the browser.
let COLD_READ_GRACE = 250

/** What reads an app's files beside its build and the browser: the cold
 * read of its words and the kit note on its controls. */
type Reads = { odd?: Promise<Odd[] | undefined>; kit?: Promise<string> }

// The cold read of an app's words (@yaks/copy `coldReader`): what a model
// shown only the words its files put on its pages, and who it is for in the
// person's words, finds odd. It starts with the preview, beside the build
// and the browser, and the page it renders names the lines it shows. Beside
// it, what its pages draw without the kit (`kitSaid`). Steps in making the
// app, never gates: a read that fails is filed and the preview answers
// without it. The style guide is the kit's, not the app's copy.
let readings = (
  ctx: Ctx,
  space: Space,
  app: App,
  of: AppDraft | null,
  path: string,
  audience?: string,
): Reads | undefined => {
  if (/(^|\/)style-guide\//.test(path.split(/[?#]/)[0])) return
  let where = { space: space.slug, app: app.slug }
  let raw = r2RawObjects(ctx.env.BLOBS)
  let files = drafting(raw, ctx.dir, app, of).then((d) => d.files)
  files.catch(() => {})
  let odd = apart(() =>
    observing(ctx.env, { request: 'preview copy review' }, async () => {
      try {
        return await coldReadFiles(
          copies(ctx.env),
          space,
          await files,
          audience,
        )
      } catch (error) {
        caught(error, where)
        return undefined
      }
    })
  )
  background(odd.then(() => {}, () => {}))
  return {
    odd,
    kit: files.then(
      (f) => kitSaid(Object.keys(f), (path) => copyText(raw, f, path), where),
      (error) => {
        caught(error, where)
        return ''
      },
    ),
  }
}

/** A line of an answer naming the kit parts that would draw the controls an
 * app's pages draw for themselves (@yaks/platform/toolkit `handRolled`), or
 * nothing. A read that fails is filed and says nothing. */
export let kitSaid = (
  paths: string[],
  read: (path: string) => Promise<string>,
  where: Record<string, string>,
): Promise<string> =>
  handRolledIn(own(paths), read, TOOLKIT).then(
    (said) => said ? `\n${said}` : '',
    (error) => {
      caught(error, where)
      return ''
    },
  )

let oddSaid = (odd: Odd[]) =>
  odd.length
    ? `A cold reader, shown only the words the app's pages show, found these lines of this page odd for a visitor. Rewrite or remove each, unless the person asked for it:\n${
      oddLines(odd)
    }\n`
    : "A cold reader, shown only the words the app's pages show, found no line of this page odd.\n"

// `of` says what a stage was of, such as the package a pack made.
let previewStage = <T>(
  ctx: Ctx,
  name: string,
  run: () => Promise<T>,
  of?: string,
) =>
  waiting(
    name,
    () =>
      ctx.clock
        ? ctx.clock.time(name, run, of ? () => JSON.stringify(of) : undefined)
        : run(),
  )

// A modules compile's stages (@yaks/platform/app-compiler `hashedRelease`) as a preview names
// them, under its own `preview_modules`: its scripts, its server's upload,
// and each package it waited on the compiler's container to pack.
let STAGES: Record<string, string> = { modules: 'scripts' }

// How long the sign-in a private app is opened with lasts, in seconds: past
// the longest render, and no longer.
let SIGNED = 120

// The sign-in a render of a private app carries: the caller's own, narrowed
// to the app's space, on the app's host alone and gone after the render.
let signedIn = async (
  env: Env,
  person: string,
  space: Space,
  host: string,
): Promise<Cookie> => ({
  name: COOKIE,
  value: await sign({
    person,
    space: space.eid,
    exp: Math.floor(Date.now() / 1000) + SIGNED,
    render: true,
  }, env.SESSION_SECRET!),
  domain: host,
  path: '/',
  secure: true,
  httpOnly: true,
})

// A render of the live release kept as its picture (deploy{screenshot}):
// the bytes among the app's uploads, as a chosen screenshot is (tools.ts
// `app_set`), and their sha on the release's row, so a picture of each
// version stays when the app moves on (gallery.ts `shotAt`). Choosing what
// stands for the app is its space owner's, as its screenshot is.
let kept = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  png: string,
) => {
  if (who.role != 'owner') {
    throw refuse('access', `not an owner of ${space.slug}`)
  }
  let release = await ctx.dir.deployAt(app, app.version!)
  if (!release) {
    throw refuse(
      'missing',
      `${space.slug}/${app.slug} v${app.version} has no release row`,
    )
  }
  let bytes = fromBase64(png)
  let sha = await digest(bytes)
  await r2Objects(ctx.env.BLOBS).put(blobPrefix(space, app) + sha, bytes)
  await ctx.dir.stamp({
    entities: [{ entity: { eid: release.eid }, deploy: { screenshot: sha } }],
  }, vouched(who))
  return sha
}

// The released app at the address everyone is handed (directory.ts `url`),
// over its live store: a public app as a visitor sees it, a private one as
// the caller does.
let released = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  path: string,
  view: View,
  steps: Step[],
  screenshot: boolean,
  keep: boolean,
  fallback: boolean,
  beside?: Reads,
) => {
  let at = appUrl(space, app, ctx.env) + path
  let value: Record<string, unknown> = {
    url: at,
    version: app.version,
    ...view,
    cost: 0,
  }
  let where =
    (fallback ? 'No current draft is open. Showing the live release.\n' : '') +
    `Released ${space.slug}/${app.slug} v${app.version}: ${at}`
  if (!screenshot && !steps.length) {
    return {
      text:
        `${where}\napp_preview with released: true and screenshot: true opens it in a browser.`,
      space,
      value,
    }
  }
  let signed = !reads(mode(app.access), null) && who.person
  let cookies = signed
    ? [await signedIn(ctx.env, who.person!, space, new URL(at).host)]
    : []
  let shot = await rendering(
    ctx,
    space,
    app,
    // Tagged as a check, so what breaks on the released page is in
    // `app_errors` though Cloudflare verifies this browser as a bot.
    asCheck({
      url: at,
      view,
      cookies,
      steps,
      screenshot,
      scroll: !steps.length,
    }),
    true,
    beside,
  ).catch((error) => {
    if (!(error instanceof CallError) || error.code != 'browser_wait_expired') {
      throw error
    }
    throw new CallError(
      error.code,
      error.summary,
      [
        error.detail,
        `Live release at the start of this call: ${space.slug}/${app.slug} v${app.version}. ` +
        'If you are checking a new release, wait for app_deploy to report success before retrying.',
      ].filter(Boolean).join('\n'),
    )
  })
  let slow = slowScroll(shot.diagnostics.scroll, {
    app: `${space.slug}/${app.slug}`,
    eid: app.eid,
    version: app.version,
    page: new URL(at).pathname,
    viewport: view.width,
  })
  if (slow) defect(slow.error, slow.tags, { fault: slow.fault })
  Object.assign(value, shot.diagnostics, { cost: shot.cost })
  if (keep) value.screenshot = await kept(ctx, space, app, who, shot.png)
  return {
    text: shot.said(
      `${where}, with its live data, as ${
        signed ? 'you see it signed in' : 'a visitor sees it'
      }.${keep ? ' Kept as the picture of this release.' : ''}`,
    ),
    space,
    value,
    images: shot.images,
  }
}

export let preview = async (ctx: Ctx, args: Args) => {
  let view = {
    ...viewport(args),
    ...typeof args.dark == 'boolean' ? { dark: args.dark } : {},
  }
  let path = page(args.path)
  for (let flag of ['screenshot', 'released', 'keep', 'dark', 'revoke']) {
    if (args[flag] != null && typeof args[flag] != 'boolean') {
      throw refuse('arguments', `${flag}: true or false`)
    }
  }
  if (args.revoke === true) {
    let { space, app, who } = await inPreviewApp(ctx, args, true)
    return await revoked(ctx, space, app, who, args.draft)
  }
  let screenshot = args.screenshot !== false
  let steps = previewSteps(args.steps)
  let browser = screenshot || steps.length > 0
  if (!ctx.env.SESSION_SECRET) {
    throw refuse('unavailable', 'Draft previews are not configured')
  }
  let live = args.released === true || args.draft === null
  let { space, app, who } = await previewStage(
    ctx,
    'preview_app',
    () => inPreviewApp(ctx, args, !live || steps.length > 0),
  )
  let keep = args.keep === true
  let audience = typeof args.for == 'string' ? args.for : undefined
  if (keep && (!live || !screenshot)) {
    throw refuse(
      'arguments',
      'keep: true keeps a picture of the release, so it needs released: true and a screenshot',
    )
  }
  let of = live ? null : await previewStage(
    ctx,
    'preview_shown',
    () => shownDraft(ctx, space, app, who, args.draft, args),
  )
  if (!of && !app.version) {
    throw refuse(
      'missing',
      firstPreview(
        `${space.slug}/${app.slug}`,
        live ? writes(who.role) ? await draftsOf(ctx.dir, app) : null : [],
      ),
    )
  }
  if (browser && !ctx.env.BROWSER) {
    throw refuse(
      'unavailable',
      'No browser is set up on this platform',
    )
  }
  // The words are read while the draft builds and the browser renders.
  let beside = browser
    ? readings(ctx, space, app, of, path, audience)
    : undefined
  if (!of) {
    return released(
      ctx,
      space,
      app,
      who,
      path,
      view,
      steps,
      screenshot,
      keep,
      !live,
      beside,
    )
  }
  let { draft, at, space: readySpace, app: readyApp } = await preparedDraft(
    ctx,
    space,
    app,
    who,
    of,
    args,
  )
  space = readySpace
  app = readyApp
  let url = at + path
  let value: Record<string, unknown> = {
    url,
    draft: draft.eid,
    ...view,
    isolated: true,
    cost: 0,
  }
  // A new app is made, not drafted: its first version goes live at its own
  // address (T-1641).
  let first = app.version
    ? ''
    : ` ${space.slug}/${app.slug} has no release yet: once this draft works, app_deploy releases it as the first version at ${
      appUrl(space, app, ctx.env)
    }, the address to hand the person, not this draft's link.`
  let follows =
    `It shows draft ${draft.eid} over the app's live rows as they stood when it was first previewed, on a branch of its own: what its pages write stays there, out of the live app, until app_deploy merges it with rows: all; a release without it takes only the draft's files and keeps those rows on the branch until merged or discarded. An open page takes each write to that draft as it lands, keeping its scroll and typed fields as styles and markup update in place, and reloading when scripts change, and once app_deploy releases the draft shows what was released, read-only. The link does not expire: it opens until it is revoked (app_preview with revoke: true) or the draft is discarded, and app_preview again gives the same one. Anyone holding it can open it, so hand it only to whom it is for. Each draft of the app has its own link and branch; discarding the draft ends both.${first}`
  if (!browser) {
    return {
      text:
        `Private draft preview: ${url}\n${follows} Worker calls to external services still reach those services. app_preview with screenshot: true renders it in a browser.`,
      space,
      value,
    }
  }
  let shot = await rendering(
    ctx,
    space,
    app,
    {
      url,
      view,
      steps,
      screenshot,
      scroll: !steps.length,
    },
    false,
    beside,
  )
  Object.assign(value, shot.diagnostics, { cost: shot.cost })
  return {
    text: shot.said(
      `Private draft preview: ${url}\n${follows} Worker calls to external services still reach those services. app_preview with released: true opens the released app.`,
    ),
    space,
    value,
    images: shot.images,
  }
}

let directoryAt = (env: Env) =>
  directory(bound(env.DIRECTORY, directoryPart.fetch, env), {
    copy: copyOf(env),
    time: env.CLOCK,
  })

/** A preview opens a person's current access to the app's source. */
export let targetOf = async (
  dir: Pick<Directory, 'target' | 'platform' | 'sitting'>,
  space: string,
  person: string,
  app?: string,
) => {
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

let target = async (req: Request, env: Env) => {
  let url = new URL(req.url)
  let aim = aimed(url.pathname)
  if (!aim || !env.SESSION_SECRET) return null
  let dir = directoryAt(env)
  let ticket = ticketOf(await dir.previewLink(aim.code))
  if (!ticket) return null
  let [found, paired, rows, release] = await Promise.all([
    targetOf(dir, ticket.space, ticket.person, ticket.app),
    ticket.screen ? screenAt(dir, ticket.screen) : null,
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
  // The ticket's writer is checked above on every callback. A directory
  // edit cannot revoke its scoped worker grant; current membership does.
  let grant = await granted(req, env.SESSION_SECRET, grantee(space, app))
  if (bearing(req) && !grant) return null
  return {
    dir,
    space,
    app: held,
    person: ticket.person,
    of,
    release,
    link,
    preview: app,
    who: viewer(ticket, role!, grant, !!of),
    reads: reading(ticket, !!of),
    path: aim.path,
    mount,
    staticFile,
  }
}

// What a preview link keeps of its deadline to answer once its app's worker
// has timed out.
let ANSWER = 500

let serve = async (
  req: Request,
  env: Env,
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
    !found.staticFile && !path.startsWith('/api/') && !path.startsWith(FORM) &&
    !bearing(req)
  ) {
    let { framePage } = await import('./draft-frame-page.ts')
    let page = navigating(req) &&
      await framePage(req, env, space, found.app, mount, found.of?.eid)
    if (page) return page
  }
  // No ambient platform login follows a preview or reaches its app code.
  let headers = new Headers(req.headers)
  headers.delete('cookie')
  if (ours(headers.get('authorization'))) headers.delete('authorization')
  req = new Request(req, {
    headers,
    ...signal ? { signal: AbortSignal.any([req.signal, signal]) } : {},
  })
  // A draft link identifies the app. The visitor gets their own private
  // chat receipt, even when the link itself names a signed-in writer.
  if (path == '/api/feedback') {
    let { pageFeedback } = await import('./feedback.ts')
    return privateResponse(
      await pageFeedback(req, env, dir, {
        app: { space, app: found.app },
        person: null,
      }),
    )
  }
  if (path.startsWith(FORM) && req.method == 'GET') {
    if (found.of && found.of.branch == null) return no(503)
    let { forms } = await import('./forms.ts')
    let answer = await forms({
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
      Response.json({ error: { message: to.message } }, { status: to.status }),
    )
  }
  // The app's models, speech and voice, as the released app serves them,
  // asked as the link's writer: each door says whom it lets in.
  if (to.to == 'platform') {
    let page = await previewDoor(
      req,
      env,
      dir,
      space,
      found.preview,
      to.door,
      who,
    )
    return page ? privateResponse(page) : no()
  }
  if (to.to == 'api') {
    let page = await storeApi(
      req,
      env,
      dir,
      space,
      found.preview,
      to.door,
      who,
      clock(),
      mount,
      false,
      visitor,
    )
    return privateResponse(to.door == '/line' ? cors(page) : page)
  }
  let app: App | null
  try {
    app = await waiting('preview_target', () =>
      following(
        { env, dir, person: found.person },
        space,
        found.app,
        found.of,
        found.link,
        mount,
        who,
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
  signal?.throwIfAborted()
  // A script the page loads by its compiled module's name (the draft's
  // modules, as its release will serve them: @yaks/platform/app-compiler `hashedRelease`).
  let named = moduleNamed(req, path)
  if (named) {
    let got = await filesDoor(env).fetch(new Request(moduleAt(named)))
    return privateResponse(await moduleServed(req, got, false) ?? no())
  }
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
  let worker = internal || guide ? null : await ran(env, space, app, req, who, {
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
    let { guidePage } = await import('@yaks/platform/app-style-guide')
    res = await guidePage(
      res,
      partialsFor(env, space, app),
      app.title || app.slug,
      new URL(mount, req.url).href,
    )
  }
  if (!worker && !internal && !asset) {
    let clean = res.status == 200 && pageMove(req, res.headers.get(CLEAN_PAGE))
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
    let html = await woven(
      env,
      await res.text(),
      mount,
      mount,
      app,
      // The preview is walled (`privateResponse`), so the browser's own
      // storage throws in it; the page gets the platform's, as a sandboxed
      // app's does, kept in the preview's own store.
      await storing(env, space, found.preview, who, mount),
      { badge: null, draft: found.link },
      baseOf(mount, res.headers.get('x-yak-file') ?? to.file.slice(1), false),
      req.url,
      // The draft's own copy, so a preview shows the copy as drafted.
      await copyFor(env, space, app, req, mount),
      undefined,
      app.source,
      internal ? undefined : partialsFor(env, space, app),
      'modules',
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

// A preview read an app's worker makes (its FILES door) is answered before
// the request carrying it gives up (`left`, which the worker's own deadline
// sets through the shim): a preview still preparing then says so to the app,
// instead of the app's worker timing out behind it.
let previewMs = () =>
  Math.max(0, Math.min(previewWait.kernel, (left() ?? Infinity) - ANSWER))

export let fetch = (req: Request, env: Env): Promise<Response> =>
  previewRead(req)
    ? ((ms) =>
      byDeadline(
        (signal) => serve(req, env, signal, (env.CLOCK ?? system).now() + ms),
        ms,
        (elapsed, waits, waited) => {
          if (waits.some(({ name }) => name == 'preview_prepare')) {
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
            defect(Error('The Store did not answer the preview link in time'), {
              ...tags,
              store,
            }, { fault: STORE_TIMEOUT })
          } else if (directoryStalled(waits, elapsed)) {
            defect(
              Error('The directory did not answer the preview link in time'),
              tags,
              { fault: DIRECTORY_STALL },
            )
          } else {
            caught(Error('The preview link missed its response deadline'), tags)
          }
          return privateResponse(cors(previewWaiting(req)))
        },
        env.CLOCK,
      ))(previewMs())
    : serve(req, env)
