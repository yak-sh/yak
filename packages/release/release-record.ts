import { retiringCommits } from '@yaks/git/app-history'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { releasesPrefix } from '@yaks/blob/file-root'
// An app's versions as yaks.app's directory keeps them: the `deploy` row each
// release writes and the `switched` row each move of the live pointer writes,
// in one batch (`record`), and the fence that holds edits while a release
// copies the draft it takes. What a version is and the rules read from its
// rows are @yaks/platform/versions'.
//
// Bytes are kept by liveness (T-34952): a blob lives while anything names it,
// a deploy or a write a path's history keeps, and the sweep (written.ts
// `pruned`) recomputes that set from the referrers every time. The edits
// between deploys, and each path's history, are written.ts's.
import type { Bundle } from '@yaks/graph'
import { advancing, DRAFT, MAIN } from '@yaks/git'
import { mint } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { Stale } from '@yaks/graph/errors'
import { type Clock, sleep, system } from '@yaks/fp'
import type { Directory } from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Reload } from '@yaks/platform/versions'
import type { Join } from '@yaks/store/manifest'
import type { Files, Version } from '@yaks/platform/versions'
import { acting, vouched, type Who } from '@yaks/platform/caller'
import { instrumentEid } from '@yaks/platform/instrument'
import { refuse } from '@yaks/tools/arguments'
import { type AppDraft, previewRows } from './draft-choice.ts'
import {
  importReleases,
  type ObjectBatch,
  objectBatch,
  prepared,
  type Recording,
  refAt,
  spaceBase,
  spaceCommit,
  spaceMoved,
} from '@yaks/git/app-source'
import { RELEASE_MESSAGE } from '@yaks/platform/versions'

export let releaseMessage = (message: unknown, field?: string): string => {
  if (typeof message != 'string' || !message.trim()) {
    throw refuse(
      'arguments',
      (field ? `Pass a nonblank string in ${field}. ` : '') + RELEASE_MESSAGE,
    )
  }
  return message
}

// One app the sweep must read the referrers of: the row, and where its keys
// live in the bucket (erase.ts `under`). The key space it pins into is the
// bucket's, so the sweep takes a list of these rather than one of them.
export type Pinner = { prefix: string; app: App }

// How long bytes nothing names are left alone anyway. A write or a deploy puts
// its bytes before it writes the row that names them, so an object minutes old
// may belong to one still in flight; a day is far longer than that gap and
// costs one more day of bytes nobody wants.
export let GRACE = 24 * 60 * 60_000

// How many bucket calls a pass over many keys keeps in flight. One request
// holds six open at a time and queues the rest, so six is the most that helps.
// One at a time, the daily sweep's reads ran end to end for minutes, long
// enough for a deploy to cut it off (T-123781).
export let LANES = 6

export let releaseOf = (space: { store: string }, app: App): string =>
  releasesPrefix(space, app) + crypto.randomUUID()

/** The app's newest row, from the request-local read `waiting` reuses. */
export let latest = async (
  dir: Directory,
  space: Space,
  app: App,
): Promise<App> => {
  // Reuse the addressed app's request-local read until a directory write
  // invalidates it. A rename or reused slug still resolves by identity.
  let current = await dir.app(space, app.slug)
  return current?.eid == app.eid
    ? current
    : (await dir.apps(space)).find((row) => row.eid == app.eid) ?? app
}

/** Whether `fence` holds edits of `draft`: a release holds only the draft it
 * takes, which `fenced` writes after the fence's own name. A draft it did
 * not take is laid over whatever serves (written.ts `overlaid`), so an edit
 * of it goes on while the release runs; with no draft named, every fence
 * holds.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * assert(holds('1:f:d', 'd') && holds('1:f:d') && !holds('1:f:d', 'e'))
 * assert(!holds('1:f', 'd') && !holds('1:f', null) && !holds('1:f:d', null))
 * assert(holds('1:f'))
 * ```
 */
export let holds = (fence: string, draft?: string | null): boolean => {
  let took = fence.split(':')[2]
  return draft === undefined || (!!took && took === draft)
}

/** How old a fence is when whoever waits on it lifts it: the release that
 * drew it died holding it. */
export let ABANDONED = 5 * 60_000

/** How long a release waits its turn behind another (tools.ts `released`):
 * past {@link ABANDONED}, so a fence a dead release left is lifted before it
 * gives up. Only a release that outlasts its caller (@yaks/connector/outlasted-call) waits so
 * long; a dead fence is the one way it would see the end of it. */
export let TURN = ABANDONED + 60_000

/** A release fence holds new edits of the draft it takes (`holds`) until its
 * source switch or refusal. The edit gives up after `patience`, 30 seconds by
 * default, an answer well inside the minute after which a request that has
 * not answered is a defect (defects.ts `watched`). `draft` is the one the
 * edit goes into, null for a draft it opens; left out, every fence holds the
 * edit. */
export let waiting = async (
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
  draft?: string | null,
  patience = 30_000,
  time: Clock = system,
): Promise<App> => {
  let until = time.now() + patience
  for (let n = 0;; n++) {
    // The release lifting the fence is another request's write.
    if (n) dir.reread()
    let row = await latest(dir, space, app)
    if (!row.fence || !holds(row.fence, draft)) return row
    let started = Number(row.fence.split(':')[0])
    if (time.now() - started > ABANDONED) {
      try {
        await dir.stamp({
          entities: [{
            entity: { eid: app.eid },
            app: { fence: null },
            $was: { app: { fence: token(row.fence) } },
          }],
        }, vouched(who))
      } catch { /* another request moved the fence */ }
    }
    if (time.now() > until) {
      throw new CallError(
        'conflict',
        `A release is in progress for ${space.slug}/${app.slug}.`,
        refusalWords(
          'Call ',
          commandRef('app_files', {
            space: space.slug,
            app: app.slug,
            op: 'list',
          }),
          ' to see the live version and open drafts. ',
          ...(draft === undefined
            ? [
              'After the release, retry ',
              commandRef('app_deploy'),
              ' with an open draft ID.',
            ]
            : [
              'After the release, retry the edit with the same draft if it is still open, or set draft to "new" to apply the edit to a new draft.',
            ]),
        ),
      )
    }
    await sleep(250, undefined, time)
  }
}

/** Whether `error` says another release moved the app row between the read
 * a release took its fence on and the take: it took the fence, or committed
 * and moved the live version. The release reads the row again and waits its
 * turn behind it. */
export let overtaken = (error: unknown, app: App): boolean =>
  error instanceof Stale && error.eid == app.eid && error.comp == 'app' &&
  ['fence', 'source', 'version', 'declaration', 'access'].includes(error.prop)

/** A fence not yet taken: when it was drawn, which `waiting` reads its age
 * from, and a name no other fence shares: its holder's, where a run that can
 * die holding it names one (`unheld`). A job that can die holding one draws
 * it first and keeps it, so its next run lifts exactly that fence (remake.ts
 * `remade`).
 *
 * ```ts
 * import { assertMatch } from '@std/assert'
 * assertMatch(drawn('run'), /^\d+:run$/)
 * ```
 */
export let drawn = (holder: string = crypto.randomUUID()): string =>
  `${Date.now()}:${holder}`

/** Lift the fence the run named `holder` drew (`drawn`) and died holding:
 * the run's recovery knows it ended, so the next release does not wait
 * {@link ABANDONED} to learn it. Another release's fence stays. */
export let unheld = async (
  dir: Directory,
  space: Space,
  app: App,
  holder: string,
  who: Who,
): Promise<void> => {
  dir.reread()
  let row = await latest(dir, space, app)
  if (row.fence?.split(':')[1] == holder) {
    await unfenced(dir, row, row.fence, who)
  }
}

/** Hold new edits while one release copies the draft it takes, `taken`,
 * which must still be open; none for a release of other files. */
export let fenced = async (
  dir: Directory,
  app: App,
  taken: AppDraft | null,
  who: Who,
  fence: string = drawn(),
): Promise<string> => {
  // A draft eid never holds a colon, so the fence's third part is it.
  if (taken) fence = `${fence}:${taken.eid}`
  await dir.stamp({
    entities: [
      {
        entity: { eid: app.eid },
        app: { fence },
        $was: {
          app: {
            fence: token(app.fence),
            space: token(app.space),
            ...taken?.legacy ? { draft: token(taken.eid) } : {},
            source: token(app.source),
            version: token(app.version),
          },
        },
      },
      ...taken && !taken.legacy
        ? [{
          entity: { eid: taken.eid },
          $was: { app_draft: { app: token(app.eid) } },
        }]
        : [],
    ],
  }, vouched(who))
  return fence
}

/** Release a fence left by a refused deploy; a committed release cleared it. */
export let unfenced = async (
  dir: Directory,
  app: App,
  fence: string,
  who: Who,
): Promise<void> => {
  try {
    await dir.stamp({
      entities: [{
        entity: { eid: app.eid },
        app: { fence: null },
        $was: { app: { fence: token(fence) } },
      }],
    }, vouched(who))
  } catch { /* a committed release or a newer fence already moved it */ }
}

// Every version of an app, newest first.
export let versions = (
  dir: Directory,
  app: App,
): ReturnType<Directory['deploys']> => dir.deploys(app)

// This deploy written down, and nothing else: no version is ever buried, and
// the bytes are the daily sweep's to reckon about (`pruned`), not a deploy's —
// a deploy that pruned its own pins would be deciding about bytes while it is
// itself the reason the answer is about to change. The row and the app's
// version counter go in one batch: the number an error names and the number a
// rollback picks are the same number. A home's borrowed declaration pointer
// moves in that same batch, so a refused release selects none of it.
//
// The row is minted at an eid chosen here, never an alias, so the batch says
// the same thing however often it arrives: a store restarted after it
// committed and before it answered is asked again (door.ts `storeOf`), and
// the second arrival finds its own row rather than a second one at that
// version (T-40726). Another deploy racing for the same number mints another
// eid, and the unique version refuses it.
//
// The row says what the release's pages speak (@yaks/store/lenses `ownSpeaks`), so a
// page's request reads that and never the release's vocabulary file.
type CommitHead = Awaited<ReturnType<Directory['deployHead']>>
type Stamp = {
  eid: string
  actor: ReturnType<typeof acting>['who']
  rows: Bundle[]
  at: string
  moved: { at: string; by: string | null; via: string | null }
}
type Committed = Stamp & {
  head: CommitHead
  appCommit: string | null
  split: Awaited<ReturnType<typeof prepared>> | undefined
  history: Recording['refs'] | undefined
}
type Git = { made?: Made; canonical?: string }
export type ReleaseRecord = {
  actor: Stamp['actor']
  made: Promise<Made>
  pointer: Bundle[]
  version: number
  own: (canonical: string) => Bundle[]
  selected: (git?: Git) => Bundle[]
  committedRows: (made: Made, canonical: string, latest: boolean) => Bundle[]
  previous: CommitHead['commit']
  next: Promise<CommitHead>
}

export let releaseRecord = async (
  dir: Directory,
  who: Who,
  app: App,
  version: number,
  files: Files,
  worker: string,
  options: Recorded = {},
): Promise<ReleaseRecord> => {
  let {
    homes = [],
    sourceWas = app.source,
    taken = null,
    fenceWas = app.fence,
    seeded = false,
    reload,
    target,
    declaration = String(version),
    join,
    speaks,
    message,
    accessWas,
    view = null,
    sourceCommit,
  } = options
  // The rows that select the release are fixed before its commits are made,
  // so a push (`sourceCommit`, which its objects being stored make) writes
  // them without waiting for its Git history, and records that after.
  let given = options.made && await options.made
  let head = given?.head ?? options.head ?? await dir.deployHead(
    app,
    !!taken?.commit && !sourceCommit && !target,
  )
  let stamp = given ?? stampOf(who, options)
  let made: Promise<Made> = given
    ? Promise.resolve(given)
    : commits(dir, who, app, version, files, { ...options, head, stamp })
  made.catch(() => {})
  let { eid, actor, rows, at, moved } = stamp
  let switchEid = mint()
  let releaseView = await view
  // The app's pointer, and the release's own rows, with what its commits
  // name where they are made.
  let pointer = (git?: Git): Bundle[] => [
    {
      entity: { eid: app.eid },
      app: {
        version,
        ...gitApp(git?.made),
        declaration,
        source: app.source,
        ...taken?.legacy ? { draft: null } : {},
        fence: null,
        script: app.script,
        worker,
        ...(app.lenses ? { lenses: app.lenses } : {}),
      },
      last_deploy: moved,
      release_view: releaseView,
      ...join === undefined ? {} : { join: { declared: join } },
      ...seeded ? { seeded: { at, version } } : {},
      $was: {
        tombstone: { '': null },
        app: {
          version: token(app.version),
          declaration: token(app.declaration),
          source: token(sourceWas),
          ...accessWas !== undefined
            ? { access: token(accessWas), space: token(app.space) }
            : {},
          ...taken?.legacy ? { draft: token(taken.eid) } : {},
          fence: token(fenceWas),
        },
      },
    },
    ...homes.map(({ app, release }) => ({
      entity: { eid: app.eid },
      app: { declaration: release },
      $was: { app: { declaration: token(app.declaration) } },
    })),
    {
      entity: { eid: switchEid },
      switched: {
        app: app.eid,
        from: head.live,
        to: eid,
        source: app.source,
        ...moved,
      },
    },
  ]
  let own = (git?: Git): Bundle[] => [
    ...rows,
    ...taken?.branch != null ? [previewRows(app.eid, taken, version, at)] : [],
    ...taken && !taken.legacy
      ? [{
        entity: { eid: taken.eid },
        $delete: true,
        ...sourceCommit
          ? {
            $was: {
              app_draft: {
                app: token(app.eid),
                commit: token(taken.commit ?? null),
              },
            },
          }
          : {},
      }]
      : [],
    ...retiringCommits([taken?.commit], app.eid),
    ...target ? [] : [{
      entity: { eid },
      deploy: {
        ...speaks ? { speaks } : { lenses: app.lenses },
        app: app.eid,
        version,
        ...gitDeploy(git?.made, git?.canonical),
        ...taken ? { draft: taken.eid } : {},
        files: JSON.stringify(files),
        worker,
        script: app.script ?? '',
        source: app.source,
        // Optional is derived; the stored mark can only raise severity.
        ...reload == 'required' ? { reload } : {},
        ...!git?.canonical && message ? { message } : {},
      },
    }],
  ]
  let selected = (git?: Git) => [...own(git), ...pointer(git)]
  // What its commits name, recorded after the rows that selected it: the
  // release's row, and the app's where it is still the app's latest.
  let committedRows = (made: Made, canonical: string, latest: boolean) => [
    ...latest ? [{ entity: { eid: app.eid }, app: gitApp(made) }] : [],
    ...target ? [] : [{ entity: { eid }, deploy: gitDeploy(made, canonical) }],
  ]
  return {
    actor,
    made,
    /** The rows that put the release live before its commits are made:
     * the app's pointer, and the release's own, naming the commit it is
     * made of (`canonical`), so nothing makes it history of its own
     * (@yaks/git/app-source `importReleases`). */
    pointer: pointer(),
    /** the version it puts live */
    version,
    own: (canonical: string) => own({ canonical }),
    selected,
    committedRows,
    previous: head.commit,
    next: made.then(({ appCommit }) => ({
      ...head,
      newest: version,
      commit: appCommit,
      files,
    })),
  }
}

// The app's commit on its row, and the release's commits on the release's.
let gitApp = (made?: Made) => ({
  ...made?.appCommit ? { commit: made.appCommit } : {},
  ...made?.split ? { git_slug: made.split.at.slug } : {},
})
let gitDeploy = (made?: Made, canonical?: string) => ({
  ...canonical ? { commit: canonical } : {},
  ...canonical && made?.split
    ? { app_commit: made.split.sha, tree: made.split.tree.oid }
    : {},
})

// Who put a release live, and when, and the release's id: what its rows and
// its commits both say. The agent writing for a person, or the person
// (M-31958), with its session. The deploy row's `created` says the same of a
// new release; `last_deploy` on the app answers for its latest move.
let stampOf = (who: Who, { target, releaseEid }: Recorded): Stamp => {
  let { who: actor, rows } = acting(who)
  let at = new Date().toISOString()
  return {
    eid: target?.eid ?? releaseEid ?? mint(),
    actor,
    rows,
    at,
    moved: {
      at,
      by: actor.actor ?? actor.person ?? null,
      via: actor.via ? instrumentEid(actor.via) : null,
    },
  }
}

type Recorded = {
  homes?: { app: App; release: string }[]
  sourceWas?: string | null
  /** The draft this release is made of, which it closes; none for a
   * release of other files (a version put back, an installed copy's
   * update, the live version made again), which leaves every draft open. */
  taken?: AppDraft | null
  fenceWas?: string | null
  seeded?: boolean
  reload?: Reload
  target?: Version
  declaration?: string
  join?: Join
  speaks?: Record<string, number>
  /** Everything the release changed and why, as its deployer wrote it. */
  message?: string
  /** where its commits are made; none makes no commits */
  git?: Recording
  /** The commit a push made of what it releases, which its objects being
   * stored make (git-push.ts); the rows that select the release don't
   * wait for it. */
  sourceCommit?: string | Promise<string>
  releaseEid?: string
  /** Rows committed atomically with the release they describe. */
  extra?: Bundle[]
  head?: Awaited<ReturnType<Directory['deployHead']>>
  /** A release without a fence commits only while the app stays private. */
  accessWas?: App['access']
  /** What the release's index shows, which a caller may hand while it
   * still lands: its commits are made meanwhile, and only the rows that
   * select it wait for it. */
  view?:
    | import('@yaks/platform/release-index').ReleaseView
    | null
    | Promise<import('@yaks/platform/release-index').ReleaseView | null>
  batch?: ObjectBatch
  /** The release's commits, which a caller may have begun (`committed`)
   * while it staged what selects the release. */
  made?: Made | Promise<Made>
  /** Who released it, when, and its id, where its rows took them first. */
  stamp?: ReturnType<typeof stampOf>
}

/** What the release commits, made of its files alone: who released it and
 * when, its id, and its app's commit, put in `batch` where one is given. */
let commits = async (
  dir: Directory,
  who: Who,
  app: App,
  version: number,
  files: Files,
  {
    taken = null,
    target,
    message,
    git: recording,
    head,
    sourceCommit: pushed,
    batch,
    ...options
  }: Recorded,
): Promise<Committed> => {
  head ??= await dir.deployHead(
    app,
    !!taken?.commit && !pushed && !target,
  )
  let { eid, actor, rows, at, moved } = options.stamp ??
    stampOf(who, { target, ...options })
  let sourceCommit = await pushed
  let appCommit = target?.appCommit ?? null
  let split: Awaited<ReturnType<typeof prepared>> | undefined
  let { git, refs: history } = recording ?? {}
  if (git && history) {
    let previous: { commit: string | null; files?: Files; tree?: string } = {
      commit: head.commit,
      files: head.files,
      tree: head.tree ?? undefined,
    }
    if (head.newest && (!head.commit || target && !appCommit)) {
      let { deploys } = await importReleases(git, history, app.eid)
      let newest = deploys.find((d) => d.version == head!.newest)
      previous = { commit: newest?.appCommit ?? null, files: newest?.files }
      if (target) {
        appCommit = deploys.find((d) => d.eid == target.eid)?.appCommit ?? null
      }
    }
    if (target) {
      if (!appCommit) throw new Error(`release v${version} has no Git commit`)
    } else {
      let source = sourceCommit
      if (!source && taken?.commit) {
        let tip = head.draft === undefined
          ? await refAt(history, app.eid, DRAFT)
          : head.draft
        if (tip == taken.commit) source = tip
      }
      split = await prepared(
        git,
        history,
        {
          eid,
          app: app.eid,
          version,
          files,
          at,
          by: moved.by,
          message: releaseMessage(message),
        },
        previous.commit,
        previous.files,
        source,
        sourceCommit != null,
        batch,
        previous.tree,
      )
      appCommit = split.sha
    }
  }
  return { head, eid, actor, rows, at, moved, appCommit, split, history }
}

type Made = Awaited<ReturnType<typeof commits>> & {
  canonical?: Awaited<ReturnType<typeof spaceCommit>>
}

/** A release's commits, its app's and its space's, made and stored. They
 * are immutable objects that nothing names until `record` writes the rows
 * that select the release, so a caller begins them once its files are final,
 * beside staging the rest, and hands them to `record` as `made`; a release
 * refused meanwhile leaves objects nothing names. */
export let committed = async (
  ...[dir, who, app, version, files, , options]: Parameters<
    typeof releaseRecord
  >
): Promise<Made> => {
  let { git, refs } = options?.git ?? {}
  let make = async (batch?: ObjectBatch) => {
    // What the space's commit is made on is read while the app's is made.
    let base = batch && !options?.target
      ? spaceBase(git!, refs!, app.space)
      : undefined
    base?.catch(() => {})
    let made = await commits(dir, who, app, version, files, {
      ...options,
      batch,
    })
    let { history, split } = made
    let canonical = git && history && split
      ? await spaceCommit(git, history, split, [], batch, base)
      : undefined
    return { ...made, canonical }
  }
  return git ? await objectBatch(git, make) : await make()
}

/** Publish one release and its generated space commit. */
export let record = async (
  ...args: Parameters<typeof releaseRecord>
): Promise<Bundle[]> => {
  let [dir, who, app, version, files, worker, options] = args
  let made = await (options?.made ?? committed(...args))
  let { actor, selected } = await releaseRecord(
    dir,
    who,
    app,
    version,
    files,
    worker,
    { ...options, made },
  )
  let { canonical, split, history } = made
  for (;;) {
    try {
      return await dir.stamp({
        entities: [
          ...canonical?.rows ?? [],
          ...selected({ made, canonical: canonical?.sha }),
          ...options?.extra ?? [],
        ],
      }, vouched(actor))
    } catch (error) {
      if (!canonical || !spaceMoved(error, canonical.ref)) throw error
      dir.reread()
      canonical = await spaceCommit(options!.git!.git, history!, split!)
    }
  }
}

type Pushed = { canonical: string; release: ReleaseRecord }[][]

/** Record a push once its objects are stored: the space's branch moved onto
 * its commits, and each app's commits, which its releases, already live
 * (`recordLive`), now name. */
export let recordPush = async (
  dir: Directory,
  who: Who,
  advanced: Bundle,
  releases: Pushed,
): Promise<Bundle[]> => {
  let apps = await Promise.all(releases.map(async (plans) => {
    let made = await Promise.all(plans.map(({ release }) => release.made))
    let split = made.at(-1)!.split!
    return [
      split.repo,
      ...plans.flatMap(({ canonical, release }, i) => [
        {
          ...made[i].split!.row,
          commit: { ...made[i].split!.row.commit, origin: canonical },
        },
        ...release.committedRows(made[i], canonical, i == plans.length - 1),
      ]),
      advancing(split.app, MAIN, plans[0].release.previous, split.sha),
    ]
  }))
  return await dir.stamp({ entities: [advanced, ...apps.flat()] }, vouched(who))
}

/** Put a push's app releases live: its commits' rows, the rows that select
 * each app's last release, and every version's own. */
export let recordLive = (
  dir: Directory,
  who: Who,
  commits: Bundle[],
  releases: Pushed,
): Promise<Bundle[]> =>
  dir.stamp({
    entities: [
      ...commits,
      ...releases.flatMap((plans) => [
        ...plans.flatMap(({ canonical, release }) => release.own(canonical)),
        ...plans.at(-1)!.release.pointer,
      ]),
    ],
  }, vouched(who))
