import { digest } from '@yaks/graph/sha256'
import { type RefusalText, refusalWords } from '@yaks/tools/errors'
import { type Row } from '@yaks/platform/directory-row'
import { releasesPrefix } from '@yaks/blob/file-root'
// What an app's files hold between deploys, and what each path has held
// (T-124791, D-124238). Bytes are stored once, under their SHA-256 (`sha/`,
// @yaks/platform/versions `addressed`), and a path names a sha: every write
// puts the bytes it brings at their address and writes one `written` row per
// file in the directory, naming the path, the sha (none for a delete), who and
// when.
//
// The rows are both things a person asks about files. An app holds a draft
// for each writer (D-414): a row of its own (`app_draft`, {@link AppDraft}),
// whose edits are the newest row per path among the rows naming it, laid over
// the serving release's files (`overlaid`). Each connector session writes in
// drafts of its own, and a person's own hands in the browser share one, so
// one writer's release never ships another's edits.
// A path's history is every row for it, newest first, each naming the sha it
// replaced too. So a write reads no old bytes and copies none: what it
// replaced is a sha the draft already named, whose bytes are already at their
// address. A restore writes a sha the path held, and a deploy names the shas
// the draft holds.
//
// A write costs one bucket round trip, every file's put at once, and the rows
// follow in one directory write once the bytes have landed. The order is the
// point: a row never names bytes that are not stored, so a write sent again
// after it was cut off finds every file that landed already recorded and puts
// only the rest (`modifying`). Two writers serialize in the directory: the
// rows are appended, never rewritten, so neither loses the other's. A row is
// named for the row it supersedes, so two writes of one path from the same
// state collide and the second goes round to write over the first; the guard
// on the app row sends a write that crossed a deploy back to read the live
// files the deploy left, and the guard on the draft's row sends one whose
// draft a release closed back to choose again.
import { type Objects, STAGING } from '@yaks/blob'
import { type Clock, groupBy, lanes, system } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid, mint } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import {
  appAbout,
  appDraftOf,
  type Directory,
  writtenOf,
} from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import {
  assetKey,
  atRelease,
  filesAt,
  filesIn,
  viewOf,
} from './release-files.ts'
import { type Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { refuse } from '@yaks/tools/arguments'
import { META } from '@yaks/platform/release-index'
import {
  atCommit,
  atCommits,
  draftCommit,
  type GitLoan,
  type Held,
  keptManifest,
} from '@yaks/git/app-source'
import { retiringCommits } from '@yaks/git/app-history'
import { type Line, line } from '@yaks/query'
import { directoryPages } from '@yaks/directory/directory-pages'
import { caught } from '@yaks/workerd/defects'
import {
  GRACE,
  holds,
  LANES,
  latest,
  type Pinner,
  waiting,
} from './release-record.ts'
import {
  addressed,
  type Files,
  KEEP,
  noFile,
  own,
  owned,
  same,
  SHA,
  withBuild,
} from '@yaks/platform/versions'
import { linkFor } from './preview.ts'
import {
  type AppDraft,
  current,
  draftOptions,
  namedDraft,
  newest,
  withLegacy,
} from './draft-choice.ts'
export { type AppDraft, withLegacy }

/** One file written into an app (the directory's `written` row): the sha it
 * left at the path, null where it deleted the file, and the sha it replaced,
 * null where there was none. */
import type { Written } from '@yaks/platform/directory-types'
export type { Written } from '@yaks/platform/directory-types'

/**
 * How long a path's history keeps a write: thirty days, and never fewer than
 * the newest {@link KEEP}, so a file rewritten twenty times in an afternoon
 * still remembers all twenty a month later, and a file written once a year
 * still remembers the write before this one. Older file bytes retire into
 * recoverable trash, so pruning these history pointers does not erase them.
 */
export let AGE = 30 * 24 * 60 * 60_000

/** What a call names to open a draft of its own beside the ones it holds:
 * an agent offering options holds one per option. */
export let NEW = 'new'

/** {@link NEW} as one call asks it: the draft it opens is named for the call
 * (a tool's Ctx `call`). */
export type Opens = { opens: string }

/** The draft a write names: an open one's id, {@link NEW}, or the draft one
 * call opens ({@link anew}). */
export type Asked = string | Opens | null

export type DraftTarget =
  | Asked
  | ((
    dir: Directory,
    app: App,
    drafts: AppDraft[],
  ) => Promise<AppDraft | null>)

export let selecting = (
  dir: Directory,
  app: App,
  drafts: AppDraft[],
  who: Who,
  target?: DraftTarget,
): AppDraft | Promise<AppDraft | null> | null =>
  typeof target == 'function'
    ? target(dir, app, drafts)
    : chosen(app, drafts, who, target)

/**
 * `draft` as the call `call` names it. {@link NEW} with a call to name it by
 * opens the draft named for that call, so the same call run again after it
 * was cut off lands in the draft its first run opened, and another call,
 * however alike, opens another. With no call, each write opens its own.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(anew('new', 'c1'), { opens: 'c1' })
 * assertEquals([anew('new'), anew('d1', 'c1'), anew(null, 'c1')], ['new', 'd1', null])
 * ```
 */
export let anew = (draft: string | null, call?: string): Asked =>
  draft == NEW && call ? { opens: call } : draft

/** Whether `asked` opens a draft beside the writer's own. */
let opensNew = (asked?: Asked): asked is typeof NEW | Opens =>
  asked == NEW || typeof asked == 'object' && asked != null

/** The eid of the draft `asked` opens: the call's own, else a new one. */
let openedFor = (app: App, asked: typeof NEW | Opens) =>
  typeof asked == 'object'
    ? derivedEid(`app_draft_opened|${app.eid}|${asked.opens}`)
    : mint()

/** An app's open drafts: its `app_draft` rows, and the draft its row still
 * names as `app.draft` where no row stands for it yet, each one the live
 * release left behind marked ({@link marked}). Never cached: a write chooses
 * among them. */
export let draftsOf = async (
  dir: Pick<Directory, 'drafts' | 'picked' | 'written'>,
  app: App,
): Promise<AppDraft[]> =>
  marked(dir, app, withLegacy(app, await dir.drafts(app)))

/** A named open draft, including one an older app still names directly. */
export let openDraft = async (
  dir: Pick<Directory, 'draftAt'>,
  app: App,
  eid: string,
  missing: () => Error | Promise<Error> = () =>
    refuse('missing', 'This draft was released or discarded.'),
): Promise<AppDraft> => {
  let row = await dir.draftAt(eid)
  let drafts = withLegacy(app, row?.app == app.eid ? [row.draft] : [])
  let draft = drafts.find((d) => d.eid == eid)
  if (!draft) throw await missing()
  return draft
}

/** `drafts` with each one a release left behind marked `behind`: opened
 * before the live version and last worked in before the newest release made
 * of a draft went out. Such a release is a pick: once it is out, a person's
 * draft is the live version and what they wrote since, never an option it
 * did not take, nor edits it went out over (T-3487). A release of other files
 * (a Save, a version put back) picks nothing, and leaves every draft as it
 * was. A draft left behind stays open (M-59093), and only a call that names
 * it works in it. Only a draft opened before the live version reads its
 * writes and the app's releases to say so. */
export let marked = async (
  dir: Pick<Directory, 'picked' | 'written'>,
  app: App,
  drafts: AppDraft[],
): Promise<AppDraft[]> => {
  let older = drafts.filter((d) => (d.base ?? 0) < (app.version ?? 0))
  if (!older.length) return drafts
  let [out, rows] = await Promise.all([
    dir.picked(app),
    Promise.all(older.map((d) => dir.written(app, d.eid))),
  ])
  let left = new Set(
    older.filter((d, i) => out && touched(d, rows[i]) <= out).map((d) => d.eid),
  )
  return drafts.map((d) => left.has(d.eid) ? { ...d, behind: true } : d)
}

/** Whether a draft is the caller's own: one its connector session opened,
 * or, for a person at their own browser, the one their hands share. */
export let ownBy = (who: Who): (d: AppDraft) => boolean => (d: AppDraft) =>
  who.agent && who.via
    ? d.via == who.via
    : !!who.person && d.by == who.person && !d.via

let listed = (drafts: AppDraft[]) => drafts.map((d) => d.eid).join(', ')

/** How a call names one of `drafts`, as a refusal ends: the argument and
 * its form, then the ids to choose from. */
export let whichDraft = (drafts: AppDraft[]): string =>
  `pass draft: '<id>', one of ${listed(drafts)}`

/** The draft a call works in: the one it names, else the caller's own; none
 * where it has none, which a read sees as live and a write opens. Several of
 * its own and none named is refused with their ids, where a guess could write
 * over the wrong one ({@link guessed} takes the latest for the rest). */
export let chosen = (
  app: App,
  drafts: AppDraft[],
  who: Who,
  asked?: Asked,
  multiple: (own: AppDraft[]) => Error = (own: AppDraft[]) =>
    refuse(
      'arguments',
      `this conversation holds ${own.length} drafts of ${app.slug}: ` +
        `${whichDraft(own)}, for the one this call means`,
    ),
): AppDraft | null => {
  // A draft a call opens is the one it opened, where that run landed.
  if (opensNew(asked)) {
    return typeof asked == 'object'
      ? drafts.find((d) => d.eid == openedFor(app, asked)) ?? null
      : null
  }
  if (asked) {
    let named = namedDraft(drafts, asked)
    if (!named) {
      throw refuse(
        'missing',
        `no open draft ${asked} of ${app.slug}: it may have been released ` +
          `or discarded; ${
            drafts.length
              ? whichDraft(drafts)
              : 'it has no open draft, so leave draft out: a read sees ' +
                'the live files, and a write opens a new draft'
          }`,
      )
    }
    return named
  }
  let own = current(drafts).filter(ownBy(who))
  if (own.length > 1) throw multiple(own)
  return own[0] ?? null
}

/** When a draft was last worked in: its newest write or its preview,
 * whichever came later, else when it opened.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let d = { at: '1', previewed: '3' } as AppDraft
 * assertEquals(touched(d, [{ at: '2' }, { at: '4' }] as Written[]), '4')
 * assertEquals(touched(d, [{ at: '2' }] as Written[]), '3')
 * ```
 */
export let touched = (d: AppDraft, rows: Written[]): string =>
  [newest(rows)[0]?.at, d.previewed, d.at].reduce<string>(
    (last, at) => at && at > last ? at : last,
    '',
  )

let latestAt = (drafts: AppDraft[], stamps: (string | null)[]) => {
  let latest = stamps.reduce<string>(
    (last, at) => at && at > last ? at : last,
    '',
  )
  return drafts.filter((_, i) => (stamps[i] ?? '') == latest)
}

let lastWorked = async (
  dir: Pick<Directory, 'written'>,
  app: App,
  drafts: AppDraft[],
) =>
  latestAt(
    drafts,
    await Promise.all(
      drafts.map(async (d) => touched(d, await dir.written(app, d.eid))),
    ),
  )

/** The draft an internal read uses. Of several of the caller's own, select
 * the one it last wrote or previewed. */
export let guessed = async (
  dir: Pick<Directory, 'written'>,
  app: App,
  drafts: AppDraft[],
  who: Who,
  asked?: Asked,
): Promise<AppDraft | null> => {
  let own = asked ? [] : current(drafts).filter(ownBy(who))
  if (own.length < 2) return chosen(app, drafts, who, asked)
  return (await lastWorked(dir, app, own))[0]
}

/** The draft a ship continues: the conversation's latest work, then the
 * newest draft the caller opened. Equal timestamps leave the choice to the
 * caller. With neither, the ship opens its own draft. */
export let shipping = async (
  dir: Pick<Directory, 'written'>,
  app: App,
  drafts: AppDraft[],
  who: Who,
  asked?: Asked,
): Promise<AppDraft | null> => {
  if (asked) return chosen(app, drafts, who, asked)
  let own = current(drafts).filter(ownBy(who))
  if (own.length == 1) return own[0]
  let byPerson = current(drafts).filter((d) => who.person && d.by == who.person)
  let latest = own.length
    ? await lastWorked(dir, app, own)
    : latestAt(byPerson, byPerson.map((d) => d.at))
  if (latest.length > 1) {
    throw refuse(
      'arguments',
      `${app.slug} has ${latest.length} equally recent drafts: ${
        whichDraft(latest)
      }`,
    )
  }
  return latest[0] ?? null
}

/**
 * Where one call's `n` drafts go (app_files `drafts`): the first goes to the
 * selected draft or opens one. Each later draft is named for the call and its
 * place. `from` is the draft they start from, chosen as though the drafts
 * this call opens were not there, so the call sent again after it was cut off
 * starts where its first run did and lands in the drafts that run opened.
 * `fresh` says which later ones are not open yet, so take what `from` holds.
 */
export let fanned = async (
  dir: Directory,
  app: App,
  drafts: AppDraft[],
  who: Who,
  asked: DraftTarget,
  n: number,
  call?: string,
): Promise<{ from: AppDraft | null; into: Asked[]; fresh: boolean[] }> => {
  let opens = Array.from(
    { length: n },
    (_, i): Asked => call ? { opens: i ? `${call}|${i}` : call } : NEW,
  )
  let eid = (a: Asked) => typeof a == 'object' && a ? openedFor(app, a) : null
  let ours = new Set(opens.map(eid))
  let from = await selecting(
    dir,
    app,
    drafts.filter((d) => !ours.has(d.eid)),
    who,
    asked,
  )
  let into = opens.map((a, i) => i == 0 && from ? from.eid : a)
  let open = new Set(drafts.map((d) => d.eid))
  return {
    from,
    into,
    fresh: into.map((a, i) => i > 0 && !open.has(eid(a) ?? '')),
  }
}

/** The changes that make a draft opened over the live files hold what
 * `rows`, another draft's writes, left: each path as its newest row left it,
 * by the sha it names, so no bytes are copied. */
export let replayed = (rows: Written[]): Change[] =>
  [...new Map(newest(rows).reverse().map((w) => [w.path, w])).values()].map(
    (w) =>
      w.sha ? { path: w.path, sha: w.sha, size: w.size } : { path: w.path },
  )

/** The draft a release takes: the one named, else the caller's own, else,
 * for a caller with none of its own (a new chat, a reconnect), the person's
 * one open draft or the one no author holds. Several to choose from is
 * refused with their ids. None is a release of the live files again. */
export let releasing = (
  app: App,
  drafts: AppDraft[],
  who: Who,
  retry: (draft: string) => RefusalText,
  asked?: string | null,
  clock: Clock = system,
): AppDraft | null => {
  let multiple = () =>
    refuse(
      'arguments',
      refusalWords(
        `${app.slug} has ${drafts.length} open drafts. Choose a draft to release.\n`,
        draftOptions(drafts.map((draft) => ({ draft })), retry, clock.now()),
      ),
    )
  let mine = chosen(app, drafts, who, asked == NEW ? null : asked, multiple)
  if (mine || asked) return mine
  let theirs = current(drafts).filter((d) => !d.by || d.by == who.person)
  if (theirs.length > 1) throw multiple()
  return theirs[0] ?? null
}

/** The draft a page shows a person when nothing names one: their own
 * newest, else the one no author holds; none where they have neither, or
 * where the live release left every one behind, so the page shows live. */
export let theirs = (drafts: AppDraft[], who: Who): AppDraft | null => {
  let open = current(drafts)
  return [...open.filter(ownBy(who))].sort(byAt).at(-1) ??
    [...open.filter((d) => d.by == who.person)].sort(byAt).at(-1) ??
    open.find((d) => !d.by) ?? null
}

let byAt = (a: AppDraft, b: AppDraft) =>
  (a.at ?? '') < (b.at ?? '') ? -1 : (a.at ?? '') > (b.at ?? '') ? 1 : 0

/** What a write into `d` carries on the app's row: for the draft
 * `app.draft` names, that pointer gone, since the draft's row is written in
 * the same write (`opening`). */
export let unpointed = (
  d: AppDraft,
): { app?: { draft: null }; was: Record<string, string | null> } =>
  d.legacy
    ? { app: { draft: null }, was: { draft: token(d.eid) } }
    : { was: {} }

/** A draft's row as a write opens it, guarded by the row it was read as. */
export type Opening = {
  entity: { eid: string }
  app_draft?: Record<string, unknown>
  $was: { app_draft: Record<string, string | null> }
}

/** What a write into `d` carries for its row: the row written where it has
 * none yet (a new draft, or the one `app.draft` names), or a guard that it
 * is still open. */
export let opening = (
  app: App,
  d: AppDraft,
  fresh: boolean,
  extra: Partial<Pick<AppDraft, 'previewed' | 'branch'>> = {},
): Opening => {
  let previewed = extra.previewed ?? d.previewed
  let branch = extra.branch ?? d.branch
  let marks = {
    ...extra.previewed ? { previewed: extra.previewed } : {},
    ...extra.branch != null ? { branch: extra.branch } : {},
  }
  return fresh || d.legacy
    ? {
      entity: { eid: d.eid },
      app_draft: {
        app: app.eid,
        ...d.base != null ? { base: d.base } : {},
        ...d.by ? { by: d.by } : {},
        ...d.via ? { via: d.via } : {},
        ...d.at ? { at: d.at } : {},
        ...previewed ? { previewed } : {},
        ...branch != null ? { branch } : {},
      },
      $was: { app_draft: { app: token(null) } },
    }
    : {
      entity: { eid: d.eid },
      ...Object.keys(marks).length ? { app_draft: marks } : {},
      // A branch is given once: a second one stamped over it would leave the
      // pages on a branch the first preview never set up.
      $was: {
        app_draft: {
          app: token(app.eid),
          ...extra.branch != null ? { branch: token(d.branch ?? null) } : {},
        },
      },
    }
}

/** The files `base` holds once `rows` are laid over it: each path as its
 * newest row left it, and gone where that row deleted it. */
export let overlaid = (base: Files, rows: Written[]): Files => {
  let files = { ...base }
  for (let row of newest(rows).reverse()) {
    if (row.sha) files[row.path] = row.sha
    else delete files[row.path]
  }
  return files
}

/** Where an app's draft is read, as a key prefix (release.ts `viewOf`): a
 * name no key in the bucket starts with, since a space's slug never begins
 * with a dot. */
export let draftRoot = (app: Pick<App, 'eid'>): string => `.drafts/${app.eid}`

let snapshotOf = (raw: Objects, app: App): Promise<Files> =>
  app.source ? filesAt(raw, app.source) : Promise.resolve({})

let servingFiles = async (raw: Objects, app: App, git?: GitLoan) => {
  let [built, source] = await Promise.all([
    snapshotOf(raw, app),
    app.commit && git ? atCommit(git, app.commit) : null,
  ])
  return {
    files: source ? withBuild(source, built) : built,
    source: source ?? built,
  }
}

/** The files the serving release names, path to sha. */
export let served = async (
  raw: Objects,
  app: App,
  git?: GitLoan,
): Promise<Files> => (await servingFiles(raw, app, git)).files

/** What a draft holds, as a write or a read finds it; with no draft
 * (`of` none), the live files. */
export type Draft = {
  /** the draft's row; none where the caller has no draft */
  of: AppDraft | null
  /** where its files are read, in `view` */
  root: string
  /** path to sha: the serving release alone */
  live: Files
  /** path to sha: the serving release, with the draft's writes over it */
  files: Files
  committed?: Files
  /** the draft's own writes */
  rows: Written[]
  /** whether those writes leave files other than the serving release's */
  unreleased: boolean
  view: Objects
}

/** A draft as it stands: the serving release's files with the draft's own
 * writes laid over them; the serving release's alone with no draft. */
export let drafting = async (
  raw: Objects,
  dir: Pick<Directory, 'written' | 'git'>,
  app: App,
  selected: AppDraft | null | Promise<AppDraft | null>,
): Promise<Draft> => {
  // The serving build can be read while the directory chooses a draft.
  let snapshot = snapshotOf(raw, app)
  // A draft-selection refusal still takes precedence over this read failing.
  snapshot.catch(() => {})
  // So can the live commit's manifest: only a draft's own commit waits on
  // the choice. A failed read is read again, and reported, by `atCommits`.
  let live = app.commit && dir.git
    ? keptManifest(dir.git, app.commit).catch(() => undefined)
    : undefined
  let of = await selected
  let ids = [app.commit, of?.commit].filter((id): id is string => !!id)
  let git = dir.git
  let [built, manifests, rows] = await Promise.all([
    snapshot,
    git && ids.length
      ? Promise.resolve(live).then(() => atCommits(git, ids))
      : null,
    of ? dir.written(app, of.eid) : [],
  ])
  let source = app.commit ? manifests?.get(app.commit) : undefined
  let base = source ? withBuild(source, built) : built
  let committed = of?.commit ? manifests?.get(of.commit) : undefined
  let files = overlaid(base, committedRows(rows, committed))
  let root = draftRoot(app)
  return {
    of,
    root,
    live: base,
    files,
    committed: committed ?? source ?? built,
    rows,
    unreleased: !same(base, files),
    view: viewOf(raw, root, files),
  }
}

/** The paths an app's release and every open draft hold, for what an
 * erasure says it took. A release an erasure that died partway already swept
 * holds nothing now, so asking again finishes the erasure instead of refusing
 * to read it. */
export let holding = async (
  raw: Objects,
  dir: Directory,
  app: App,
): Promise<string[]> => {
  let [base, drafts] = await Promise.all([
    app.source
      ? filesIn(raw, app.source).then((files) => files ?? {})
      : Promise.resolve({}),
    draftsOf(dir, app),
  ])
  let paths = new Set(Object.keys(base))
  for (let d of drafts) {
    let [rows, committed] = await Promise.all([
      dir.written(app, d.eid),
      d.commit && dir.git ? atCommit(dir.git, d.commit) : undefined,
    ])
    let files = overlaid(base, committedRows(rows, committed))
    for (let path of Object.keys(files)) paths.add(path)
  }
  return [...paths]
}

// A draft commit supplies hashes only for paths the draft touched. Untouched
// paths come from the current release, not the draft's old base.
let committedRows = (rows: Written[], committed?: Files) =>
  committed
    ? rows.map((row) =>
      owned(row.path) ? { ...row, sha: committed[row.path] ?? null } : row
    )
    : rows

/** Import open drafts during the same sweep that imports their releases. */
export let importDrafts = async (
  raw: Objects,
  git: GitLoan,
  dir: Held,
  spent = () => false,
): Promise<void> => {
  let read = async (q: Line) => await dir.read(q) as Row[]
  let [old, drafts] = await Promise.all([
    directoryPages(read, line`.app&.app.draft`, 32),
    directoryPages(read, line`.app_draft&!app_draft.commit`, 32),
  ])
  let pending: { app: string; draft: AppDraft }[] = drafts.map((row) => ({
    app: typeof row.app_draft!.app == 'string'
      ? row.app_draft!.app
      : row.app_draft!.app.eid,
    draft: appDraftOf(row),
  }))
  for (let row of old) {
    let app = appAbout(row)
    for (let draft of withLegacy(app, [])) pending.push({ app: app.eid, draft })
  }
  for (let { app: eid, draft } of pending) {
    if (spent()) break
    try {
      let [row] = await read(line`.app&.entity.eid=${eid}`)
      if (!row?.app) continue
      let app = appAbout(row) as App
      let [{ files: base, source }, wrote] = await Promise.all([
        servingFiles(raw, app, git),
        directoryPages(
          read,
          line`.written.draft=${draft.eid}&.written.app=${app.eid}`,
          64,
        ).then((rows) => rows.map(writtenOf)),
      ])
      let at = newest(wrote)[0]?.at ?? draft.at ?? row.created?.at ??
        new Date(0).toISOString()
      let commit = await draftCommit(
        git,
        draft.eid,
        overlaid(base, wrote),
        at,
        app.commit ?? null,
        source,
      )
      let openingRow = opening(app, draft, false)
      let pointer = unpointed(draft)
      await dir.write([{
        entity: { eid: app.eid },
        ...pointer.app ? { app: pointer.app } : {},
        $was: { app: { source: token(app.source), ...pointer.was } },
      }, {
        ...openingRow,
        app_draft: { ...openingRow.app_draft, commit: commit.sha },
        $was: {
          app_draft: { ...openingRow.$was.app_draft, commit: token(null) },
        },
      }])
    } catch (error) {
      if (!(error instanceof Stale)) {
        caught(error, { request: 'git draft backfill', app: eid })
      }
    }
  }
}

/** One change to what a draft's preview link serves, as its pages hear it:
 * a write to the draft, naming the files it left, each at its sha, null for a
 * delete; or its release, `draft` null and no files, after which the link
 * serves what was released. `link` is the draft's (@yaks/platform/preview `linkFor`). */
export type Drafted = {
  app: string
  link: string
  draft: string | null
  /** the branch the link's pages are on, none where its draft has none */
  branch?: number | null
  files: { path: string; sha: string | null; entries?: string[] }[]
  at: string
}

/** Where every write to a draft is told: the build of the state it left for
 * the draft's link, and the link's pages once it has been previewed
 * (preview.ts `watching`), with the draft before the write so the notice can
 * name the page entries it reaches. Never refuses: the write has already
 * landed. */
export type Tell = (news: Drafted, before?: Draft) => Promise<void>

/** The branches of an app's store a draft's preview is given (preview.ts
 * `branches`): one made, and one let go of. */
export type Branches = {
  make: () => Promise<number>
  drop: (branch: number) => Promise<void>
}

/** A draft marked as previewed the first time its link is asked for
 * (preview.ts), so its writes are told to the link's pages from then on, and
 * given the branch of the app's store its preview reads and writes on, which
 * `branches` makes; a draft nobody previewed has no pages to tell.
 * Previews opened at once each make a branch, and only the first to stamp the
 * draft keeps its own: the others find that one stamped, take it, and drop
 * theirs, so every page of the draft reads the branch its words went to.
 * Answers the draft as it stands after. */
export let previewed = async (
  dir: Directory,
  space: Space,
  app: App,
  d: AppDraft,
  who: Who,
  branches: Branches,
): Promise<AppDraft> => {
  let row = app
  let now = d
  let made: number | null = null
  let kept = async (d: AppDraft) => {
    if (made != null && made != d.branch) await branches.drop(made)
    return d
  }
  for (let n = 0; n < 5; n++) {
    let told = !!now.previewed || (!now.by && !!row.followed)
    if (told && now.branch != null) return await kept(now)
    row = await waiting(dir, space, row, who, now.eid)
    let at = new Date().toISOString()
    let branch = now.branch ?? (made ??= await branches.make())
    try {
      let { app: pointer, was } = unpointed(now)
      await dir.stamp({
        entities: [
          ...pointer
            ? [{ entity: { eid: row.eid }, app: pointer, $was: { app: was } }]
            : [],
          opening(row, now, false, {
            ...told ? {} : { previewed: at },
            branch,
          }),
        ],
      }, vouched(who))
      return await kept({
        ...now,
        previewed: told ? now.previewed : at,
        branch,
        legacy: undefined,
      })
    } catch (e) {
      if (!(e instanceof Stale)) throw e
      let found = (await draftsOf(dir, row)).find((o) => o.eid == d.eid)
      if (!found) {
        throw refuse('missing', `draft ${d.eid} of ${app.slug} was released`)
      }
      now = found
    }
  }
  throw refuse('conflict', `app ${app.slug} changed while opening its link`)
}

/** One path a write changes: to new bytes, to a sha already stored (a restore,
 * an install), or to nothing (a delete). `sha` is the bytes' own when they
 * are sent. */
export type Change = {
  path: string
  bytes?: Uint8Array
  sha?: string
  size?: number | null
}

/** Files named by their sha, as a write records them. */
export let hashed = (
  files: { path: string; bytes: Uint8Array }[],
): Promise<{ path: string; bytes: Uint8Array; sha: string; size: number }[]> =>
  Promise.all(files.map(async (f) => ({
    path: f.path.replace(/^\/+/, ''),
    bytes: f.bytes,
    sha: await digest(new Uint8Array(f.bytes)),
    size: f.bytes.byteLength,
  })))

/** The files `files` holds once `changes` land: each path to its sha, or
 * gone where a change names none. */
export let applied = (files: Files, changes: Change[]): Files => {
  let out = { ...files }
  for (let c of changes) {
    if (c.sha) out[c.path] = c.sha
    else delete out[c.path]
  }
  return out
}

export type GitEdit = { commit?: string; ref?: Bundle }

/** What {@link modifying} answers one write. */
export type Modified<T> = {
  value: T
  wrote: string[]
  already: string[]
  /** the draft the write landed in, none where it changed nothing */
  draft: string | null
  /** the app's open drafts once it landed */
  drafts: AppDraft[]
}

// One write to an app's draft, waiting for a round to land in.
type Edit = {
  raw: Objects
  dir: Directory
  space: Space
  app: App
  who: Who
  act: (
    draft: Draft,
    app: App,
    attempt: number,
  ) => Promise<{ changes: Change[]; value: unknown }>
  tell: Tell
  asked?: DraftTarget
  time: Clock
  git?: GitEdit
  // The eid a draft opened on purpose takes ({@link NEW}), the same however
  // often the write goes round.
  opened: string | null
  // Bytes this write already put, so one that goes round again does not send
  // them twice.
  stored: Set<string>
  // The rounds it has gone.
  rounds: number
  done: (answer: Modified<unknown>) => void
  failed: (e: unknown) => void
}

let ROUNDS = 32

// The writes of each app that came while a round of its was going, by the
// app's eid: they go together in the next. An isolate talks to one
// directory, so an app's eid names the same app in every request it serves.
let queued = new Map<string, Edit[]>()

/**
 * A write into one of an app's drafts: the one `asked` names, else the
 * writer's own (`chosen`), else a new one, which `asked` {@link NEW} opens
 * beside those it holds; a call ({@link Opens}) run again after it was cut
 * off finds the draft its first run opened. `act` is handed the draft as it
 * stands and answers the changes it makes and whatever its caller wants back;
 * it runs again if the draft moved under it (a deploy began or ended, another
 * write to the same draft), so it decides and does nothing it cannot repeat.
 *
 * Writes to one app go a round at a time in an isolate: those made while a
 * round goes wait for it and go together in the next, and the ones into one
 * draft, by one writer, land as one commit. Every write to a draft moves its
 * commit, so made one round each, N writes at once (an Operator's batch of
 * file edits) took N rounds and the last waited on all of them (bug
 * fc75f6e7). Writes in a round each decide on the draft as the round read
 * it, so two that change one path never share a round: the later goes in the
 * next, over the first.
 *
 * A change that leaves a path as the draft already holds it is left out: a
 * write sent again after it was cut off puts and records only what did not
 * land, and says which were there (`already`). Answers which paths it wrote,
 * and the draft they landed in, and once they have landed tells `tell`, if
 * the draft has a preview link. `now` is the writer's clock; persisted draft
 * stamps order edits even when that clock stops or moves backwards.
 */
export let modifying = <T>(
  raw: Objects,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
  act: (
    draft: Draft,
    app: App,
    attempt: number,
  ) => Promise<{ changes: Change[]; value: T }>,
  tell: Tell,
  asked?: DraftTarget,
  time: Clock = system,
  git?: GitEdit,
): Promise<Modified<T>> =>
  new Promise((done, failed) => {
    let edit: Edit = {
      raw,
      dir,
      space,
      app,
      who,
      act,
      tell,
      asked,
      time,
      git,
      opened: typeof asked != 'function' && opensNew(asked)
        ? openedFor(app, asked)
        : null,
      stored: new Set(),
      rounds: 0,
      done: done as Edit['done'],
      failed,
    }
    let waiting = queued.get(app.eid)
    if (waiting) waiting.push(edit)
    else {
      queued.set(app.eid, [])
      void going(app.eid, [edit])
    }
  })

// An app's rounds, one after another, each taking every write that came while
// the one before it went, until none is left.
let going = async (eid: string, edits: Edit[]) => {
  while (edits.length) {
    // A round that fails before it can tell its writes apart fails them all.
    let again = await round(edits).catch((e) => {
      for (let edit of edits) edit.failed(e)
      return []
    })
    edits = [...again, ...queued.get(eid)!]
    queued.set(eid, [])
  }
  queued.delete(eid)
}

// One round of an app's writes: the app's drafts and its newest write read
// once, then each draft's writes landed together. Answers the writes to go
// round again.
let round = async (edits: Edit[]): Promise<Edit[]> => {
  let [{ dir, space, app }] = edits
  let more = (e: Edit) => {
    if (++e.rounds < ROUNDS) return [e]
    e.failed(
      refuse('conflict', `app ${e.app.slug} changed during edit; retry`),
    )
    return []
  }
  // The app's drafts and its newest write, which names the draft a writer
  // with none of its own opens: read in one turn, they answer from one
  // state, so a draft another write of its opened is either seen or opened
  // on the same head, and the two race for one eid. Only a release that
  // took the draft this write goes into holds it; the guard on the app's
  // fence sends round a write a release began under. The app's row reads
  // in the same turn, so `waiting` answers from it without a trip.
  let [standing, rows, head] = await Promise.all([
    latest(dir, space, app),
    dir.drafts(app),
    dir.newestWrite(app),
  ])
  let drafts = await marked(dir, standing, withLegacy(standing, rows))
  // Each write's draft: the one it names or holds, else the one it opens,
  // named as `landing` names it.
  let aimed = (await Promise.all(edits.map(async (e, i) => {
    try {
      let into = await selecting(dir, standing, drafts, e.who, e.asked)
      let id = into?.eid ?? freshEid(standing, e, head)
      // A write that carries its own commit goes alone.
      let by = e.git ? `git ${i}` : JSON.stringify(vouched(e.who))
      return [{ e, into, key: `${id}|${by}` }]
    } catch (err) {
      e.failed(err)
      return []
    }
  }))).flat()
  let groups = groupBy(aimed, (a) => a.key).values()
  return (await Promise.all(
    [...groups].map((group) =>
      landing(standing, drafts, head, group[0].into, group.map((a) => a.e))
        .then((again) => again.flatMap(more))
    ),
  )).flat()
}

// The eid of the draft a write with none opens: the one it asked to open,
// else the writer's own, named for the writer and the app's newest write, so
// two first writes of one conversation at once race for one eid and the
// second lands in the draft the first opened.
let freshEid = (app: App, e: Edit, head: string | null) => {
  let via = e.who.agent && e.who.via ? e.who.via : null
  return e.opened ?? derivedEid(
    `app_draft|${app.eid}|${via ?? e.who.person ?? ''}|${head ?? ''}`,
  )
}

// Writes into one draft by one writer, landed as one commit. Answers those to
// go round again: all of them where the draft moved under them, and any that
// changes a path one before it in the round changed.
let landing = async (
  standing: App,
  drafts: AppDraft[],
  head: string | null,
  into: AppDraft | null,
  edits: Edit[],
): Promise<Edit[]> => {
  let [{ raw, dir, space, who, time, git, tell }] = edits
  let row = standing
  // Those not yet answered, and those whose changes the commit carries.
  let pending = new Set(edits)
  let taken: Edit[] = []
  try {
    row = await waiting(
      dir,
      space,
      row,
      who,
      into?.eid ?? null,
      undefined,
      time,
    )
    // A release completed while waiting. Select again from the open drafts
    // before treating an unchanged write as a success.
    if (row.version != standing.version) return [...pending]
    let draft = await drafting(raw, dir, row, into)
    // Each write decides on the draft as it stands, in the order they came.
    let paths = new Set<string>()
    let decided: {
      e: Edit
      value: unknown
      todo: Change[]
      already: string[]
    }[] = []
    let later: Edit[] = []
    for (let e of edits) {
      let made
      try {
        made = await e.act(draft, row, e.rounds)
      } catch (err) {
        e.failed(err)
        pending.delete(e)
        continue
      }
      // A batch naming one path twice keeps the last, as a person would
      // expect.
      let last = [...new Map(made.changes.map((c) => [c.path, c])).values()]
      if (last.some((c) => paths.has(c.path))) {
        later.push(e)
        continue
      }
      for (let c of last) paths.add(c.path)
      let todo = last.filter((c) =>
        (c.sha ?? null) != (draft.files[c.path] ?? null)
      )
      let already = last.filter((c) => !todo.includes(c)).map((c) => c.path)
      decided.push({ e, value: made.value, todo, already })
    }
    let todo = decided.flatMap((d) => d.todo)
    if (!todo.length && !git?.commit) {
      for (let d of decided) {
        pending.delete(d.e)
        d.e.done({
          value: d.value,
          wrote: [],
          already: d.already,
          draft: into?.eid ?? null,
          drafts,
        })
      }
      return later
    }
    taken = decided.map((d) => d.e)
    // The bytes go to the bucket while the draft's commit is made over them
    // in hand (@yaks/git/app-source `draftCommit`), which publishes nothing naming them
    // before they land.
    let held = new Map(
      decided.flatMap(({ e, todo }) =>
        todo.flatMap((c) =>
          c.bytes && c.sha && !e.stored.has(c.sha)
            ? [[c.sha, { bytes: c.bytes, e }]] as const
            : []
        )
      ),
    )
    let kept = lanes(LANES)([...held], async ([sha, { bytes, e }]) => {
      await raw.put(addressed(sha), bytes)
      e.stored.add(sha)
    })
    kept.catch(() => {})
    let fresh = !into
    let via = who.agent && who.via ? who.via : null
    let d: AppDraft = into ?? {
      eid: freshEid(row, edits[0], head),
      base: row.version,
      by: who.person || null,
      via,
      at: null,
      previewed: null,
      branch: null,
    }
    let id = d.eid
    // A retry has reread the winner. Its rows must sort after that winner
    // even if the clock has not ticked: derived eids are not write order.
    // Advance only from this draft's persisted stamp, never an isolate-wide
    // counter (which would keep pushing unrelated apps into the future).
    let lastAt = draft.rows.reduce((last, w) => {
      let at = Date.parse(w.at ?? '')
      return Number.isFinite(at) ? Math.max(last, at) : last
    }, -Infinity)
    let at = new Date(Math.max(time.now(), lastAt + 1)).toISOString()
    if (fresh || d.legacy) {
      d = {
        ...d,
        at: d.at ??
          (newest(draft.rows).at(-1)?.at ?? at),
      }
    }
    // Each row is named for the row it supersedes, so two writers who read
    // the same state of a path race for one eid: the first lands, and the
    // guard sends the other round to write over it.
    let heads = new Map<string, string>()
    for (let w of newest(draft.rows)) {
      if (!heads.has(w.path)) heads.set(w.path, w.eid)
    }
    let pointer = unpointed(d)
    let openingRow = opening(row, d, fresh)
    let [, commit] = await Promise.all([
      kept,
      git?.commit ? { sha: git.commit } : dir.git && draftCommit(
        dir.git,
        id,
        applied(draft.files, todo),
        at,
        d.commit ?? row.commit ?? null,
        draft.committed ?? draft.files,
        { held: new Map([...held].map(([sha, h]) => [sha, h.bytes])), kept },
      ),
    ])
    await dir.stamp({
      entities: [
        ...git?.ref ? [git.ref] : [],
        {
          entity: { eid: row.eid },
          ...pointer.app ? { app: pointer.app } : {},
          $was: {
            app: {
              fence: token(row.fence ?? null),
              source: token(row.source ?? null),
              version: token(row.version ?? null),
              ...pointer.was,
            },
          },
        },
        commit
          ? {
            ...openingRow,
            app_draft: { ...openingRow.app_draft, commit: commit.sha },
            $was: {
              app_draft: {
                ...openingRow.$was.app_draft,
                commit: token(d.commit ?? null),
              },
            },
          }
          : openingRow,
        ...todo.map((c) => ({
          entity: {
            eid: derivedEid(
              `written|${row.eid}|${id}|${c.path}|${heads.get(c.path) ?? ''}`,
            ),
          },
          $was: { written: { path: token(null) } },
          written: {
            app: row.eid,
            draft: id,
            ...commit ? { commit: commit.sha } : {},
            path: c.path,
            ...c.sha ? { sha: c.sha } : {},
            ...draft.files[c.path] ? { was: draft.files[c.path] } : {},
            ...c.size != null ? { size: c.size } : {},
            at,
            by: who.person || null,
          },
        })),
      ],
    }, vouched(who))
    await tell({
      app: row.eid,
      link: linkFor(row, d),
      draft: id,
      branch: d.previewed || (!d.by && row.followed) ? d.branch : null,
      files: todo.map((c) => ({ path: c.path, sha: c.sha ?? null })),
      at,
    }, draft)
    let open = [
      ...drafts.filter((o) => o.eid != id),
      // Written just now, so no release has left it behind.
      {
        ...d,
        ...commit ? { commit: commit.sha } : {},
        legacy: undefined,
        behind: undefined,
      },
    ]
    for (let x of decided) {
      pending.delete(x.e)
      x.e.done({
        value: x.value,
        wrote: x.todo.map((c) => c.path),
        already: x.already,
        draft: id,
        drafts: open,
      })
    }
    return later
  } catch (e) {
    if (e instanceof Stale && e.eid != git?.ref?.entity.eid) {
      return [...pending]
    }
    // A fault before the writes were decided is every one's; after, only
    // those the commit carried.
    let hit = taken.length ? taken : [...pending]
    for (let edit of hit) edit.failed(e)
    return [...pending].filter((x) => !hit.includes(x))
  }
}

/** A draft closed unreleased (app_files op: discard): its row gone, or
 * for the one `app.draft` names, that pointer. What it wrote stays in each
 * path's history, as a released draft's does. Its preview links go with it:
 * left standing, they would show the live app. */
export let discarded = async (
  dir: Directory,
  app: App,
  d: AppDraft,
  who: Who,
): Promise<Bundle[]> => {
  if (app.fence && holds(app.fence, d.eid)) {
    throw refuse(
      'conflict',
      'This draft is being released. Try again when the release finishes.',
    )
  }
  let links = await dir.previewLinks(d.eid)
  return await dir.stamp({
    entities: [
      ...links.map((l) => ({
        entity: { eid: l.eid },
        $delete: true as const,
      })),
      {
        entity: { eid: app.eid },
        ...d.legacy ? { app: { draft: null } } : {},
        $was: {
          app: {
            fence: token(app.fence),
            version: token(app.version),
            source: token(app.source),
            ...d.legacy ? { draft: token(d.eid) } : {},
          },
        },
      },
      ...d.legacy ? [] : [{
        entity: { eid: d.eid },
        $delete: true as const,
        $was: { app_draft: { branch: token(d.branch) } },
      }],
      ...retiringCommits([d.commit], app.eid),
    ],
  }, vouched(who))
}

/** A delete sent again is already done if this draft records its deletion,
 * or if a competing writer deleted it while the caller retried. */
export let deleting = (
  draft: Draft,
  path: string,
  attempt = 0,
): { changes: Change[]; value: boolean } => {
  if (path in draft.files) return { changes: [{ path }], value: true }
  if (attempt || draft.rows.some((w) => w.path == path && !w.sha)) {
    return { changes: [], value: false }
  }
  throw refuse('missing', noFile(path, own(Object.keys(draft.files))))
}

/** The sha a restore selects: an explicit sha the path held, its value at a
 * moment, or the most recent value different from what stands now. The
 * caller supplies the door's parsed time and words its own missing answer. */
export let restoring = (
  rows: Written[],
  now: string | null,
  asked: { sha?: string; at?: number } = {},
): { then: string | null | undefined; want: string | null | undefined } => {
  let gone = replaced(rows)
  let then = asked.at != null ? heldAt(rows, asked.at) : undefined
  let want = asked.sha != null
    ? [...gone.map((w) => w.sha), ...rows.map((w) => w.sha)]
      .find((sha) => sha == asked.sha)
    : asked.at != null
    ? then
    : gone.find((w) => w.sha != now)?.sha
  return { then, want }
}

/** Resolve a retained file through the commit that wrote it. Older history
 * can still name the bytes directly, including the original value of a path. */
export let keptFile = async (
  git: GitLoan | undefined,
  rows: Written[],
  path: string,
  sha: string,
): Promise<string> => {
  let object = rows.find((row) =>
    row.path == path && row.sha == sha && row.commit
  )
  if (!object?.commit) return sha
  let files = await atCommit(git, object.commit)
  if (!files[path]) throw new Error(`git: ${object.commit} has no ${path}`)
  return files[path]
}

/**
 * What "go back" undoes in an app: its newest write that still stands, as the
 * changes putting each path it wrote back to the sha it replaced (none where
 * it made the file), and when it was. The rows of one write share its stamp
 * (`modifying`). A write that exactly reverses the standing write before it
 * undid that write, so the two cancel and going back again steps further back
 * rather than putting the undone write back. Undefined where none stands.
 */
export let goingBack = (
  rows: Written[],
): { at: string | null; changes: Change[] } | undefined => {
  let writes = groupBy(
    newest(rows).reverse(),
    (w) => w.at ? `${w.draft}|${w.at}` : w.eid,
  ).values()
  let standing: Written[][] = []
  for (let write of writes) {
    let top = standing.at(-1)
    let undoes = top?.length == write.length &&
      write.every((w) =>
        top.some((t) => t.path == w.path && t.sha == w.was && t.was == w.sha)
      )
    if (undoes) standing.pop()
    else standing.push(write)
  }
  let last = standing.at(-1)
  return last && {
    at: last[0].at,
    changes: last.map((w): Change =>
      w.was
        ? {
          path: w.path,
          sha: w.was,
          size: rows.find((r) => r.sha == w.was)?.size ?? null,
        }
        : { path: w.path }
    ),
  }
}

/** What one path has held, newest first: every write to it the app keeps. */
export let history = async (
  dir: Directory,
  app: App,
  path: string,
): Promise<Written[]> =>
  newest((await dir.written(app)).filter((row) => row.path == path))

/** Whether any of these files holds bytes someone outside the space left
 * there (`ours` says who is inside). Bytes a copy's publisher released at a
 * path (`theirs`, the files of each of their releases) are theirs, whoever's
 * install or update copied them in. Any other file is the words of every
 * kept write that left its sha at its path, and where none did (a file older
 * than the rows) the space's own unless the app came from elsewhere
 * (`copied`). */
/// strangers({ a: 's' }, [{ path: 'a', sha: 's', by: 'm' }], (by) => by == 'm', true) -> false
/// strangers({ a: 's' }, [{ path: 'a', sha: 's', by: 'x' }], (by) => by == 'm', false) -> true
/// strangers({ a: 's' }, [{ path: 'a', sha: 's', by: 'm' }], (by) => by == 'm', true, [{ a: 's' }]) -> true
/// strangers({ a: 's' }, [], () => true, true) -> true
export let strangers = (
  files: Files,
  rows: Pick<Written, 'path' | 'sha' | 'by'>[],
  ours: (by: string) => boolean,
  copied: boolean,
  theirs: Files[] = [],
): boolean =>
  Object.entries(files).some(([path, sha]) => {
    if (theirs.some((f) => f[path] == sha)) return true
    let left = rows.filter((w) => w.path == path && w.sha == sha)
    return left.length ? left.some((w) => !w.by || !ours(w.by)) : copied
  })

/** What says whose words an app's files are: who reads, and what the
 * directory holds about the app. */
export type Provenance = {
  person: string
  /** the reader is the platform's admin */
  administrative?: boolean
  /** the space's members */
  members: string[]
  /** the kept writes of the app's files */
  rows: Pick<Written, 'path' | 'sha' | 'by'>[]
  /** when the app was given here from another space, if it was */
  given?: string | null
  /** the space the app is in */
  space: string
  /** the app this one is an installed copy of: its space, and its releases */
  source?: { space: string; releases: { files: Files; at: string }[] } | null
}

/** Whether a read of `files`, with the release words `said`, answers words
 * from outside the space: bytes another space's publisher released, a file no
 * member wrote (`strangers`), a copy's release words or a given app's from
 * before it came, and anything the admin reads where they hold no seat. */
export let fromOutside = (
  of: Provenance,
  files: Files,
  said: { at: string }[] = [],
): boolean => {
  let ours = new Set([...of.members, of.person])
  let { given, source } = of
  // A copy of the space's own app is its own.
  let theirs = source && source.space != of.space ? source.releases : []
  return (!!of.administrative && !of.members.includes(of.person)) ||
    strangers(
      files,
      of.rows,
      (by) => ours.has(by),
      theirs.length > 0 || !!given,
      theirs.map((v) => v.files),
    ) ||
    said.some((v) => theirs.length > 0 || !!given && v.at <= given)
}

/** What each write to a path took away, newest first, from its history
 * newest first: the bytes it replaced, until when and by whom. A write that
 * put a file where there was none took nothing. */
export let replaced = (
  rows: Written[],
): { sha: string; at: string | null; by: string | null }[] =>
  rows.flatMap((w) => w.was ? [{ sha: w.was, at: w.at, by: w.by }] : [])

/** What a path held at a moment, from its history newest first: what the
 * first write after it took away, null where it took nothing because there
 * was no file. Undefined where nothing has been written since, so the path
 * already holds what it held then. */
export let heldAt = (rows: Written[], at: number): string | null | undefined =>
  rows.filter((w) => w.at != null && Date.parse(w.at) > at).at(-1)?.was

/** The moment a caller asked for, or the refusal that says how to write one. */
export let when = (said: string): Date => {
  let at = new Date(said)
  if (isNaN(at.getTime())) {
    throw refuse(
      'arguments',
      `at: ${said} is not a time — write it as 2026-09-06T14:20:00Z`,
    )
  }
  return at
}

/** Which of one path's rows, newest first, the history keeps at `now`: the
 * newest {@link KEEP}, every one inside {@link AGE}, and every one of a
 * draft still open, which is not history yet. */
export let kept = (
  rows: Written[],
  now: number,
  open: ReadonlySet<string> = new Set(),
): Written[] =>
  rows.filter((row, i) =>
    i < KEEP || (row.at != null && now - Date.parse(row.at) <= AGE) ||
    (!!row.draft && open.has(row.draft))
  )

/**
 * Find stored files nothing names any more and retire them on the daily
 * sweep (erase.ts `collected`). @yaks/blob/retirement keeps their keys in
 * recoverable trash with no age-based purge.
 *
 * Mark and sweep, not reference counts (D-34942). The live set is recomputed
 * from the referrers on every run: a count kept beside each write and delete
 * drifts the first time a batch dies halfway, while a sweep that reads the
 * referrers heals whatever the last one got wrong. Two things name a blob:
 * a deploy (its manifest, and its release's index, which alone names what
 * the release compiled: @yaks/platform/versions `BUILT`) and a written row
 * the history keeps. The rows it no longer keeps go first, in the same pass,
 * since what a blob is still named by is exactly what that trim decides.
 *
 * The key space is the whole bucket's, so the mark set is too: an object one
 * app stopped naming may be the very file another app serves. The caller
 * hands every app still standing (including trash and the platform's own
 * space), and the sweep marks from all of them
 * before it retires anything. Retired bytes remain recoverable until a person
 * chooses to purge them.
 *
 * {@link GRACE} is the other half of "only what nothing names": a write puts
 * its bytes before the row that names them, so an object minutes old may be
 * named by a row still in flight; anything younger than a day is left alone.
 *
 * An upload's bytes live under the app's own `blobs/` prefix, which this
 * sweep does not list. A staged stream a day old is retired too.
 */
export let pruned = async (
  dir: Directory,
  blobs: Objects,
  apps: Pinner[],
  now: number,
  retire: (keys: string[]) => Promise<void>,
): Promise<number> => {
  let named = new Set<string>()
  let unindexed: string[] = []
  // The most one app's marking held at once, said beside the sweep's own
  // line: what an isolate reset in the middle of it (bug 9a482a0c) is
  // measured against.
  let most = { app: '', deploys: 0, files: 0, marks: 0 }
  for (let { prefix, app } of apps) {
    // Each app's referrers on their own, so what the sweep reads is each
    // app's rows once. What lands after is younger than GRACE, which keeps
    // its bytes whatever these say.
    let pins = await dir.pins(app)
    let root = prefix.split('/')[0]
    let stage = releasesPrefix({ store: root }, app)
    let sources = new Set(
      [app.source, ...pins.sources]
        .filter((source): source is string =>
          typeof source == 'string' && !!source
        )
        .map((source) => root + source.slice(source.indexOf('/'))),
    )
    let erased = false
    let indexes = new Set([...sources].map((source) => source + META))
    await lanes(LANES)([...sources], async (source) => {
      let files = await atRelease(blobs, source, { keep: false })
      if (!files) {
        // The census predates these reads. An erase removes bytes before
        // its directory row, and may have finished while the sweep yielded.
        if (!await dir.appAt(app.eid)) {
          erased = true
          return
        }
        throw new Error(`release ${source} has no index`)
      }
      for (let { sha, asset } of Object.values(files)) {
        named.add(sha)
        if (asset) {
          named.add(asset.sha)
          indexes.add(assetKey(stage, asset.path, asset.sha))
        }
      }
    })
    if (erased) continue
    // Unreferenced release indexes and asset pointers can retire after a day.
    unindexed.push(
      ...await uploadedKeys(
        blobs,
        stage,
        (key, landed) => !indexes.has(key) && now - landed >= GRACE,
      ),
    )
    let paths = new Map<string, Written[]>()
    let marks = await dir.marks(app)
    let files = pins.shas.size
    // Said as each new most is reached, so a run the isolate is reset in the
    // middle of still names the app it was holding.
    if (files + marks.length > most.files + most.marks) {
      most = {
        app: app.eid,
        deploys: pins.deploys,
        files,
        marks: marks.length,
      }
      console.log(
        `yak-trash: app ${app.eid} holds ${most.deploys} deploys naming ` +
          `${files} distinct files and ${marks.length} written rows; ` +
          `${named.size} shas marked so far`,
      )
    }
    for (let row of marks) {
      let held = paths.get(row.path)
      if (held) held.push(row)
      else paths.set(row.path, [row])
    }
    let gone: Written[] = []
    let open = new Set(withLegacy(app, pins.drafts).map((d) => d.eid))
    for (let rows of paths.values()) {
      let all = newest(rows)
      let keep = new Set(kept(all, now, open))
      for (let row of all) {
        if (!keep.has(row)) gone.push(row)
        else for (let sha of [row.sha, row.was]) if (sha) named.add(sha)
      }
    }
    for (let at = 0; at < gone.length; at += 200) {
      let some = gone.slice(at, at + 200)
      await dir.stamp({
        entities: [
          ...some.map(({ eid }) => ({
            entity: { eid },
            $delete: true as const,
          })),
          ...retiringCommits(some.map((row) => row.commit), app.eid),
        ],
      })
    }
    // And every version the app can be put back to — all of them, since none
    // is ever buried: the oldest rollback it offers has to have its bytes.
    for (let sha of pins.shas) named.add(sha)
  }
  // Each listing holds only the keys it keeps: every key a bucket has, held
  // at once, was more than the isolate could keep (bug 9a482a0c).
  let unnamed = await uploadedKeys(
    blobs,
    SHA,
    (key, landed) => !named.has(key.slice(SHA.length)) && now - landed >= GRACE,
  )
  // A stream staged until its address was known (@yaks/blob `STAGING`) and
  // still there a day on is one whose process ended before letting it go.
  let dropped = await uploadedKeys(
    blobs,
    STAGING,
    (_key, landed) => now - landed >= GRACE,
  )
  let keys = [...unindexed, ...unnamed, ...dropped]
  console.log(
    `yak-trash: marked ${named.size} shas over ${apps.length} apps; ` +
      `the most one app held: ${most.app} with ${most.deploys} deploys ` +
      `naming ${most.files} files and ${most.marks} written rows`,
  )
  await retire(keys)
  return keys.length
}

/** Every content address an app names: its deploys', its releases' and
 * assets', and what its paths' history keeps. */
export let contentOf = async (
  dir: Directory,
  blobs: Objects,
  prefix: string,
  app: Pinner['app'],
): Promise<string[]> => {
  let pins = await dir.pins(app)
  let root = prefix.split('/')[0]
  let shas = new Set<string>(pins.shas)
  for (let { sha, was } of await dir.marks(app)) {
    for (let one of [sha, was]) if (one) shas.add(one)
  }
  let sources = new Set(
    [app.source, ...pins.sources].filter((s): s is string => !!s)
      .map((s) => root + s.slice(s.indexOf('/'))),
  )
  await lanes(LANES)([...sources], async (source) => {
    let files = await atRelease(blobs, source, { keep: false })
    for (let { sha, asset } of Object.values(files ?? {})) {
      shas.add(sha)
      if (asset) shas.add(asset.sha)
    }
  })
  return [...shas].map((sha) => SHA + sha)
}

// The keys under `prefix` that `keep` holds, as the bucket lists them. Asking
// for only those keeps a sweep of a few keys under a large prefix from holding
// the rest (bug 9a482a0c). An `Objects` may answer keys it was not asked to
// skip, so each key it gives back is checked here as well.
let uploadedKeys = async (
  blobs: Objects,
  prefix: string,
  keep: (key: string, landed: number) => boolean,
): Promise<string[]> =>
  Object.entries(await blobs.uploaded(prefix, keep))
    .filter(([key, landed]) => keep(key, landed))
    .map(([key]) => key)
