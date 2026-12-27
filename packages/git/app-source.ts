// An app's source as Git objects in a shared object store. A directory graph
// keeps the app and space refs, the release rows and the links between them;
// a bucket keeps the bytes by their content address. The host lends the way to
// both, and its own names ({@link GitLoan}).
import type { Blobs as Bytes, Objects, Opened } from '@yaks/blob'
import { pins } from '@yaks/blob/pin'
import { groupBy, lanes, same } from '@yaks/fp'
import type { Bundle, Eid } from '@yaks/graph/bundle'
import { identityEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { Stale } from '@yaks/graph/errors'
import { type Line, line, stringify, whole } from '@yaks/query'
import { directoryPages } from '@yaks/query/paged'
import {
  type Carried,
  eraseAppHistory,
  pruneHistory,
  revivedHistory,
} from './app-history.ts'
import {
  buildCommit,
  type Child,
  commitParts,
  type CommitTree,
  commitTree,
  commitTrees,
  DIR,
  index,
  type InHand,
  type Kind,
  listTrees,
  MAIN,
  moved,
  names,
  objects as objectReader,
  type Oids,
  prepareCommit,
  preparing,
  refAt as branchAt,
  refMoved,
  type Released,
  type Releases,
  type Repo,
  storedManifests,
  type StoredPacks,
  storedPacks,
  treesRead,
  type Writes,
} from './mod.ts'

/** What a host that keeps app source lends: the object store its commits are
 * written to, the bytes they name, and its own names. */
export type GitStorage = {
  /** the Git object store */
  store: () => Writes
  /** erase the object store's saved copies of rows deleted from it */
  purge: (eids: string[]) => Promise<void>
  /** the bytes by key, as files and bodies are read */
  blobs: () => Objects
  /** the same bytes, for the manifest index and clone packs */
  raw: () => Objects
}

export type GitLoan = GitStorage & {
  /** one object per object store: what a process remembers is kept by it */
  memory: object
  /** a space's web origin by its slug, which its clone URLs are under */
  origin: (space: string) => string
  /** who the host signs a commit as */
  committer: { name: string; email: string }
  /** the domain an actor's pseudonymous address is under: a history is public,
   * so nobody's own address goes into one */
  pseudonym: string
  /** what a commit's author is called, from their row */
  called: (row: Bundle, titled: (row: Bundle) => string) => string
  /** the paths of a release that are the app's source */
  own: (paths: string[]) => string[]
  /** a release's message from its files, where its deployer wrote none */
  note: (
    before: Record<string, string> | null,
    after: Record<string, string>,
  ) => string
  /** report a failure no caller is waiting on */
  report: (error: unknown, tags: Record<string, string>) => void
  /** run work after the answer is sent */
  later: (work: () => Promise<void>) => void
}

/** A space as its history is written: its eid, the slug its address carries
 * and the handle its pack is kept under. */
export type SpaceRef = { eid: Eid; slug: string; store: string }

let lent = <T extends GitStorage>(loan: T | undefined): T => {
  if (!loan) throw new Error('app Git storage is unavailable')
  return loan
}

/**
 * Where a body we minted is kept — a tree's or a commit's — in its own key
 * space, two segments deep so no app file key (`<space>/<app>/<path>`) can
 * reach it.
 *
 * Not the app pins' `sha/` (@yaks/blob/pin, D-34942), and for one reason: that
 * key space is swept against what the apps name, and a tree is nobody's file.
 * A body under it would be deleted the day after it was written. What only an
 * erased app or space reaches is removed by ./app-collect.ts.
 *
 * Some blobs are here too: the bytes an old commit names for a file that was
 * later rewritten in every version (5d5c1682), which no manifest names any
 * more. {@link bodies} reads this space first.
 */
export let BODY = 'git/'
let MANIFEST = BODY + 'manifest-'

/**
 * The directory, as the two calls this module makes of it. An effect has the
 * transaction its own batch committed against; a sweep has the store's door.
 * One seam, so minting is the same code from either.
 */
export type Held = {
  read: (line: Line) => Promise<Bundle[]>
  write: (bundles: Bundle[]) => Promise<Bundle[]>
}

/** Where a release's commits are made: the object store, and the directory's
 * refs beside it. */
export type Recording = { git: GitLoan; refs: Held }

// The same pair said the way @yaks/git asks for a graph. A store answers
// `/query` and `/apply` whoever asks, so an index over a door is the same
// index as one over a graph in this process — which is the whole reason the
// package asks for {@link Writes} and not a `Graph`.
export let writes = (dir: Held): Writes => ({
  // The query came checked (a line, or a tree whose printed text parses back
  // to it), so its text is read whole.
  read: (query) => dir.read(whole(stringify(query))),
  apply: (bundles) => dir.write(bundles),
})

/** Bytes by their sha, looked for first where an object of `type` is kept. */
export type Bodies = {
  has: (sha: string) => Promise<boolean>
  get: (sha: string, type?: Kind) => Promise<Uint8Array | undefined>
  open: (sha: string, type?: Kind) => Promise<Opened | null>
  put: (sha: string, bytes: Uint8Array) => Promise<void>
}

/**
 * Bytes by their sha, in @yaks/blob's terms — every body a git object could
 * ask for, whoever wrote it.
 *
 * Two key spaces, because there are two kinds of body and only one of them is
 * ours. A BLOB's bytes are the app's own file, already pinned by the deploy
 * that named it, so they are read through @yaks/blob's `pins` and never
 * written here. A tree's or a commit's bytes are ours, so they are written to
 * {@link BODY} and read from there first. Serving a pack reads through this
 * same door (@yaks/git `objects`), which is why it is exported.
 */
export let bodies = (blobs: Objects): Bodies => {
  let app = pins(blobs)
  return {
    has: async (sha) => await blobs.has(BODY + sha) || await app.has(sha),
    get: async (sha: string, type?: Kind) =>
      type == 'blob'
        ? await app.get(sha) ?? await blobs.read(BODY + sha) ?? undefined
        : await blobs.read(BODY + sha) ?? await app.get(sha),
    open: async (sha, type?: Kind) =>
      type == null || type == 'blob'
        ? await app.open!(sha) ?? await blobs.open(BODY + sha)
        : await blobs.open(BODY + sha) ?? await app.open!(sha),
    put: (sha, bytes) => blobs.put(BODY + sha, bytes),
  } satisfies Bytes
}

/** A deploy, as everything below reads one. */
export type Deploy = {
  eid: Eid
  app: Eid
  version: number
  files: Record<string, string>
  at: string
  by: Eid | null
  message: string
  commit: string | null
  appCommit: string | null
}

let str = (v: unknown): string => typeof v == 'string' ? v : ''

// A reference property, in either shape a store answers with: the bare eid a
// read inside the transaction gives (the effect's own door), and the `{eid,
// name}` a read over the store's HTTP door gives, which names what it points
// at as it goes (listing.ts). One reader, so minting is the same act from the
// deploy that woke it and from the sweep that missed it.
let id = (v: unknown): string =>
  typeof v == 'string' ? v : str((v as { eid?: unknown } | null)?.eid)

/** A directory row as a deploy, or nothing where it is not one. A manifest
 * that will not parse is a version nothing can restore and therefore nothing
 * can commit (directory.ts `deployOf` reads it the same way). */
let deployOf = (b: Bundle): Deploy | null => {
  let d = b.deploy as Record<string, unknown> | undefined
  let made = b.created as Record<string, unknown> | undefined
  if (!d || !id(d.app)) return null
  try {
    return {
      eid: b.entity.eid,
      app: id(d.app) as Eid,
      version: Number(d.version ?? 0),
      files: JSON.parse(str(d.files) || '{}') as Record<string, string>,
      at: str(made?.at) || new Date(0).toISOString(),
      by: (id(made?.by) || null) as Eid | null,
      message: str(d.message),
      commit: str(d.commit) || null,
      appCommit: str(d.app_commit) || null,
    }
  } catch {
    return null
  }
}

/** Where an app's files are in the bucket, and what its repository is called
 * on the web. Both are addresses — they move when a slug does — which is why
 * they are read at mint time and not kept. */
type Placed = {
  space: Eid
  slug: string
  previous: string
  origin: string
  repo: string
}

let placed = async (
  dir: Held,
  loan: GitLoan,
  app: Eid,
): Promise<Placed | null> => {
  let [row] = await dir.read(line`.entity.eid=${app}`)
  let a = row?.app as Record<string, unknown> | undefined
  if (!a) return null
  let [space] = await dir.read(line`.entity.eid=${id(a.space)}`)
  let s = space?.space as Record<string, unknown> | undefined
  if (!s) return null
  let origin = loan.origin(str(s.slug))
  // Trash releases the public slug. Use a name outside the slug grammar so
  // archived history cannot take the path of an app that claims it next.
  let slug = str(a.slug) || `~${app}`
  return {
    space: space.entity.eid,
    slug,
    previous: str(a.git_slug),
    origin,
    repo: `${origin}/${slug}.git`,
  }
}

type Author = { name: string; email: string; at: string }

/** Who deployed, as a git author, called what the host's pages call them
 * ({@link GitLoan.called}). A deploy nobody signed — a seeded app, a restore —
 * is authored by the host that wrote it. */
let author = async (
  dir: Held,
  loan: GitLoan,
  deploy: Pick<Deploy, 'by' | 'at'>,
): Promise<Author> => {
  let by = deploy.by
  if (!by) return { ...loan.committer, at: deploy.at }
  let [row] = await dir.read(line`.entity.eid=${by}`)
  let titled = (r: Bundle) =>
    str((r.doc as Record<string, unknown> | undefined)?.title) || by
  return {
    name: row ? loan.called(row, titled) : by,
    email: `${by}@${loan.pseudonym}`,
    at: deploy.at,
  }
}

/**
 * Where an app's branch stands: the commit its ref names, or `null` before its
 * first deploy. This is the whole of `ls-refs` on our side, so the serving
 * half reads a branch through this and not by reading the row itself.
 */
export let refAt = (dir: Held, app: Eid, name = MAIN): Promise<string | null> =>
  branchAt(writes(dir), app, name)

let code = (loan: GitLoan, files: Record<string, string>) =>
  Object.fromEntries(
    loan.own(Object.keys(files)).map((path) => [path, files[path]]),
  )

/** The object store and bytes a host lends, refused where it lends none. */
export let objectsOf = (
  loan: GitStorage | undefined,
): { objects: Writes; bytes: Bodies } => {
  let { store, blobs } = lent(loan)
  return { objects: store(), bytes: bodies(blobs()) }
}

/** The space handle keeps its current pack at the same key across renames. */
export let spacePacks = (
  loan: GitStorage,
  dir: Held,
  space: { eid: Eid; store: string },
  from: ReturnType<typeof objectReader> = objectReader(
    loan.store(),
    bodies(loan.blobs()),
  ),
): StoredPacks =>
  storedPacks(
    from,
    loan.raw(),
    space.store + '/.git/pack',
    () => refAt(dir, space.eid),
  )

/** Which of these files' bytes, by SHA-256, the history of any of `spaces`
 * still reaches: what a clone of one would ask for, whether or not an app
 * names it now. */
export let heldInGit = async (
  loan: GitStorage,
  dir: Held,
  spaces: { eid: Eid; store: string }[],
  shas: string[],
): Promise<Set<string>> => {
  let git = loan.store()
  let of = new Map<string, string>()
  for (let at = 0; at < shas.length; at += 100) {
    let rows = await git.read(
      line`.gitobj.type=blob&.blob.sha=${shas.slice(at, at + 100)}`,
    )
    for (let row of rows) {
      of.set(row.entity.eid, str((row.blob as Record<string, unknown>)?.sha))
    }
  }
  let out = new Set<string>()
  await lanes(4)(spaces, async (space) => {
    for (let oid of await spacePacks(loan, dir, space).holds([...of.keys()])) {
      out.add(of.get(oid)!)
    }
  })
  return out
}

/** Rebuild a space's clone pack at its new tip. */
export let refreshSpacePack = (
  loan: GitLoan,
  dir: Held,
  space: { eid: Eid; store: string },
  tip: string,
): Promise<void> => spacePacks(loan, dir, space).refresh(tip)

/** Erase an app with its paths removed from the space's history first. */
export let eraseAppGit = <T>(
  loan: (GitStorage & Pick<GitLoan, 'origin'>) | undefined,
  dir: Held,
  space: SpaceRef,
  app: Eid,
  erase: (guard?: Bundle) => Promise<T>,
): Promise<T> => {
  if (!loan) return erase()
  return eraseAppHistory(
    { ...objectsOf(loan), refs: writes(dir) },
    space.eid,
    app,
    repository(`${loan.origin(space.slug)}/.git`),
    spacePacks(loan, dir, space),
    erase,
  )
}

/** A space's history without the paths no standing app holds, its clone pack
 * rebuilt, and its ref marked so the walk is made once. */
export let pruneGit = (
  loan: GitLoan,
  dir: Held,
  space: SpaceRef,
  lost?: (pass: number) => void,
): Promise<{ paths: number; snapshots: number }> =>
  pruneHistory(
    { ...objectsOf(loan), refs: writes(dir) },
    space.eid,
    repository(`${loan.origin(space.slug)}/.git`),
    spacePacks(loan, dir, space),
    lost,
  )

/** Why a space push would bring back history an erasure removed, if it
 * would. */
export let revivedGit = (
  loan: GitLoan,
  dir: Held,
  space: SpaceRef,
  carried: Carried,
): Promise<string | undefined> =>
  revivedHistory(
    { ...objectsOf(loan), refs: writes(dir) },
    space.eid,
    carried,
  )

type Manifest = { files: Record<string, string>; root?: CommitTree }
// Immutable things by their content address, the last few dozen of each
// object store: what a process just made is what its next release starts from.
let recent = <T>() => {
  let by = new WeakMap<object, Map<string, T>>()
  return {
    get: (loan: GitLoan | undefined, sha: string): T | undefined =>
      loan && by.get(loan.memory)?.get(sha),
    set: (loan: GitLoan, sha: string, value: T) => {
      let kept = by.get(loan.memory) ?? new Map()
      by.set(loan.memory, kept)
      kept.set(sha, value)
      if (kept.size > 32) kept.delete(kept.keys().next().value!)
    },
  }
}

let manifests = recent<Manifest>()

let recalled = manifests.get

let manifestStore = (loan: GitLoan | undefined) =>
  loan && storedManifests(loan.raw(), MANIFEST)

// The commit is already stored. Keeping its manifest is independent of
// moving the ref, and only the Git tree is needed to rebuild the index.
// With its root, a commit made on it later in another isolate names its
// parent from the index rather than from the object graph (T-5250).
let keepManifest = (
  loan: GitLoan,
  sha: string,
  files: Record<string, string>,
  root?: CommitTree,
) => {
  let stored = manifestStore(loan)!
  loan.later(async () => {
    await Promise.all([
      stored.put(sha, files),
      root && stored.putRoot(root),
    ]).catch((e) => loan.report(e, { request: 'keep Git manifest' }))
  })
}

// A commit's root as the index keeps it; none where it keeps none, or where
// it could not be read, which the parent's ids are then asked for instead.
let keptRoot = (loan: GitLoan | undefined, commit: string) =>
  manifestStore(loan)?.root(commit).catch((e) => {
    loan!.report(e, { request: 'read Git commit root' })
    return undefined
  })

// Keep only path and hash metadata for recently used immutable snapshots.
let remember = (
  loan: GitLoan,
  sha: string,
  files: Record<string, string>,
  root?: CommitTree,
) => {
  if (Object.keys(files).length <= 2_000) {
    manifests.set(loan, sha, { files, root })
  }
  return files
}

let remembered = (
  loan: GitLoan,
  root: CommitTree,
  files: Record<string, string>,
) => {
  remember(loan, root.commit.oid, files, root)
  remember(loan, root.tree.oid, files)
  keepManifest(loan, root.commit.oid, files, root)
}

// The trees this isolate has read: a tree is its content, so listing one
// again reads none it read before.
let seen = treesRead()

let parentAt = (loan: GitLoan | undefined, parent: string | null) =>
  parent ? recalled(loan, parent)?.root ?? parent : null

/** Read a version's source from its Git tree. */
export let atTree = async (
  loan: GitLoan | undefined,
  tree: string,
): Promise<Record<string, string>> => (await atTrees(loan, [tree])).get(tree)!

/** Read several versions' sources from their Git trees, walking the trees
 * not held together so what they share is read once. */
export let atTrees = async (
  loan: GitLoan | undefined,
  trees: string[],
): Promise<Map<string, Record<string, string>>> => {
  let out = new Map<string, Record<string, string>>()
  let walk = []
  for (let tree of new Set(trees)) {
    let held = recalled(loan, tree)?.files
    if (held) out.set(tree, held)
    else walk.push(tree)
  }
  if (!walk.length) return out
  let { objects, bytes } = objectsOf(loan)
  for (
    let [tree, files] of await listTrees(objects, bytes, walk, undefined, seen)
  ) {
    out.set(tree, remember(loan!, tree, files))
  }
  return out
}

/** Read commit manifests together so shared directories and blob addresses
 * are read once even when neither commit is in this isolate's cache. */
export let atCommits = async (
  loan: GitLoan | undefined,
  commits: string[],
): Promise<Map<string, Record<string, string>>> => {
  let out = new Map<string, Record<string, string>>()
  let miss = []
  for (let commit of new Set(commits)) {
    let held = recalled(loan, commit)?.files
    if (held) out.set(commit, held)
    else miss.push(commit)
  }
  if (!miss.length) return out
  let stored = manifestStore(loan)
  let cold = (await Promise.all(miss.map(async (commit) => {
    let [files, root] = await Promise.all([
      stored?.read(commit).catch((e) => {
        loan!.report(e, { request: 'read Git manifest' })
        return undefined
      }),
      keptRoot(loan, commit),
    ])
    if (files) out.set(commit, remember(loan!, commit, files, root))
    else return commit
  }))).filter((commit) => commit != undefined)
  if (!cold.length) return out
  let { objects, bytes } = objectsOf(loan)
  let roots = await commitTrees(objects, bytes, cold)
  let files = await atTrees(loan, [...roots.values()])
  for (let [commit, root] of roots) {
    let manifest = files.get(root)!
    out.set(commit, remember(loan!, commit, manifest))
    keepManifest(loan!, commit, manifest)
  }
  return out
}

export let atCommit = async (
  loan: GitLoan | undefined,
  commit: string,
): Promise<Record<string, string>> =>
  (await atCommits(loan, [commit])).get(commit)!

/** A commit's manifest as the index keeps it, none where it keeps none: never
 * a walk. Read before the caller knows its other commits, so the
 * {@link atCommits} after it finds this one held. */
export let keptManifest = async (
  loan: GitLoan | undefined,
  commit: string,
): Promise<Record<string, string> | undefined> => {
  let held = recalled(loan, commit)?.files
  if (held) return held
  let [files, root] = await Promise.all([
    manifestStore(loan)?.read(commit),
    keptRoot(loan, commit),
  ])
  return files && remember(loan!, commit, files, root)
}

/** Keep the manifest of every commit an app serves or an open draft names
 * that the index lacks, so no request walks a commit's trees (T-5250). A
 * commit made since the index is kept as it is made (`remembered`); one made
 * before it, or whose keeping was cut off, would otherwise be walked by the
 * first read that finds it cold: a second or more of an Operator's
 * app_files call. Each manifest is stored before this answers. Answers how
 * many it kept. */
export let indexManifests = async (
  loan: GitLoan | undefined,
  dir: Held,
  spent = () => false,
): Promise<number> => {
  let stored = manifestStore(loan)
  if (!stored) return 0
  let [apps, drafts, kept] = await Promise.all([
    directoryPages(dir.read, line`.app&.app.commit&.fields=app.commit`, 256),
    directoryPages(
      dir.read,
      line`.app_draft&.app_draft.commit&.fields=app_draft.commit`,
      256,
    ),
    stored.kept(),
  ])
  let commits = new Set([
    ...apps.map((row) => str((row.app as Record<string, unknown>)?.commit)),
    ...drafts.map((row) =>
      str((row.app_draft as Record<string, unknown>)?.commit)
    ),
  ])
  let missing = [...commits].filter((c) =>
    c && (!kept.manifests.has(c) || !kept.roots.has(c))
  )
  let { objects, bytes } = objectsOf(loan)
  let made = 0
  // One commit at a time in each lane: a commit whose objects are gone is
  // reported and passed, and the trees commits share are read once (`seen`).
  await lanes(4)(missing, async (commit) => {
    if (spent()) return
    try {
      let tree = await commitTree(objects, bytes, commit)
      if (!kept.manifests.has(commit)) {
        await stored.put(commit, await atTree(loan, tree))
      }
      if (!kept.roots.has(commit)) {
        let root = await rootOf(objects, commit, tree)
        if (typeof root != 'string') await stored.putRoot(root)
      }
      made++
    } catch (e) {
      loan!.report(e, { request: 'git manifest backfill', commit })
    }
  })
  return made
}

let receivedCommit = async (
  storage: ReturnType<typeof objectsOf>,
  oid: string,
) => {
  let [obj] = await Array.fromAsync(
    objectReader(storage.objects, storage.bytes).read([oid]),
  )
  let { tree, parents } = commitParts(obj.bytes)
  let compat = await names(storage.objects, [oid, tree])
  return {
    commit: { oid, oid256: compat.get(oid)! },
    tree: { oid: tree, oid256: compat.get(tree)! },
    parent: parents[0] ?? null,
  }
}

let descends = async (
  storage: ReturnType<typeof objectsOf>,
  tip: string,
  parent: string | null,
) =>
  !parent || tip == parent ||
  (await receivedCommit(storage, tip)).parent == parent ||
  (await objectReader(storage.objects, storage.bytes).reach([tip])).includes(
    parent,
  )

/** Objects a release prepared, and what to remember once they are stored. */
export type ObjectBatch = {
  git: ReturnType<typeof index>
  published: (() => void)[]
}

/** Publish all objects in a release before its directory rows can move. */
export let objectBatch = async <T>(
  loan: GitLoan | undefined,
  build: (batch: ObjectBatch) => Promise<T>,
): Promise<T> => {
  let published: ObjectBatch['published'] = []
  let result = await preparing(
    objectsOf(loan),
    (git) => build({ git, published }),
  )
  for (let tell of published) tell()
  return result
}

/** Write the objects and return the directory rows for the release's batch. */
export let prepared = async (
  loan: GitLoan | undefined,
  dir: Held,
  deploy: Omit<Deploy, 'commit' | 'appCommit'>,
  parent: string | null,
  previous?: Record<string, string>,
  source?: string,
  exact = false,
  batch?: ObjectBatch,
  parentTree?: string,
): Promise<Split> => {
  let storage = objectsOf(loan)
  let git = loan!
  // The parent's root, from what this process made or from its tree as its
  // release row names it: both its ids in one read of the keys, rather than
  // the commit's row, its body, and then its tree's key one after another.
  let root = parentAt(git, parent)
  let rooted = typeof root == 'string' && parentTree
    ? rootOf(storage.objects, root, parentTree)
    : Promise.resolve(root)
  rooted.catch(() => {})
  // Where the app is placed names only its rows, so its two reads go on
  // while the commit is made, and so does its author's, which only the
  // commit itself waits for.
  let placing = placed(dir, git, deploy.app)
  placing.catch(() => {})
  let writing = author(dir, git, deploy)
  writing.catch(() => {})
  let candidate = source ? await receivedCommit(storage, source) : null
  let files = code(git, deploy.files)
  let received = candidate && (exact ||
      same(files, await atTree(git, candidate.tree.oid)) &&
        await descends(storage, source!, parent))
    ? candidate
    : null
  let build = buildCommit(storage, {
    files,
    author: writing,
    committer: { ...git.committer, at: deploy.at },
    message: deploy.message,
    headers: { 'yak-release': deploy.eid },
    was: previous ? () => code(git, previous) : undefined,
  }, await rooted)
  let { commit, tree } = received ??
    await (batch ? build(batch.git) : preparing(storage, build))
  let at = await placing
  if (!at) throw new Error(`git: cannot locate app ${deploy.app}`)
  let repo = repository(at.repo)
  let firstParent = received ? received.parent : parent
  if (!received) {
    let kept = () => remembered(git, { commit, tree }, files)
    if (batch) batch.published.push(kept)
    else kept()
  }
  return {
    at,
    app: deploy.app,
    release: deploy.eid,
    author: await writing,
    message: deploy.message,
    sha: commit.oid,
    tree,
    repo,
    row: {
      entity: { eid: commit.oid },
      commit: {
        repo: repo.entity.eid,
        message: deploy.message,
        target: deploy.eid,
        tree: tree.oid,
        parent: firstParent,
      },
    },
  }
}

// A commit and its root tree with both their ids, or the commit alone where
// either's SHA-256 id is not kept.
let rootOf = async (
  objects: Pick<Writes, 'read'>,
  commit: string,
  tree: string,
): Promise<CommitTree | string> => {
  let ids = await names(objects, [commit, tree])
  let [commit256, tree256] = [ids.get(commit), ids.get(tree)]
  return commit256 && tree256
    ? {
      commit: { oid: commit, oid256: commit256 },
      tree: { oid: tree, oid256: tree256 },
    }
    : commit
}

/** One app's side of a release: its commit, and the rows naming it. */
export type Split = {
  at: Placed
  app: Eid
  release: Eid
  author: Author
  message: string
  sha: string
  tree: Oids
  repo: Bundle
  row: Bundle & { commit: Record<string, unknown> }
}

/** What a space's next commit is made on: the commit its ref names, and the
 * entries of that commit's root tree and of its `apps` tree. */
export type SpaceBase = {
  parent: Oids | null
  root: Child[]
  apps: Child[]
}

let spaces = recent<SpaceBase>()

/** Read what `space`'s next commit is made on. Nothing in it waits on the
 * release's own app commit, so a release reads it while that commit is made;
 * a commit this process made is remembered, and only its ref is read. */
export let spaceBase = async (
  loan: GitLoan | undefined,
  dir: Held,
  space: Eid,
): Promise<SpaceBase> => {
  let parent = await refAt(dir, space)
  if (!parent) return { parent: null, root: [], apps: [] }
  let held = spaces.get(loan, parent)
  if (held) return held
  let { objects, bytes } = objectsOf(loan)
  let named = async (oid: string): Promise<Oids> => {
    let oid256 = (await names(objects, [oid])).get(oid)
    if (!oid256) throw new Error(`git: missing object ${oid}`)
    return { oid, oid256 }
  }
  let git = index(objects, bytes)
  let [ids, root] = await Promise.all([
    named(parent),
    commitTree(objects, bytes, parent).then(named).then(git.children),
  ])
  let apps = root.find((e) => e.name == 'apps')
  return { parent: ids, root, apps: apps ? await git.children(apps) : [] }
}

/** Prepare the canonical release. A caller publishing several apps supplies
 * all their subtrees together and can attach each version to the one SHA.
 * A caller that began reading the space's `base` already passes it. */
export let spaceCommit = async (
  loan: GitLoan | undefined,
  dir: Held,
  first: Split,
  others: Split[] = [],
  batch?: ObjectBatch,
  base?: Promise<SpaceBase>,
): Promise<{ sha: string; ref: Eid; rows: Bundle[] }> => {
  let { space, origin } = first.at
  let { parent: parentIds, root, apps } = await (base ??
    spaceBase(loan, dir, space))
  let parent = parentIds?.oid ?? null
  let { objects, bytes } = objectsOf(loan)
  let lender = loan!
  let splits = [first, ...others]
  let build = async (git: ReturnType<typeof index>) => {
    let trees = new Map(apps.map((e) => [e.name, e]))
    for (let split of splits) {
      let { slug, previous } = split.at
      if (split.at.space != space) {
        throw new Error('Git commit spans multiple spaces')
      }
      if (previous && previous != slug) {
        let occupants = await dir.read(
          line`.app.space=${space}&.app.slug=${previous}&.app.git_slug=${previous}`,
        )
        if (!occupants.some((row) => row.entity.eid != split.app)) {
          trees.delete(previous)
        }
      }
      trees.set(slug, { name: slug, mode: DIR, ...split.tree })
    }
    let next = [...trees.values()]
    let contents: Child = { name: 'apps', mode: DIR, ...await git.tree(next) }
    let top = [...root.filter((e) => e.name != 'apps'), contents]
    let tree = await git.tree(top)
    let commit = await git.commit({
      tree,
      parents: parentIds ? [parentIds] : [],
      author: first.author,
      committer: { ...lender.committer, at: first.author.at },
      message: first.message,
      headers: { 'yak-release': first.release },
    })
    // The next release in this process is made on this one.
    let kept = () =>
      spaces.set(lender, commit.oid, { parent: commit, root: top, apps: next })
    if (batch) batch.published.push(kept)
    else kept()
    return { commit, tree }
  }
  let { commit, tree } =
    await (batch ? build(batch.git) : preparing({ objects, bytes }, build))
  let repo = repository(`${origin}/.git`)
  let ref = moved(space, MAIN, commit.oid)
  return {
    sha: commit.oid,
    ref: ref.entity.eid,
    rows: [
      repo,
      {
        entity: { eid: commit.oid },
        commit: {
          target: space,
          repo: repo.entity.eid,
          message: first.message,
          tree: tree.oid,
          parent,
        },
      },
      ...splits.flatMap((split) => [
        split.repo,
        { ...split.row, commit: { ...split.row.commit, origin: commit.oid } },
        moved(split.app, MAIN, split.sha),
      ]),
      {
        ...ref,
        // A root we built has only the apps in this release. There is no
        // inherited history for the legacy erasure sweep to inspect.
        ...parent == null ? { history_pruned: {} } : {},
        $was: { ref: { commit: token(parent) } },
      },
    ] satisfies Bundle[],
  }
}

/** Whether a write lost the space's ref to another writer. */
export let spaceMoved: typeof refMoved = refMoved

/** Drafts keep source files in commits without advancing the release ref.
 * The bytes a write sends are `had` in hand, so its commit is made while they
 * are still on their way to the bucket. */
export let draftCommit = async (
  loan: GitLoan | undefined,
  draft: string,
  files: Record<string, string>,
  at: string,
  parent: string | null,
  before: Record<string, string>,
  had?: InHand,
): Promise<{ sha: string }> => {
  let storage = objectsOf(loan)
  let git = loan!
  files = code(git, files)
  let { commit, tree } = await prepareCommit(
    storage,
    {
      files,
      author: { ...git.committer, at },
      committer: { ...git.committer, at },
      message: 'Edit app draft',
      headers: { 'yak-draft': draft },
      was: () => code(git, before),
    },
    parentAt(git, parent),
    had,
  )
  remembered(git, { commit, tree }, files)
  return { sha: commit.oid }
}

/**
 * One deploy as a landing, or `null` where there is nothing to land — no
 * bindings, no app to place it under, or a commit about that deploy already.
 * That last read is what makes running this over a whole history twice cost
 * one pass of reads and no writes.
 */
let landing = async (
  loan: GitLoan | undefined,
  dir: Held,
  deploy: Deploy,
): Promise<Released | null> => {
  if (!loan || deploy.commit) return null
  if ((await dir.read(line`.commit.target=${deploy.eid}`)).length) return null
  let at = await placed(dir, loan, deploy.app)
  if (!at) return null
  let recorded = repository(at.repo)
  // What the deployer wrote of the release is its commit message, whole; a
  // release that said nothing is named by its number.
  let message = `${deploy.message || `deploy ${deploy.version}`}\n`
  let repo: Repo = {
    refs: writes(dir),
    ...objectsOf(loan),
  }
  return {
    repo,
    app: deploy.app,
    files: deploy.files,
    // The manifest the branch's last commit was minted from: the deploy its
    // `commit{target}` row names, so the release reads only what it changed.
    was: async (commit) => {
      let [row] = await dir.read(line`.commit&.entity.eid=${commit}`)
      let target = id((row?.commit as Record<string, unknown>)?.target)
      let [made] = target ? await dir.read(line`.entity.eid=${target}`) : []
      return made ? deployOf(made)?.files ?? null : null
    },
    author: await author(dir, loan, deploy),
    committer: { ...loan.committer, at: deploy.at },
    message,
    // The word the directory gains about a release, written with the moved ref
    // (git.ts): `target` is what the commit is about, so a history joins to the
    // releases people already look at.
    beside: (oids) => [recorded, {
      entity: { eid: oids.oid },
      commit: {
        repo: recorded.entity.eid,
        message,
        target: deploy.eid,
      },
    }],
  }
}

/** A clone address identifies a repository; references carry its derived eid. */
export let repository = (origin: string): Bundle => ({
  entity: { eid: identityEid('repository', [origin]) },
  repository: { origin },
})

/**
 * A directory's releases, as this package's plugin reads them: a `deploy`
 * row is one, and the whole entity is what a landing is read from — a commit's
 * clock and author are the `created` stamp beside the component, not properties
 * of it.
 */
export let releases = (
  loan: GitLoan | undefined,
  dir: Held,
): Releases => ({
  comp: 'deploy',
  of: async (b) => {
    let [row] = await dir.read(line`.entity.eid=${b.entity.eid}`)
    let deploy = row && deployOf(row)
    return deploy ? await landing(loan, dir, deploy) : null
  },
})

/**
 * Import an app's old deploys in order. Every deploy pointer is guarded, so
 * an interrupted or concurrent pass resumes from the commits already kept.
 */
export let importReleases = async (
  loan: GitLoan | undefined,
  dir: Held,
  app: Eid,
  spent = () => false,
): Promise<{ deploys: Deploy[]; made: number; more: boolean }> => {
  let deploys = (await directoryPages(
    dir.read,
    line`.deploy.app=${app}&?created`,
    32,
  ))
    .map(deployOf).filter((d): d is Deploy => !!d)
    .sort((a, b) => a.version - b.version)
  let previous: Deploy | undefined
  let made = 0
  for (let d of deploys) {
    if (!d.commit) {
      if (spent()) return { deploys, made, more: true }
      if (!d.message.trim()) {
        d.message = '[Generated from historical file changes]\n\n' +
          lent(loan).note(previous?.files ?? null, d.files)
      }
      let { split, commit } = await objectBatch(loan, async (batch) => {
        let split = await prepared(
          loan,
          dir,
          d,
          previous?.appCommit ?? null,
          previous?.files,
          undefined,
          false,
          batch,
        )
        return {
          split,
          commit: await spaceCommit(loan, dir, split, [], batch),
        }
      })
      for (;;) {
        try {
          await dir.write([
            ...commit.rows,
            {
              entity: { eid: d.eid },
              deploy: {
                commit: commit.sha,
                app_commit: split.sha,
                tree: split.tree.oid,
              },
              $was: { deploy: { commit: token(null) } },
            },
            {
              entity: { eid: app },
              app: { git_slug: split.at.slug },
              $was: { tombstone: { '': null } },
            },
          ])
          d.commit = commit.sha
          d.appCommit = split.sha
          made++
          break
        } catch (e) {
          if (!(e instanceof Stale)) throw e
          let [won] = await dir.read(line`.entity.eid=${d.eid}`)
          let found = won && deployOf(won)
          if (found?.commit && found.appCommit) {
            d.commit = found.commit
            d.appCommit = found.appCommit
            break
          }
          if (!refMoved(e, commit.ref)) throw e
          commit = await spaceCommit(loan, dir, split)
        }
      }
    }
    previous = d
  }
  return { deploys, made, more: false }
}

let importApp = async (
  loan: GitLoan,
  dir: Held,
  row: Bundle,
  spent: () => boolean,
) => {
  let app = row.entity.eid
  let version = Number((row.app as Record<string, unknown>).version)
  let made = 0
  try {
    let imported = await importReleases(loan, dir, app, spent)
    made = imported.made
    if (imported.more) return made
    let live = imported.deploys.find((d) => d.version == version)
    let newest = imported.deploys.at(-1)
    if (!live?.appCommit || !newest?.appCommit) return made
    await dir.write([{
      entity: { eid: app },
      app: { commit: live.appCommit },
      $was: { app: { version: token(version), commit: token(null) } },
    }, moved(app, MAIN, newest.appCommit)])
  } catch (e) {
    if (!(e instanceof Stale)) {
      loan.report(e, { request: 'git backfill', app })
    }
  }
  return made
}

/** Each pass imports legacy releases and advances their refs, keeping the
 * app's serving commit at the version it last released or selected. */
export let backfilled = async (
  loan: GitLoan | undefined,
  dir: Held,
  spent = () => false,
): Promise<number> => {
  if (!loan) return 0
  let apps = await directoryPages(
    dir.read,
    line`.app&.app.version>0&!app.commit&.fields=app.space,app.version`,
    32,
  )
  let spaces = groupBy(
    apps,
    (row) => id((row.app as Record<string, unknown>).space),
  )
  let made = 0
  // Keep one writer per space ref. Unrelated histories can import together.
  await lanes(4)([...spaces.values()], async (members) => {
    for (let row of members) {
      if (spent()) break
      let added = await importApp(loan, dir, row, spent)
      made += added
    }
  })
  return made
}
