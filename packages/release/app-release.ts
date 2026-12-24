// A release, whichever door asked for it: its files staged and compiled, its
// words planted, its worker uploaded, and the version recorded live.
import type { PendingRetirement } from '@yaks/platform/app-migrations'
import type { Deployment } from './app-worker-deploy.ts'
import type { Clock } from '@yaks/workerd/timing'
import { keepable } from '@yaks/serving/kept'
import { componentsOf } from '@yaks/platform/manifest-words'
import { VOCABS } from '@yaks/platform/manifest'
import { prefixOf } from '@yaks/platform/file-root'
import { bindings } from '@yaks/directory/app-bindings'
import { commandsOf } from '@yaks/connector/app-commands'
import { type Compiled, hashing } from '@yaks/esbuild/app-compiler'
import { type compiled, hashedRelease, leftover } from '@yaks/release/compiler'
import {
  gated,
  type OnFail,
  type Ran,
  type Source,
  testPaths,
  type Tests,
} from './app-tests.ts'
import {
  configured,
  type Parsed,
  type Read,
  sourceOf,
} from '@yaks/platform/app-worker-config'
import { type Unfound, unfound, unfoundSaid } from '@yaks/serving/asset-url'
import { isFleetAddress } from '@yaks/platform/bots'
import { vouched, type Who } from '@yaks/platform/caller'
import { type Copies } from './copy-files.ts'
import { type Declaration } from '@yaks/platform/declaration'
import { type App, type Space } from '@yaks/platform/directory-types'
import { type Directory, ranked, storeName } from '@yaks/directory/directory'
import { ACCEPTED } from '@yaks/platform/door'
import { deployDraftRefusal, previewRowsId } from './draft-choice.ts'
import { type Merges, type Rows } from './draft-merge.ts'
import { releasesPrefix } from '@yaks/platform/file-root'
import { servesSaid } from '@yaks/serving/files'
import { seedy } from '@yaks/platform/file-rules'
import { atTree, type GitLoan, type Recording } from '@yaks/git/app-source'
import { platformPath } from '@yaks/serving/home-router'
import { sandboxed } from '@yaks/platform/installs'
import { appTag, SHORT, spaceTag } from '@yaks/serving/kept'
import { kitSaid } from '@yaks/connector/kit-advice'
import { latestSpeaks, ownSpeaks } from '@yaks/platform/lenses'
import {
  heldWords,
  homed,
  type Homes,
  lending,
  livesIn,
  unwritten,
} from '@yaks/platform/manifest-words'
import { type Join } from '@yaks/platform/manifest'
import { type Happened } from '@yaks/platform/directory-types'
import { linkFor, seeding as seedsMoved } from './preview.ts'
import {
  assetsIn,
  atRelease,
  departed,
  filesAt,
  fromPreview,
  staged,
} from './release-files.ts'
import { checkedIndex, releaseView } from '@yaks/platform/release-index'
import {
  committed,
  drawn as fenceOf,
  fenced,
  latest,
  overtaken,
  record,
  releaseMessage,
  releaseOf,
  type ReleaseRecord,
  releaseRecord,
  unfenced,
  waiting,
} from './release-record.ts'
import {
  applying,
  type Heard,
  type Lent,
  lentSaid,
  resownSaid,
  type Routing,
  seedFiles,
  seeding,
  seedPath,
  sownSaid,
} from '@yaks/platform/release-seed'
import { sow, type Sown, type Text } from '@yaks/platform/seed'
import { type StoreWords } from '@yaks/platform/store-words'
import {
  changeNote,
  type Files,
  LOCK,
  own,
  pins,
  type Version,
  withBuild,
} from '@yaks/platform/versions'
import {
  type AppDraft,
  drafting,
  draftsOf,
  openDraft,
  served,
  type Tell,
} from './written.ts'
import { said as sentence } from '@yaks/api/log'
import { type Objects } from '@yaks/blob'
import { type Door } from '@yaks/durable-object/door'
import { retried } from '@yaks/durable-object/resets'
import { progress } from '@yaks/effects/progress'
import { type Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { digest } from '@yaks/graph/sha256'
import { mode, reads } from '@yaks/member'
import { unlike } from '@yaks/people'
import { type Reload } from '@yaks/platform/versions'
import { CallError } from '@yaks/tools'
import { refuse, rejected } from '@yaks/tools/arguments'
import { commandRef, type RefusalText, refusalWords } from '@yaks/tools/errors'
import { TOOLS_EXAMPLE, viewsOf } from '@yaks/tools/declared'
import { type PropSchema, type VocabDoc } from '@yaks/vocab'
import { background, caught } from '@yaks/workerd/defects'
import { promptly } from '@yaks/workerd/purge'
import { clock } from '@yaks/workerd/timing'
import { read } from '@yaks/yaml'

type Deployed = Deployment<PendingRetirement>

/** What a host lends a release, as its caller. */
export type Releasing = {
  clock?: Clock
  directory: Directory
  /** the host's directory, where resource bindings are recorded */
  rows: Parameters<typeof bindings>[0]
  /** read an app and the caller's standing again after a directory write,
   * where `directory` answers one snapshot */
  reacquire?: (space: Space, app: App, over: boolean) => Promise<
    { space: Space; app?: App; who: Who; store?: Door }
  >
  /** the bucket's own keys */
  raw: Objects
  /** the bucket read through each release's index */
  files: Objects
  /** where trees and commits are read */
  git: GitLoan | undefined
  /** where a release's commits are made, none on a host keeping no Git */
  recording?: Recording
  words: Pick<
    StoreWords,
    | 'appDoc'
    | 'appWords'
    | 'coreDocs'
    | 'gone'
    | 'grew'
    | 'lentDocs'
    | 'meant'
    | 'stated'
    | 'unsaid'
  >
  declarations: {
    of: (space: Space, app: App) => Promise<Declaration>
    keep: (
      space: Space,
      app: App,
      release: string,
      value: Declaration,
    ) => Promise<void>
    released: (app: App) => Promise<VocabDoc>
  }
  /** an app's live store, and the one a release is prepared in */
  store: (space: Space, app: App) => Door
  draftStore: (space: Space, app: App, release: string) => Door
  /** the words an app's store holds */
  vocabAt: (space: Space, app: App) => Promise<VocabDoc>
  /** the caller as a store is told of them, by name */
  headers: (who: Who) => Promise<Record<string, string>>
  routing: (named: { space: Space; app: App; who: Who }) => Routing
  toolkit: Parameters<typeof kitSaid>[2]
  compiler: Parameters<typeof hashedRelease>[0]
  compiled: ReturnType<typeof compiled>
  deployWorker: (
    space: Space,
    app: App,
    read: Read,
    parsed: Parsed,
    compiled?: Compiled['worker'],
    clock?: Clock,
    asked?: ReturnType<typeof bindings>,
  ) => Promise<Deployed>
  rebind: (space: Space, app: App) => Promise<unknown>
  retirementLetter: (
    space: Space,
    retirement: NonNullable<Deployed['retirement']>,
  ) => Promise<string>
  /** the app's own tests, none on a host that cannot run them */
  tests?: {
    run: (
      space: Space,
      app: App,
      who: Who,
      source: Source,
      suite: string[],
      flags?: string[],
    ) => Promise<Ran>
    landed: (
      space: Space,
      app: App,
      who: Who,
      version: number,
      testing: Promise<Ran>,
      o: { fail: OnFail; skip: boolean; back: () => Promise<{ text: string }> },
    ) => Promise<string>
  }
  /** app_rollback, as this caller */
  rollback: (
    args: { space: string; app: string; version?: number },
  ) => Promise<{ text: string }>
  purger: Parameters<typeof promptly>[0]
  /** read a release's files into the cache before they are asked for */
  warm: (
    app: string,
    source: string,
    paths: string[],
    dir?: string,
  ) => Promise<unknown>
  watching: (space: Space, app: App) => Tell
  copies: () => Copies
  merges: () => Merges
  /** tell a space's connected agents its views moved */
  viewsMoved: (space: Space) => Promise<unknown>
  tell: (
    space: Pick<Space, 'eid' | 'slug'>,
    telling: Happened,
  ) => Promise<unknown>
}

let decoder = new TextDecoder()
let decoded = (bytes?: Uint8Array) => decoder.decode(bytes)

export type Released = {
  version: number
  said: string
  serves?: string
  review?: DeployReview
}

export type DeferredRelease = {
  /** The app's own commit of what this releases, which a push makes beside
   * the release (git_receive.ts) and the release's record waits for. */
  sourceCommit: string | Promise<string>
  incoming?: ReadonlyMap<string, Uint8Array<ArrayBuffer>>
  previous?: ReleaseRecord
  fence?: string
  final?: boolean
  /** Hands over the release's rows, what follows its record, and what
   * follows its going live (versions.ts `recordLive`), before its record. */
  collect: (
    release: ReleaseRecord,
    finish: () => Promise<Released>,
    live?: () => void,
  ) => void
  cleanup: (fence: string, unfence: () => Promise<unknown>) => void
}

export type DeployReview = {
  base: number
  version: number
  removed: string[]
  replaced: string[]
}

// A file's key: its source prefix, then its app-relative path.
let fileKey = (space: Space, app: App, path: string) =>
  `${prefixOf(space, app)}/${path.replace(/^\/+/, '')}`

// The app's data files, as text (seed.ts) — the seed ones for a release, the
// ones a path names for store_load. Only the named ones are read: an app's
// bytes are its pictures as well as its pages, and neither caller has any
// business decoding those.
let texts = (
  blobs: Objects,
  prefix: string,
  paths: string[],
): Promise<Text[]> =>
  Promise.all(paths.map(async (path) => ({
    path,
    text: decoded(await blobs.get(prefix + path)),
  })))

let answer = (
  store: Door,
  path: string,
  init?: RequestInit | Request,
  headers?: Record<string, string>,
) =>
  store.consume(
    path,
    async (r) => {
      // A store refuses in JSON, and the caller hears its sentence.
      if (!r.ok) throw rejected(r.status, await sentence(r))
      return await r.text()
    },
    init,
    headers,
  )

/**
 * The manifest an app declares, as the bytes it is stored in, whichever
 * format it was written in: the `.yml` first — YAML is the warm path
 * (M-34605), and every parser here reads it through the same door as the
 * JSON (@yaks/yaml `read`) — then the `.json`, which every app that already
 * has one keeps. `file` is what a refusal calls it, and `source` is null where
 * the app declares no words, which is most apps. Beside them `pkg`, the
 * package.json whose `"platform"` dependencies lend the store their words
 * (vocab.ts `stated`). All are read at once, since each is a round trip to the
 * bucket.
 */
let declaring = async (
  blobs: Objects,
  space: Space,
  app: App,
): Promise<{ file: string; source: string | null; pkg: string | null }> => {
  let files = [...VOCABS, 'package.json']
  let read = await Promise.all(
    files.map((file) => blobs.read(fileKey(space, app, file))),
  )
  let at = read.slice(0, 2).findIndex(Boolean)
  let pkg = read[2] ? decoded(read[2]) : null
  return at < 0
    ? { file: 'vocab.json', source: null, pkg }
    : { file: files[at], source: decoded(read[at]!), pkg }
}

// What every app in the space declares as its own, ranked as homes are
// (directory.ts `ranked`) — the routing table a deploy reads to find a word's
// home (T-32728).
// A store's `/vocab` answers only the words it homes, so a use never looks
// like a second declaration and the first entry here is always the home.
//
// Each answer is the document that store keeps (reach.ts `vocabAt`), keywords
// and all: a home's manifest is written back whole when a sibling grows it,
// and read as types alone it would come back with every `search` erased.
let vocabs = async (host: Releasing, space: Space, app?: App) => {
  // A trashed app keeps its store for restoration, but it no longer homes
  // component names for apps that are serving in the space.
  let all = ranked((await host.directory.apps(space)).filter((a) => !a.trashed))
  if (app && !all.some((a) => a.eid == app.eid)) all = [...all, app]
  return new Map(
    await Promise.all(
      all.map(async (one) =>
        [one.slug, await host.vocabAt(space, one)] as const
      ),
    ),
  )
}

// Where each word of the space lives, ranked app first — the first app to
// declare a word is its home (T-32728), and a word this app already declares
// stays its own, because a store's vocabulary is additive forever. `said` is
// every app's manifest beside it, since growing a home means writing the
// home's whole manifest back.
//
// A sandboxed app (@yaks/platform/installs, T-37926) is on neither side of
// that: it borrows no word, so every word it declares is planted in its own
// store, and it is no home, so the space's own apps never write their rows into
// a store whose code is a stranger's. Sandboxing it, or letting it out, moves
// its words at its next release.
export let homesIn = async (
  host: Releasing,
  space: Space,
  slug: string,
  app?: App,
): Promise<{ said: Map<string, VocabDoc>; homes: Homes }> => {
  let said = await vocabs(host, space, app)
  let ours = said.get(slug)?.$defs ?? {}
  let homes: Homes = {}
  if (app && sandboxed(app)) return { said, homes }
  let walled = new Set(
    (await host.directory.apps(space)).filter(sandboxed).map((a) => a.slug),
  )
  for (let [at, doc] of said) {
    if (at == slug || walled.has(at) || doc.local) continue
    for (let [name, schema] of Object.entries(doc.$defs ?? {})) {
      // A rule holds no rows, so it is nobody's to borrow (vocab.ts `homed`).
      if (name in homes || name in ours || schema.rule === true) continue
      homes[name] = { at, props: schema.properties ?? {}, schema }
    }
  }
  return { said, homes }
}

/** The source files a release was made from. */
export let versionSource = (
  host: Pick<Releasing, 'git'>,
  version: Version,
): Promise<Files> =>
  version.tree ? atTree(host.git, version.tree) : Promise.resolve(version.files)

export let releaseFiles = async (
  host: Pick<Releasing, 'git' | 'raw'>,
  version: Version,
): Promise<Files> => {
  if (!version.tree) return version.files
  let [source, built] = await Promise.all([
    versionSource(host, version),
    version.source ? filesAt(host.raw, version.source) : {},
  ])
  return withBuild(source, built)
}

// A release, whichever door asked for it — app_deploy, app_install,
// app_update. Its private draft becomes one immutable source only after the
// version record commits: the components its vocab.json declares planted where the
// space says each word lives, the tools it declares beside them handed to the
// store, its worker.js uploaded to the dispatch namespace, and the version
// moved on — recorded as a version of its own (versions.ts), so app_rollback
// can put this release back later. The answer is every line said beneath the
// door's own sentence.
// A committed release stays successful even if its notification or reporter
// is unavailable. The store's door owns authentication and response cleanup.
export let releaseNotice = async (
  store: Door,
  version: number,
  tags: Record<string, string>,
  report = caught,
  wait?: (ms: number) => Promise<void>,
): Promise<void> => {
  try {
    await retried(
      () =>
        store.consume('/released', async (res) => {
          if (!res.ok) {
            throw Object.assign(new Error(`release notice: ${res.status}`), {
              status: res.status,
            })
          }
          await res.arrayBuffer()
        }, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ version }),
        }, { 'x-yak-kernel': '1' }),
      true,
      (e) =>
        [502, 503, 504].includes(
          (e as { status?: number } | null)?.status ?? 0,
        ),
      wait,
    )
  } catch (e) {
    try {
      report(e, tags)
    } catch { /* the release is already live */ }
  }
}

export let releaseUpdate = async (
  host: Releasing,
  space: Space,
  app: App,
  who: Who,
  message?: string,
): Promise<void> => {
  let { person, agent, actor } = who
  let summary = message?.split(/\r?\n\s*\r?\n/, 1)[0].replace(/\s+/g, ' ')
    .trim()
  if (!summary || !person || agent || actor && actor != person) return
  if (isFleetAddress(await host.directory.emailAt(person) ?? '')) return
  await host.tell(space, {
    to: space.eid,
    subject: app.title || app.slug,
    words: summary,
    about: app.eid,
    by: person,
    id: `changed|${app.eid}|${person}|${new Date().toISOString().slice(0, 13)}`,
  })
}

// Read file indexes only when a candidate is missing a dependency.
let releaseRefusal = async (
  host: Releasing,
  app: App,
  closing: AppDraft | null,
  missing: Unfound[],
): Promise<RefusalText> => {
  let blobs = host.raw
  let [live, drafts] = await Promise.all([
    served(blobs, app, host.git),
    draftsOf(host.directory, app),
  ])
  let other = await Promise.all(
    drafts.filter((draft) => draft.eid != closing?.eid).map(async (draft) =>
      [
        draft.eid,
        (await drafting(blobs, host.directory, app, draft)).files,
      ] as const
    ),
  )
  return unfoundSaid(missing, app.version, live, other, closing?.eid)
}

export let deployDraftCall = (
  space: Space,
  app: App,
  options: Record<string, unknown>,
): (draft: string) => RefusalText =>
(draft) =>
  commandRef('app_deploy', {
    space: space.slug,
    app: app.slug,
    draft,
    ...options,
  })

export let closedDeployDraft = async (
  dir: Directory,
  app: App,
  draft: string,
  retry: (draft: string) => RefusalText,
  drafts?: AppDraft[],
): Promise<CallError> => {
  let [open, release] = await Promise.all([
    drafts ?? draftsOf(dir, app),
    dir.draftRelease(app, draft),
  ])
  return deployDraftRefusal(app, draft, open, release, retry)
}

// `n` of `thing`, the plural where it is not one.
export let plural = (n: number, thing: string, things = `${thing}s`): string =>
  `${n} ${n == 1 ? thing : things}`

export let them = (n: number | null): string => n == 1 ? 'it' : 'them'

/** That many rows, or just rows where nobody counted them. */
export let rowCount = (n: number | null): string =>
  n == null ? 'rows' : plural(n, 'row')

export let previewRecovery = (
  space: Space,
  app: App,
  draft: string,
  rows?: Rows,
): string =>
  '\n' + progress({ state: 'failed' }, {
    pending: '',
    failed: (rows == 'all'
      ? 'We couldn’t confirm the preview data was merged.'
      : 'The preview data stayed separate. We couldn’t count the rows.') +
      ` To merge without deploying again, use app_deploy(app: '${space.slug}/${app.slug}', draft: '${draft}', rows: 'all').`,
  }).message

// What a release said of the rows its draft's preview left on its branch
// (draft-merge.ts `draftKept`), and how to merge or drop them.
let keptSaid = (
  rows: number | undefined,
  draft: AppDraft | null,
  space: Space,
  app: App,
) =>
  !rows || !draft ? '' : `\n${plural(rows, 'row')} the draft's preview wrote ` +
    `${rows == 1 ? 'stays' : 'stay'} on its branch, out of the live app: ` +
    `app_deploy(app: '${app.slug}', space: '${space.slug}', draft: ` +
    `'${draft.eid}', rows: 'all') merges ${them(rows)} into the live ` +
    `rows, and app_files(app: '${app.slug}', space: '${space.slug}', ` +
    `op: 'discard', draft: '${draft.eid}') drops ${them(rows)}`

// What a release said of its draft's preview rows (draft-merge.ts).
export let mergedSaid = (
  m?: { conflicts: unknown[]; merged: number; asked: string | null },
): string =>
  !m
    ? ''
    : m.conflicts.length
    ? `\n${
      plural(m.conflicts.length, 'property', 'properties')
    } the draft's preview and the live app both changed ` +
      `${m.conflicts.length == 1 ? 'waits' : 'wait'} ${
        m.asked
          ? 'for the person to pick a side in their Updates'
          : 'for a pick'
      }, and nothing else the preview wrote merges until then`
    : m.merged
    ? `\nmerged what the draft's preview wrote into the live app's rows (${
      plural(m.merged, 'entity', 'entities')
    })`
    : ''

// What a deploy whose purge waits for the account's bucket says of it.
let clearing =
  `\nThe previous version may still be served for up to ${SHORT} seconds while caches clear.`

let published = async (
  host: Releasing,
  space: Space,
  standing: App,
  who: Who,
  store: Door,
  release: string,
  fence: string | null,
  files: Awaited<ReturnType<typeof staged>>,
  target?: Version,
  reload?: Reload,
  preserve = false,
  accepted: string[] = [],
  recompile = false,
  message?: string,
  keep = false,
  closing: AppDraft | null = null,
  rows: Rows = 'none',
  repair = false,
  deferred?: DeferredRelease,
  releaseEid?: string,
  tests?: Tests,
  recordWith?: (version: number, who: Who) => Bundle[],
  publication?: string,
): Promise<Released> => {
  let { appDoc, appWords, coreDocs, gone, lentDocs, meant, stated, unsaid } =
    host.words
  let c = host.clock ?? clock()
  let blobs = files.files
  let app: App = { ...standing, source: release }
  let prefix = fileKey(space, app, '')
  let bytesAt = (path: string) => blobs.read(prefix + path)
  // The reads the compile does not change, sent now and awaited after it,
  // since each is a round trip of its own and none waits on another
  // (T-124005): the versions this release follows, the app's manifest, and
  // for a release put back whole, whether its bytes are all still kept (a
  // head each, not the bytes).
  //
  // The versions say what this release will be called. Its seed is staged
  // under that version and applied when the directory moves the declaration
  // pointer. The manifest is the app's own components, if it declares any; a
  // manifest the store refuses fails the release: the words and the tables
  // must agree, and a half-planted vocabulary is what `unknown component` is
  // made of.
  let kept = !recompile && target?.source && target.script
    ? {
      ...target,
      files: await releaseFiles(host, target),
    }
    : undefined
  let held = pins(host.files)
  let early = Promise.all([
    deferred?.previous?.next ??
      host.directory.deployHead(
        standing,
        !!closing?.commit && !deferred && !target,
      ),
    declaring(blobs, space, app),
    ...Object.values(kept?.files ?? {}).map(async (sha) => {
      if (!await held.has(sha)) throw refuse('missing', `no blob for ${sha}`)
    }),
  ])
  // A compile that refuses is the answer; these are read again by nobody.
  early.catch(() => {})
  // And what the words and the worker below read that nothing before them
  // changes: every app's words in the space, and this app's bindings. Its own
  // words are the serving release's, read from `standing`: `app` pairs this
  // release's source with the serving declaration, kept under the serving
  // source, and an app trashed while this runs is read as given.
  let homing = homesIn(host, space, app.slug, standing)
  homing.catch(() => {})
  let bound = kept ? undefined : bindings(host.rows, app)
  bound?.catch(() => {})
  // And the serving release's words, read before the next one is prepared,
  // which also gives a store first reached during a deploy the declaration
  // to keep on failure, and its uses beside it, for what this release stops
  // borrowing below. Most releases ask the compiler nothing (a draft its
  // preview built, a page edited), so they go now, beside everything else
  // read here, rather than wait for a compile to say so.
  let servingWords = Promise.all([
    answer(store, '/vocab'),
    answer(store, '/uses'),
  ])
  servingWords.catch(() => {})
  // And what the last compile left in these files, which the compile reads
  // first and needs nothing below to read.
  let left = kept ? undefined : leftover(blobs, space, app)
  let parsed = await c.time('configured', () => configured(bytesAt))
  // Every key under the app, listed once for the compile and the seed. The
  // release index also records any package-lock.json the compile writes.
  let keys = (await c.time('list', () => blobs.list(prefix)))
    .map((k) => k.slice(prefix.length))
  // The folder the app's addresses serve has to hold something, or every
  // address would answer nothing.
  let dir = parsed.config.assets?.directory
  if (dir && !keys.some((k) => k.startsWith(`${dir}/`))) {
    throw refuse(
      'arguments',
      refusalWords(
        `wrangler's assets.directory is ${dir}, and ${dir} holds no files: ` +
          `ship the build into it (`,
        commandRef('sandbox_ship', { into: dir }),
        ') or name the folder it is in',
      ),
    )
  }
  // A new release is read for what its pages load, beside the compile: an
  // element's file or a module imported by address that the release does not
  // hold is a page broken for every visitor (bug 2badcf95), refused here with
  // the file and the reference rather than heard from a visitor's console.
  // Only plain pages and modules are read; what the compile bundles it
  // resolves itself. An app with a worker is left alone, since the worker may
  // answer any address no file does, and a release put back or installed, or
  // made of the live files rather than the draft (`keep`), was already
  // somebody's live release.
  let paths = own(keys)
  // The app's tests, compiled and run beside the release's own compile, on
  // a branch of its store given the release's words (app-test.ts
  // `suiteRan`): a gate waits on them before the rows that select the
  // release, and everything else once it is live.
  let suite = tests && host.tests ? testPaths(paths) : []
  let fails = app.testing?.fail ?? 'report'
  let testing = suite.length
    ? host.tests!.run(
      space,
      // The branch takes the release's words over the serving declaration,
      // as app_test's takes a draft's: the candidate has none of its own yet.
      standing,
      who,
      { paths, read: bytesAt, words: true },
      suite,
      parsed.config.compatibility_flags,
    )
    : undefined
  testing?.catch(() => {})
  let present = new Set(paths)
  let main = sourceOf(parsed.config, (p) => present.has(p))
  let scripted = present.has(main)
  let broken = target || keep || preserve || scripted
    ? Promise.resolve([])
    : c.time('references', () =>
      unfound(
        paths,
        async (path) => {
          let bytes = await bytesAt(path)
          return bytes && decoded(bytes)
        },
        dir,
        !!app.rooted,
        platformPath,
      ))
  broken.catch(() => {})
  // A space trying modules of their own (D-499) releases each script as one,
  // and packages from /__m/, without the compiler's container, when its lock
  // pins every package it names.
  // A draft carries no lock, which the compile kept in the release it made:
  // the serving release's goes on in this one. A push's files carry it
  // already (`pinRelease`).
  let modular = !kept && hashing(host.compiler, space)
  if (modular && !files.manifest()[LOCK] && standing.source && !deferred) {
    let lock = await blobs.read(`${standing.source}/${LOCK}`)
    if (lock) await blobs.put(prefix + LOCK, lock)
  }
  let modules = modular
    ? await hashedRelease(
      host.compiler,
      blobs,
      prefix,
      files.manifest,
      scripted ? main : null,
      publication ?? standing.source,
      (stage, work, of) =>
        c.time(stage, work, of ? () => JSON.stringify(of) : undefined),
      !!publication,
    )
    : null
  let hashed = modules?.hashed ?? null
  // Compile in the private release candidate. A failure leaves serving alone.
  let made: Compiled = kept || modules
    ? { lines: [], ...modules?.worker ? { worker: modules.worker } : {} }
    : await c.time(
      'compile',
      () =>
        host.compiled(
          { env: host.compiler, clock: host.clock },
          space,
          app,
          parsed.config,
          keys,
          blobs,
          files.manifest,
          preserve,
          recompile ? 'platform' : 'space',
          left,
        ),
    )
  // The release's index is complete once the compile has written into it, and
  // nothing selects it until `record` moves the pointers, so it goes to the
  // bucket now, beside everything below rather than after it (T-124005). The
  // release it replaces is the one serving now, whose assets it no longer
  // serves are kept for the pages open on it (release.ts `departed`).
  let snapshot = c.time(
    'snapshot',
    () =>
      files.finish(
        parsed.config,
        standing.source,
        undefined,
        hashed ?? undefined,
      ),
  )
  snapshot.catch(() => {})
  let [
    [head, { file: vocabFile, source, pkg }],
    [stored, serving],
  ] = await c.time('serving', () => Promise.all([early, servingWords]))
  let version = target?.version ?? head.newest + 1
  // The files are final once compiled, and so is what the release commits:
  // its app's commit and its space's are made and stored now, beside its
  // words and its worker, which neither waits on; only the rows that select
  // the release wait for all of them (versions.ts `committed`). A push's
  // commit is the push's own, made beside it, and its record its caller's.
  let pinned = files.manifest()
  // What the live release pinned. A push of several commits has made versions
  // past it, which no store has taken.
  let liveFiles = async () =>
    standing.version
      ? (standing.version == head.newest ? head.files : undefined) ??
        await served(host.raw, standing, host.git)
      : null
  if (!target && message == null) {
    message = changeNote(await liveFiles(), pinned)
  }
  let committing = deferred
    ? undefined
    : c.time('commits', () =>
      committed(host.directory, who, app, version, pinned, '', {
        taken: closing,
        target,
        message,
        git: host.recording,
        head,
        releaseEid,
      }))
  committing?.catch(() => {})
  // And what its declaration is called. A rollback selects a version again,
  // so it declares under a name of its own: a declaration once written is
  // never written again, which is what lets discovery keep one
  // (declaration.ts).
  let pointer = target || deferred
    ? `${version}-${crypto.randomUUID()}`
    : String(version)
  let draft = host.draftStore(space, app, pointer)
  // The file the app declares its words in — and its name, for every sentence
  // below that tells somebody to go and edit it — with the packages whose
  // words its package.json lends it.
  let statedDoc = stated(source, vocabFile, pkg)
  let { join, ...wordsDeclared } = statedDoc
  let declaration = app.installed ? wordsDeclared : statedDoc
  if (target) accepted = Object.keys(declaration.$defs ?? {})
  // A command was once declared in a file of its own; it is an entry in the
  // manifest now (T-38021), and a file still saying one that way is refused in
  // the sentence that says where it goes, rather than left unread.
  let stray = (await Promise.all(
    ['tools.yml', 'tools.json'].map(async (file) =>
      await blobs.has(fileKey(space, app, file)) ? file : ''
    ),
  )).find(Boolean)
  if (stray) {
    throw refuse(
      'arguments',
      `${stray} is not read: a command is a $defs entry in ${vocabFile} ` +
        'marked "tool": true — move each one there, with each argument a ' +
        'JSON Schema and the ones a caller must send listed under required, ' +
        `and delete ${stray}: ${TOOLS_EXAMPLE}`,
    )
  }
  let planted: string[] = []
  let dropped: string[] = []
  // What this manifest moved, which naming the components does not say: a
  // renamed property arrives beside the old one, and the old one keeps every
  // row already written under it (C-32652 item 4).
  let added: string[] = []
  let retained: string[] = []
  // And the words this app uses rather than homes (T-32728).
  let uses: Record<string, string> = {}
  let staged: { app: App; release: string }[] = []
  // The manifest as written, which is where a kind says what it means. It is
  // what the tools below are generated from.
  let manifest: VocabDoc = {}
  let vocabTook = c.since()
  // The manifest as one document (vocab.ts `appDoc`, @yaks/yaml — the file
  // may be .json or .yml): a property's keywords ride all the way to the
  // store that plants it.
  // One word, one home: a word another app in the space already declares is
  // that app's, so this release records a use of it instead of planting a
  // second table, and any property it adds grows the HOME's.
  let { said, homes } = await homing
  manifest = unsaid(
    declaration,
    heldWords(said.get(app.slug), meant(stored)),
    vocabFile,
    accepted,
  )
  let split = homed(manifest, homes, !!app.installed)
  uses = split.uses
  // A word @yaks/people keeps that this app means something else by: its
  // sign-ups leave those rows alone, which the answer says (T-161957).
  let apart = unlike(appWords(manifest).vocab)
  let peers: Promise<VocabDoc[]> | undefined
  let peerDocs = () =>
    peers ??= host.directory.apps(space).then((all) =>
      Promise.all(
        all.filter((one) =>
          one.eid != app.eid && !one.trashed && !sandboxed(one)
        ).map((one) => host.declarations.released(one)),
      )
    )
  split.mine = await lending(
    app.slug,
    said.get(app.slug)?.$defs ?? {},
    split.mine,
    peerDocs,
  )
  let oldUses: Record<string, string> = JSON.parse(serving)
  let retired: Record<string, Record<string, string[]>> = {}
  if (Object.keys(oldUses).length) {
    let previous = await host.declarations.released(app)
    let gone = Object.entries(oldUses).flatMap(([name, slug]) =>
      Object.keys(previous.$defs?.[name]?.properties ?? {})
        .filter((prop) => !(prop in (manifest.$defs?.[name]?.properties ?? {})))
        .map((prop) => ({ name, slug, prop }))
    )
    if (gone.length) {
      let docs = await peerDocs()
      for (let { name, slug, prop } of gone) {
        if (
          docs.some((doc) => prop in (doc.$defs?.[name]?.properties ?? {}))
        ) {
          continue
        }
        let props = retired[slug] ??= {}
        props[name] = [...(props[name] ?? []), prop]
      }
    }
  }
  // A store seeded before takes a seed that moved since the live release:
  // what it changed, where nobody has changed that row since (T-6780). Read
  // once here: recording the release below marks `app` seeded.
  let reseeding = !!app.seeded
  let seeds = !repair && deferred?.final !== false && keys.some(seedy)
  let shipped = seeds && reseeding ? await liveFiles() : null
  let willSeed = seeds &&
    (!reseeding || seedsMoved(pinned, shipped).length > 0)
  // The manifest as a value, for its commands (below) and its views.
  let sent = source?.trim() ? read(source, vocabFile) : {}
  // A tool is checked against the names, so the names are all this reads: the
  // core every app's store plants, the app's own, the ones its dependencies
  // lend, and the ones it borrows. And the two tools every kind this app
  // declares is worth (@yaks/connector/app-commands), beside whatever the
  // manifest said: an app that declared a recipe and no tool of its own still
  // has a verb for putting one in and one for finding it again, which is how
  // the next agent discovers the app at all.
  let commands = (taken: VocabDoc) => {
    let accepting = appDoc(taken)
    return commandsOf(
      sent,
      manifest,
      `${space.slug}/${app.slug}`,
      [
        ...componentsOf(coreDocs()),
        ...componentsOf([accepting, ...lentDocs(accepting)]),
        ...Object.keys(uses),
      ],
      vocabFile,
    )
  }
  // A release that would tell the store what it told the serving release
  // tells it nothing (D-499): the store goes on serving the declaration it
  // holds, and this release names that declaration again, copied under its
  // own name as a save copies it (save.ts). Each declaration keeps the digest
  // of what its release told the store, so the same is what was sent, not
  // what came back; a declaration without one is planted again, as is one
  // whose store kept words the manifest no longer names. What its packages
  // lend is part of what it tells, so a package's new property reaches the
  // store on the app's next release though its own files are unchanged.
  let told = await digest(
    JSON.stringify([split.mine, accepted, uses, lentDocs(manifest)]),
  )
  let standingWords = !target && !repair && !willSeed &&
      standing.declaration && !Object.keys(split.grows).length &&
      !Object.keys(retired).length
    ? await host.declarations.of(space, standing).catch(() => null)
    : null
  let carried = standingWords?.told == told &&
      JSON.stringify(commands(standingWords.vocab)) ==
        JSON.stringify(standingWords.tools)
    ? standingWords
    : null
  if (carried) {
    pointer = standing.declaration!
    draft = host.draftStore(space, app, pointer)
  }
  // Stage the home's table before recording the consumer release. Its whole
  // manifest is written back, so it stays the document the home declared —
  // projected to types, a sibling's deploy would silently unsearch the
  // home's own properties (T-37546).
  for (
    let slug of new Set([
      ...Object.keys(split.grows),
      ...Object.keys(retired),
    ])
  ) {
    let home = await host.directory.app(space, slug)
    if (!home) continue
    let was = said.get(slug) ?? {}
    let defs: Record<string, PropSchema> = { ...was.$defs }
    for (let [name, props] of Object.entries(retired[slug] ?? {})) {
      let remaining = { ...defs[name]?.properties }
      for (let prop of props) delete remaining[prop]
      defs[name] = { ...defs[name], properties: remaining }
    }
    let grown = split.grows[slug] ?? {}
    for (let [name, props] of Object.entries(grown)) {
      defs[name] = {
        ...defs[name],
        properties: { ...defs[name]?.properties, ...props },
      }
      for (let prop of Object.keys(props)) added.push(`${name}.${prop}`)
    }
    let whole: VocabDoc = { ...was, $defs: defs }
    let release = crypto.randomUUID()
    await answer(host.store(space, home), '/vocab')
    let candidate = host.draftStore(space, home, release)
    let accepted = JSON.parse(
      await answer(
        candidate,
        '/vocab',
        {
          method: 'POST',
          body: JSON.stringify(whole),
        },
        vouched(who),
      ),
    )
    await host.declarations.keep(space, home, release, {
      vocab: accepted.vocab ?? JSON.parse(await answer(candidate, '/vocab')),
      tools: (await host.declarations.of(space, home)).tools,
    })
    staged.push({ app: home, release })
  }
  // The words it uses go to the candidate beside the ones it plants: each is
  // a slot of the candidate's own, and neither reads the other.
  let plant = async () => {
    let [planting] = await Promise.all([
      answer(
        draft,
        '/vocab',
        {
          method: 'POST',
          body: JSON.stringify(split.mine),
        },
        { ...vouched(who), [ACCEPTED]: JSON.stringify(accepted) },
      ),
      answer(
        draft,
        '/uses',
        {
          method: 'POST',
          body: JSON.stringify(uses),
        },
        vouched(who),
      ),
    ])
    let mine = JSON.parse(planting)
    planted = mine.comps ?? []
    dropped = gone(mine.dropped ?? [], manifest)
    added = [...added, ...(mine.added ?? [])]
    retained = mine.kept ?? []
    // The candidate returned its fitted document. A Store from the previous
    // Worker version still answers it at its read door.
    return mine.vocab ?? JSON.parse(await answer(draft, '/vocab'))
  }
  let taken: VocabDoc = carried ? carried.vocab : await plant()
  vocabTook('vocab')
  // And the app's own commands (T-32685, T-38021): the manifest's `$defs`
  // entries marked `"tool": true`, read after the components, since a tool may
  // write a word this very release planted. The declaration is replaced whole
  // — it holds no rows — so an app whose manifest declares none releases none.
  // A `view` names a page in the app's own files (T-32687), so this is the one
  // thing about the manifest the store cannot check: it holds the words, the
  // blobs hold the pages. A view nobody deployed would be a tool whose answer
  // renders nothing, which is worse than a refusal.
  let missing: string[] = []
  for (let file of viewsOf(sent)) {
    if (!await blobs.has(fileKey(space, app, file))) missing.push(file)
  }
  if (missing.length) {
    throw refuse(
      'arguments',
      `${vocabFile}: ${missing.join(', ')} — a view names a page in this ` +
        "app's own files; deploy the page beside index.html",
    )
  }
  // And the manifest is checked here, against the words this app has after the
  // release above: a tool writing a component nobody declared is refused where
  // the vocabulary can be read. The store keeps a declaration as written
  // (graph.ts `/tools`) — a store that parsed its own tools would be a second
  // vocabulary inside the object, and the one that plants the words is the one
  // that can say which they are.
  let checked = carried ? carried.tools : commands(taken)
  // What this release declares is now known, and nothing below changes it, so
  // it goes to the bucket while the seed, the commands and the worker are
  // staged: nothing selects it until `record` moves the pointers, and a write
  // to the bucket is most of a second (T-124005). It is put even where the
  // release names the serving declaration: a declaration is kept under the
  // release whose source reads it (declaration.ts `name`).
  let declare = c.time(
    'declare',
    () =>
      host.declarations.keep(space, app, pointer, {
        vocab: taken,
        tools: checked,
        // Words the store kept that the manifest stopped naming are dropped
        // once their rows go, which only a release that plants again finds.
        ...retained.length ? {} : { told },
      }),
  )
  declare.catch(() => {})
  // Check the seed against the candidate words. The store applies it when the
  // directory moves the release pointer; until then the serving rows stay put.
  let sowed: Sown[] = []
  let resown: Required<Heard> = { planted: [], left: [] }
  let lent: Lent[] = []
  let seedTook = c.since()
  if (willSeed) {
    let head = await host.headers(who)
    // A store seeded before it kept its seed takes the last release's as the
    // one it holds, so this release still brings its rows up to date (T-9484).
    if (shipped) {
      await sow(
        await seedFiles(blobs, shipped),
        applying(draft, head, '/seed?prior'),
      )
    }
    let heard = (one: Heard) => {
      resown.planted.push(...one.planted ?? [])
      resown.left.push(...one.left ?? [])
    }
    let apply = applying(draft, head, seedPath(vocabFile), heard)
    if (Object.keys(uses).length) {
      await declare
      let named = { space, app: { ...app, declaration: pointer }, who }
      let homes = (await Promise.all(
        [...new Set(Object.values(uses))].map((slug) =>
          host.directory.app(space, slug)
        ),
      )).filter((home): home is App => !!home)
      apply = seeding(
        host.routing(named),
        named.app,
        homes,
        draft,
        head,
        vocabFile,
        heard,
        (one) => lent.push(one),
      )
    }
    sowed = await sow(
      await texts(blobs, prefix, own(keys).filter(seedy)),
      apply,
    )
  }
  seedTook('seed')
  let toolsTook = c.since()
  let tooled: { tools?: string[]; views?: boolean } = carried
    ? { tools: Object.keys(checked) }
    : JSON.parse(
      await answer(
        draft,
        '/tools',
        {
          method: 'POST',
          body: JSON.stringify(checked),
        },
        vouched(who),
      ),
    )
  let declared: string[] = tooled.tools ?? []
  // A view list that moved is news to every agent connected who can reach this
  // app (declared.ts, T-33004): a page a command draws its answer in is a
  // resource of theirs, and it appeared or went.
  //
  // The tool list is not news, because it did not move (T-34541): what this
  // deploy grew is a command inside `command`, and what a moved vocabulary
  // grew is graph_apply's schema, not its name. The roster is the same for
  // everybody and moves only when the platform is released (stream.ts).
  toolsTook('tools')
  let script = kept?.script ?? `app-${app.eid}-r-${crypto.randomUUID()}`
  let stagedApp = {
    ...app,
    source: release,
    script,
    lenses: latestSpeaks(storeName(space, app), manifest, app.lenses),
  }
  // A release put back runs its kept script, bound to the connections the
  // app had when that release was last live: it is brought up to date with
  // today's before it serves. The release goes back either way, so a binding
  // that did not take is ours to hear about.
  if (kept) {
    await host.rebind(space, { ...stagedApp, worker: kept.worker })
      .catch((e) =>
        caught(e, { request: 'rebind', space: space.slug, app: app.slug })
      )
  }
  // A page that loads a file the release lacks is refused before anything
  // is deployed or selected; the index and the words above are kept under
  // the candidate, which nothing selects.
  let unloaded = await broken
  if (unloaded.length) {
    throw refuse(
      'arguments',
      await releaseRefusal(host, standing, closing, unloaded),
    )
  }
  let deployed = kept
    ? { ready: true, worker: kept.worker, lines: [] }
    : await c.time(
      'worker',
      () =>
        host.deployWorker(
          space,
          stagedApp,
          bytesAt,
          parsed,
          made.worker,
          c,
          bound,
        ),
    )
  if (!deployed.ready) {
    throw refuse(
      'unavailable',
      progress({ state: 'failed' }, {
        kept: closing ? `Draft ${closing.eid} was kept.` : undefined,
        pending: '',
        failed: `This release was not activated. ${
          deployed.lines.join('; ')
        } Deploy again after resolving the worker issue.`,
      }).message,
    )
  }
  let worker = deployed.worker
  let ran = [...made.lines, ...deployed.lines].map((line) => `\n${line}`)
    .join('')
  // What this release IS, kept so one word puts it back (T-32886): the files
  // as a manifest of path to the name of their bytes, those bytes pinned
  // beside them, and Cloudflare's name for the script this uploaded. The
  // app's live pointer and its move record commit together, once the
  // declaration and the release's index sent above have landed: the record
  // makes the release's commits meanwhile, and waits for them, and for what
  // the index shows, only to write the rows that select it.
  let view = Promise.all([declare, snapshot]).then(([, { index }]) =>
    index && reads(mode(stagedApp.access), null)
      ? releaseView(release, index, parsed.config)
      : null
  )
  view.catch(() => {})
  // A push's own commit is made while its objects are stored; the rows that
  // put the release live don't wait for it (versions.ts `recordLive`).
  let sourceCommit = deferred?.sourceCommit
  let recording: Parameters<typeof releaseRecord> = [
    host.directory,
    who,
    stagedApp,
    version,
    pinned,
    worker,
    {
      homes: staged,
      sourceWas: standing.source,
      taken: closing,
      fenceWas: fence,
      seeded: sowed.length > 0,
      reload,
      target,
      declaration: pointer,
      join: app.installed ? undefined : (join as Join | undefined) ?? {},
      speaks: ownSpeaks(
        storeName(space, app),
        appDoc(source ?? {}, vocabFile),
      ),
      message,
      git: host.recording,
      head,
      view,
      sourceCommit,
      releaseEid,
      made: committing,
      extra: recordWith?.(version, who),
    },
  ]
  // What the draft's preview wrote on its branch merges into the live rows
  // now that the release is live where the release asked for them (rows:
  // all), written as this caller's act, a property both changed waiting for
  // the person's pick; otherwise they stay on the branch until merged or
  // discarded (draft-merge.ts).
  let branched = closing?.branch != null
    ? { ...closing, branch: closing.branch }
    : null
  // What the released pages draw without the kit (preview.ts `kitSaid`),
  // read through the release's own reader, so a page the compile read is
  // not read again. A release put back, remade or repaired says nothing.
  let kitting = target || recompile || repair ? undefined : kitSaid(
    Object.keys(files.manifest() ?? {}),
    async (path) => decoder.decode(await bytesAt(path) ?? new Uint8Array()),
    host.toolkit,
    { space: space.slug, app: app.slug },
  )
  let finish = async (): Promise<Released> => {
    // The rows a kept branch holds are counted beside the reacquire below: a
    // read, acted on only once the caller stands again.
    let counted = branched && rows != 'all'
      ? import('./draft-merge.ts').then(({ rowsOn }) =>
        rowsOn(host.store(space, app), branched.branch)
      )
      : undefined
    counted?.catch(() => {})
    // Recording the release changed the directory epoch. Replace the app,
    // caller and Store door together before any protected follow-up work.
    if (host.reacquire) {
      let current = await host.reacquire(space, app, !!who.administrative)
      if (
        current.app!.source != release || current.app!.declaration != pointer ||
        current.app!.version != version
      ) {
        throw refuse('conflict', 'release changed before its follow-up work')
      }
      space = current.space
      app = current.app!
      who = current.who
      store = current.store!
    }
    // What follows a live release asks three different doors and none waits on
    // another: the store hears its release, connected agents hear a moved view
    // list, and the tracker closes what earlier versions broke.
    let after = <T>(work: () => Promise<T>) =>
      work().catch((e): undefined => {
        // The release is out; an open break is the softer wrong, and the tracker hears.
        try {
          caught(e, { tool: 'app_deploy', space: space.slug, app: app.slug })
        } catch { /* the release is already live */ }
      })
    if ('retirement' in deployed && deployed.retirement) {
      let letter = await after(() =>
        host.retirementLetter(space, deployed.retirement!)
      )
      ran += `\n${
        letter ??
          'The retired storage is kept. Its confirmation letter could not be sent yet.'
      }`
    }
    // The view that follows a release is the person opening what they changed:
    // its files are asked for once now, so that view finds them cached
    // (files.ts `warm`). And the store tells the pages open on it that a
    // release went out; the answer says nothing that depends on either, so
    // nobody waits on them (T-124005).
    background(
      after(() => host.warm(app.eid, release, Object.keys(pinned), dir))
        .then(() => {}),
    )
    background(
      releaseNotice(store, version, {
        tool: 'app_deploy',
        space: space.slug,
        app: app.slug,
      }),
    )
    // One Update per app, person and hour, with the release's own description.
    if (!target && !recompile && !repair) {
      background(after(() => releaseUpdate(host, space, app, who, message)))
    }
    // A preview link open on the draft this released goes on showing it: its
    // pages show what was released.
    if (closing && (closing.previewed || (!closing.by && app.followed))) {
      background(
        host.watching(space, app)({
          app: app.eid,
          link: linkFor(app, closing),
          draft: null,
          branch: closing.branch,
          files: [],
          at: new Date().toISOString(),
        }),
      )
    }
    let live = { ...app, version, declaration: pointer }
    let merging = branched && rows == 'all'
      ? await after(async () => {
        let { keptMerged } = await import('./draft-merge.ts')
        return await keptMerged(host.merges(), space, live, {
          ...branched,
          draft: branched.eid,
          eid: previewRowsId(app.eid, branched.eid),
        }, who)
      })
      : undefined
    let left = branched && rows != 'all'
      ? await after(async () => {
        let { draftKept } = await import('./draft-merge.ts')
        return await draftKept(
          host.merges(),
          space,
          live,
          branched,
          who,
          counted,
        )
      })
      : undefined
    if (branched && merging == null && left == null) {
      ran += previewRecovery(space, app, branched.eid, rows)
    }
    if (tooled.views) await after(() => host.viewsMoved(space))
    // A published app's offer does not move with a deploy: publishing is the
    // owner's deliberate act and pins the version strangers install, so an
    // editor's deploy must not change what the whole platform gets. Silence
    // was the bug (T-33146) — installers kept taking v1 while v2 served and
    // nothing said so — and the fix is that the deploy door says it.
    let offer = app.published
    let trailing = offer && offer.version != version
      ? `\noffered as ${offer.name} is still v${offer.version}, so anyone ` +
        'installing it gets that code — app_publish again to offer this one'
      : ''
    // What the tests found, kept and acted on now the release is live; the
    // answer says it, so the agent that deployed hears it at once.
    let checked = testing
      ? await c.time(
        'tests',
        () =>
          after(() =>
            host.tests!.landed(space, app, who, version, testing, {
              fail: fails,
              skip: !!tests?.skip,
              back: () =>
                host.rollback({
                  space: space.slug,
                  app: app.slug,
                  ...standing.version ? { version: standing.version } : {},
                }),
            })
          ),
      ) ??
        '\nWe couldn’t confirm the test results. Run app_test to check this release.'
      : ''
    let serves = parsed.config.assets?.directory
    return {
      version,
      serves,
      said: ran + checked +
        trailing +
        (await kitting ?? '') +
        mergedSaid(merging) +
        keptSaid(left, closing, space, standing) +
        servesSaid(serves) +
        // What this app can now be asked to do, as `command` takes them: bare
        // names, because a command is said with its app beside it rather than
        // spliced into it (declared.ts, T-34541).
        (declared.length ? `\ncommands: ${declared.join(', ')}` : '') +
        (planted.length ? `\ncomponents: ${planted.join(', ')}` : '') +
        // The documentation an agent will not find: each component says what
        // it is and where a person sees it, or only its name (D-162751). A word
        // another app homes is documented there, so only this app's own count.
        unwritten(split.mine, vocabFile).map((one) => `\n${one}`).join('') +
        // The data the app came with, said once; a later release whose seed
        // moved says what it brought up to date and what it left. Rows that
        // wear another app's words are that app's, and the seed left them.
        (reseeding ? resownSaid(sowed, resown) : sownSaid(sowed, lent)) +
        lentSaid(lent) +
        // A word another app in the space already homes: this app writes it,
        // and the answer says where its rows land (T-32728).
        livesIn(uses).map((one) => `\n${one}`).join('') +
        apart.map((word) =>
          `\n${word} differs from @yaks/people's ${word}, so a sign-up here ` +
          'never matches or adds people in it: declare it as @yaks/people ' +
          'does, or name the package in package.json and drop it from ' +
          `${vocabFile}, or give this word another name`
        ).join('') +
        (added.length ? `\nadded: ${added.join(', ')}` : '') +
        // What to DO about a property the manifest stopped naming, which the bare
        // list never said: the board that read "5.2 mi in null min" was a
        // rename nobody was told to finish (C-32730 item 4).
        // …named in the file the app actually wrote, since either format of
        // it is a manifest (`spelled` above, M-34605).
        (retained.length
          ? `\nkept, not in ${vocabFile} (the rows are there): ${
            retained.join(', ')
          } — name it in ${vocabFile} again to keep writing it, or move its ` +
            'rows to the new word yourself, a row at a time with graph_query ' +
            'then graph_apply. Nothing is migrated behind you; once no row ' +
            'holds a value under it, the next deploy drops it.'
          : '') +
        (dropped.length
          ? `\ndropped (nothing stored in it): ${dropped.join(', ')}`
          : ''),
    }
  }
  if (testing && fails == 'gate' && !tests!.skip) {
    await c.time('tests', () => gated(testing, version))
  }
  if (deferred) {
    deferred.collect(
      await c.time('prepare', () => releaseRecord(...recording)),
      finish,
    )
    return { version, said: '' }
  }
  await c.time('record', () => record(...recording))
  return await c.time('after', finish)
}

export let released = async (
  host: Releasing,
  space: Space,
  app: App,
  who: Who,
  store: Door,
  {
    target,
    reload,
    preserve = false,
    accepted = [],
    base,
    confirm = false,
    expectedVersion,
    recompile = false,
    fence: drew,
    holder,
    message,
    over,
    keep = !!over,
    draft: asked = null,
    files: pushed,
    rows = 'none',
    patience,
    repair = false,
    purgeInBackground = false,
    deferred,
    copyFeedback,
    releaseEid,
    tests,
    recordWith,
    publication,
  }: {
    target?: Version
    reload?: Reload
    preserve?: boolean
    accepted?: string[]
    base?: number
    confirm?: boolean
    expectedVersion?: number
    /** `target` made again from its files, compiled by today's toolkit,
     * rather than its kept release put back. */
    recompile?: boolean
    /** The fence to take, drawn and kept by a caller that can die holding
     * it (versions.ts `drawn`). */
    fence?: string
    /** The name the fence this release draws carries, for a caller whose
     * recovery lifts it if the release died holding it (versions.ts
     * `unheld`). */
    holder?: string
    /** What the release changed and why (app_deploy `message`). */
    message?: string
    /** The files to release made from the live ones while the fence holds
     * them, in place of the draft's (save.ts): two callers each change what
     * the one before them released. */
    over?: (live: Files) => Promise<Files>
    /** The draft stays as it is, its edits still unreleased: this release is
     * not made of it. */
    keep?: boolean
    /** The draft this release is made of (written.ts `releasing`), which it
     * closes; none releases the live files again. A release of other files
     * (`target`, `over`, `files`) takes none, and leaves every draft open.
     * A caller still reading which it is hands the read, which goes on
     * beside the reacquire. */
    draft?: AppDraft | null | Promise<AppDraft | null>
    /** The files to release, pinned already, in place of a draft's: a space
     * push releases what it carried with no draft between (`pinRelease`). */
    files?: Files
    /** Which rows the draft's preview wrote merge into the live ones
     * (app_deploy `rows`): none, the default, keeps them on its branch. */
    rows?: Rows
    /** How long it waits its turn behind another release (versions.ts
     * `waiting`, `TURN`). */
    patience?: number
    /** A platform vocabulary repair changes live files and schema only. */
    repair?: boolean
    /** Confirm an editor save at commit and purge its pages after it. */
    purgeInBackground?: boolean
    deferred?: DeferredRelease
    copyFeedback?: import('@yaks/copy').Feedback & { visitor?: string }
    releaseEid?: string
    /** The app's tests run on this release, and act as the app's setting
     * says unless `skip` (app_deploy `skip_gate`). */
    tests?: Tests
    recordWith?: (version: number, who: Who) => Bundle[]
    /** The release source of the publication these files are a copy of,
     * whose compiled packages this release takes (esbuild.ts
     * `hashedRelease`). */
    publication?: string
  } = {},
): Promise<Released> => {
  if (!target && message != null) message = releaseMessage(message)
  let c = host.clock ?? clock()
  // A push hands over the seat it read since its last directory write
  // (git_receive.ts), so its release reads it again only after a fence.
  if (host.reacquire && !deferred) {
    let current = await host.reacquire(space, app, !!who.administrative)
    space = current.space
    app = current.app!
    who = current.who
    store = current.store!
  }
  let taken = target || over || keep || pushed ? null : await asked
  let closedDraft = (app: App, draft: string) =>
    closedDeployDraft(
      host.directory,
      app,
      draft,
      deployDraftCall(space, app, {
        reload,
        base,
        if_live: expectedVersion,
        confirm: confirm || undefined,
        message,
        rows: rows == 'all' ? rows : undefined,
      }),
    )
  // Releases of one app take turns: each waits for the fence before it, and
  // one that took the fence or committed between this read and the take
  // moves the row, so the take reads it again and waits behind it. The row
  // the reacquire just read is the first look: one with no fence on it is
  // taken as it stands.
  let looked = !!host.reacquire
  let standing: App, fence: string | null
  if (deferred?.fence) {
    standing = app
    fence = deferred.fence
    if (standing.fence != fence) {
      throw refuse('conflict', 'the release hold moved; retry')
    }
  } else if (deferred && app.version) {
    // A push to a live app takes no fence: it holds no draft, plants its
    // words in a candidate store of their own, and its record moves the app
    // row only as the push read it (versions.ts `releaseRecord`), so a
    // release that went first refuses it rather than being overwritten.
    // What it saves is a directory write on the way to live (D-499).
    standing = app.fence
      ? await c.time(
        'turn',
        () => waiting(host.directory, space, app, who, undefined, patience),
      )
      : app
    fence = null
    if (expectedVersion != null && (standing.version ?? 0) != expectedVersion) {
      throw refuse('stale', `v${expectedVersion} is no longer live`)
    }
  } else {for (;;) {
      standing = looked && !app.fence ? app : await c.time(
        'turn',
        () => waiting(host.directory, space, app, who, undefined, patience),
      )
      looked = false
      if (
        expectedVersion != null && (standing.version ?? 0) != expectedVersion
      ) {
        throw refuse('stale', `v${expectedVersion} is no longer live`)
      }
      if (base != null && base > (standing.version ?? 0)) {
        throw refuse(
          'invalid',
          `base v${base} is ahead of live v${standing.version ?? 0}`,
        )
      }
      try {
        fence = await c.time(
          'fence',
          () =>
            fenced(
              host.directory,
              standing,
              deferred ? null : taken,
              who,
              drew ?? fenceOf(holder),
            ),
        )
        break
      } catch (error) {
        // Another release took this one's draft (a legacy draft is the app
        // row's own `draft`), so there is nothing left to release.
        if (
          taken && error instanceof Stale && (
            error.eid == taken.eid ||
            error.eid == standing.eid && error.prop == 'draft'
          )
        ) {
          host.directory.reread()
          let app = await latest(host.directory, space, standing)
          throw await closedDraft(app, taken.eid)
        }
        if (!overtaken(error, standing)) throw error
        host.directory.reread()
      }
    }}
  let blobs = host.raw
  let kept = !recompile && target?.source && target.script ? target : undefined
  let release = kept?.source ?? releaseOf(space, standing)
  let reviewing = base != null && base < (standing.version ?? 0) && !confirm
  // A draft discarded just before the fence was acquired may already have a
  // tombstone, so it is read again while this release holds it, and its
  // files beside it: the fence holds edits off, so the draft read here is the
  // one this release takes. Both go beside the reacquire below, and are used
  // only once it stands.
  let was = taken
  let opening = was && openDraft(
    host.directory,
    standing,
    was.eid,
    () => closedDraft(standing, was.eid),
  )
  let reading = kept || target || over || pushed
    ? null
    : c.time('staged', () => drafting(blobs, host.directory, standing, taken))
  for (let read of [opening, reading]) read?.catch(() => {})
  // The fence is a directory commit. Acquire a new app and caller together;
  // none of the standing from before that commit authorizes the next phase.
  // A push to a live app took none, so its standing still holds.
  if (host.reacquire && fence != null) {
    let current = await host.reacquire(space, app, !!who.administrative)
    if (current.app!.fence != fence) {
      throw refuse('conflict', 'release changed while acquiring authorization')
    }
    space = current.space
    standing = current.app!
    who = current.who
    store = current.store!
  }
  // Deploy starts purging under the release fence, when Site keeps none of
  // the app's pages, and answers once the purge has spread, or once it hears
  // the account's purge bucket holds it back: a page kept before the fence
  // lives at most SHORT whatever the deploy waits for, and the purge lands
  // behind the answer, which says so. An editor save
  // confirms the committed release and leaves its purge to run in the
  // background. The release commit itself owes no app purge (pages-graph.ts).
  // A first release has no page before it to outlive: it purges the space's
  // cached 404s, and waits only for that to be acknowledged, not to spread,
  // which held an install's answer about 0.9 s (T-8452). Site may keep an
  // app's files whatever its worker, at the paths its release leaves the
  // files (@yaks/serving/kept `keepable`), so its worker decides nothing.
  let tags = reviewing ? [] : [
    ...keepable({ ...standing, worker: '' }) ? [appTag(standing.eid)] : [],
    ...standing.version ? [] : [spaceTag(space.eid)],
  ]
  let purging = (spread: boolean) => {
    let { whole, landed } = promptly(host.purger, tags, spread)
    let heard = (e: unknown) =>
      caught(e, { request: 'release purge', space: space.slug, app: app.slug })
    return { whole: whole.catch(heard), landed: landed.catch(() => true) }
  }
  let purgePages = (spread: boolean) => purging(spread).whole
  let purged = purgeInBackground ? null : purging(!!standing.version)
  // A committed release clears the fence in its own record (versions.ts
  // `record`), so only a release that stopped short has one left to lift.
  let released = false
  try {
    if (opening) taken = await opening
    if (deferred && !pushed && taken?.commit != deferred.sourceCommit) {
      throw refuse('conflict', 'the pushed draft changed; retry')
    }
    // A deploy names the shas its draft holds, and a version put back that
    // kept no release names the shas its manifest does: neither reads or
    // copies a byte to make the release. Its files were read by the commit
    // the draft named before the fence; one an edit moved since is read
    // again by the commit it names now.
    // A version put back already has its index; what it no longer serves
    // of the release it replaces is kept for the pages open on that one.
    let drafted = reading && (
      taken?.commit == was?.commit ? await reading : await c.time(
        'staged',
        () => drafting(blobs, host.directory, standing, taken),
      )
    )
    let next = kept
      ? null
      : target
      ? await releaseFiles(host, target)
      : over
      ? await over(await served(blobs, standing, host.git))
      : pushed ?? drafted!.files
    // A draft its preview already built releases that build rather than
    // asking the compiler for the same files again. A draft nobody previewed
    // or follows has no build to look for.
    let shown = taken && (taken.previewed || (!taken.by && standing.followed))
    let carried = (files: Files) =>
      shown && drafted
        ? c.time(
          'previewed',
          () =>
            fromPreview(blobs, space, standing, taken!, drafted.files, files),
        )
        : Promise.resolve({ files, built: null })
    let start = kept
      ? null
      : target || repair || reviewing
      ? { files: next!, built: null }
      : await carried(
        await c.time('copy', async () => {
          let { releaseCopy } = await import('./copy-files.ts')
          return await releaseCopy(
            host.copies(),
            space,
            standing,
            next!,
            copyFeedback,
          )
        }),
      )
    let files = kept
      ? {
        files: host.files,
        manifest: () => kept.files,
        finish: async (_config?: unknown, previous?: string | null) => {
          let index = await atRelease(blobs, kept.source!)
          if (index) await checkedIndex(blobs, index)
          await departed(
            blobs,
            releasesPrefix(space, standing),
            previous,
            await assetsIn(blobs, kept.source!),
          )
          return {
            files: kept.files,
            index,
          }
        },
      }
      : staged(blobs, start!.files, release, deferred?.incoming, start!.built)
    // The fence holds both the serving pointer and the candidate's edits.
    // Inspect losses before compiling, planting a schema or deploying a worker.
    if (reviewing && base != null) {
      // What serves, as app_files compares a draft with it.
      let live = await served(blobs, standing, host.git)
      let candidate = files.manifest()
      if (!candidate) {
        throw new Error('release has a file without a pinned sha')
      }
      let paths = own(Object.keys(live)).sort()
      return {
        version: standing.version!,
        said: '',
        review: {
          base,
          version: standing.version!,
          removed: paths.filter((path) => !(path in candidate)),
          replaced: paths.filter((path) =>
            path in candidate && candidate[path] != live[path]
          ),
        },
      }
    }
    let out = await published(
      host,
      space,
      standing,
      who,
      store,
      release,
      fence,
      files,
      target,
      reload,
      preserve,
      accepted,
      recompile,
      message,
      keep,
      taken,
      rows,
      repair,
      deferred && {
        ...deferred,
        collect: (release, finish) =>
          deferred.collect(
            release,
            finish,
            () => background(purgePages(false)),
          ),
      },
      releaseEid,
      tests,
      recordWith,
      publication,
    )
    released = true
    if (deferred) {
      let held = fence
      if (held) {
        deferred.cleanup(
          held,
          () => unfenced(host.directory, standing, held, who),
        )
      }
    } else if (purged) {
      if (!await c.time('purge', () => purged.landed)) {
        background(purged.whole)
        return { ...out, said: out.said + clearing }
      }
    } else background(purgePages(false))
    return out
  } finally {
    if (!released && fence) await unfenced(host.directory, standing, fence, who)
  }
}
