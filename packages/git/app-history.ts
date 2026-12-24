import { groupBy } from '@yaks/fp'
import type { Bundle, Eid } from '@yaks/graph/bundle'
import { mint } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { type Built, line, sub } from '@yaks/query'
import { directoryPages } from '@yaks/query/paged'
import {
  advancing,
  MAIN,
  objects,
  refAt,
  refEid,
  refMoved,
  type Repo,
  rewriteDirectory,
  type Rewrites,
  rewrites,
  type StoredPacks,
} from './mod.ts'

let idOf = (value: unknown): string =>
  typeof value == 'string'
    ? value
    : String((value as { eid?: string } | undefined)?.eid ?? '')

type Release = { app: string; commit: string; tree: string }
type Entry = { name: string; oid: string }
type Snapshot = { oid: string; parents: string[]; entries: Entry[] }
type Placement = { app: string; tree: string }

let one = <T>(items: T[]): T | undefined =>
  items.length == 1 ? items[0] : undefined

let placements = (
  entries: Entry[],
  releases: Release[],
  previous: Map<string, Placement[]>,
  slugs: Map<string, Set<string>>,
) => {
  let trees = groupBy(entries, (entry) => entry.oid)
  let found = new Map<string, string>()
  for (let release of releases) {
    let matches = trees.get(release.tree) ?? []
    let changed = matches.filter(({ name, oid }) =>
      !previous.get(name)?.some(({ tree }) => tree == oid)
    )
    let candidates = changed.length ? changed : matches
    let path = one(candidates) ??
      one(candidates.filter(({ name }) => slugs.get(release.app)?.has(name)))
    if (path) found.set(path.name, release.app)
  }
  return found
}

/** Who holds each path under `apps/`, snapshot by snapshot, across renames,
 * trash and reuse of former slugs. A release establishes ownership, which
 * later snapshots inherit from their parents. The archived name already
 * carries the app's identity. Where merged parents disagree, `prefer`'s claim
 * wins, and a path no release accounts for is `prefer`'s when it held that
 * slug. A snapshot the space never recorded, such as a pushed merge's side
 * branch, holds a path no release accounts for in the name of the app with
 * that slug. A path nobody holds is absent from the answer. */
let owners = (
  { slugs, releases, originals, recorded }: Ledger,
  prefer?: string,
): (snapshot: Snapshot) => Map<string, Placement> => {
  let atCommit = groupBy(releases, (release) => release.commit)
  let treeOwner = new Map([...groupBy(releases, (release) => release.tree)]
    .map((
      [tree, rows],
    ) => [tree, one([...new Set(rows.map((row) => row.app))])]))
  let history = new Map<string, Map<string, Placement>>()
  let holder = (name: string) =>
    [...slugs].find(([, held]) => held.has(name))?.[0]

  return ({ oid, parents, entries }) => {
    let current = new Map<string, Placement>()
    let previous = new Map(entries.map(({ name }) => [
      name,
      parents.flatMap((parent) => {
        let held = history.get(parent)?.get(name)
        return held ? [held] : []
      }),
    ]))
    let original = originals.get(oid) ?? oid
    let placed = placements(
      entries,
      atCommit.get(original) ?? [],
      previous,
      slugs,
    )
    for (let { name, oid: tree } of entries) {
      let former = previous.get(name)!
      let same = former.find((held) => held.tree == tree)
      let app = name.startsWith('~')
        ? name.slice(1)
        : placed.get(name) ?? same?.app ??
          former.find((held) => held.app == prefer)?.app ?? former[0]?.app ??
          treeOwner.get(tree) ??
          (prefer && slugs.get(prefer)?.has(name) ? prefer : undefined) ??
          (recorded.has(original) ? undefined : holder(name))
      if (app) current.set(name, { app, tree })
    }
    history.set(oid, current)
    return current
  }
}

let named = (
  entries: Entry[],
  held: (name: string) => boolean,
) => new Set(entries.map(({ name }) => name).filter(held))

/** The paths of one app, while its release rows still stand. */
let erasedPaths = (erased: string, ledger: Ledger) => {
  let owned = owners(ledger, erased)
  return (snapshot: Snapshot) => {
    let held = owned(snapshot)
    return named(snapshot.entries, (name) => held.get(name)?.app == erased)
  }
}

/** The paths no standing app holds: what an app erased before its history
 * was rewritten with it left behind, its release rows gone with its row. */
let unheldPaths = (ledger: Ledger) => {
  let owned = owners(ledger)
  return (snapshot: Snapshot) => {
    let held = owned(snapshot)
    return named(
      snapshot.entries,
      (name) => !ledger.standing.has(held.get(name)?.app ?? ''),
    )
  }
}

type Ledger = {
  slugs: Map<string, Set<string>>
  releases: Release[]
  originals: Map<string, string>
  recorded: Set<string>
  rows: Set<string>
  standing: Set<string>
}

/** The rows recording that `owner` let go of these commits, written with what
 * let go of them. Without an owner they are due at once (./app-collect.ts). */
export let retiringCommits = (
  commits: (string | null | undefined)[],
  owner?: Eid,
): Bundle[] => {
  let all = [...new Set(commits)].filter((sha): sha is string => !!sha)
  return Array.from({ length: Math.ceil(all.length / 500) }, (_, i) => ({
    entity: { eid: mint() },
    git_retirement: {
      commits: all.slice(i * 500, (i + 1) * 500),
      ...owner ? { owner } : {},
    },
  }))
}

/** What a commit says once all it changed went with an erased app. */
export let ERASED = 'Changed an app since erased\n'

type Read = (query: Built) => Promise<Bundle[]>

/** Every name each app of a space has held, by the app's eid. */
let slugsOf = async (read: Read, space: Eid) => {
  let apps = await directoryPages(
    read,
    // A trashed app can have neither slug. Its space keeps the app
    // component in the projection and its identity in the ledger.
    line`.app.space=${space}&.fields=app.space,app.slug,app.git_slug,former.slug,former.slugs`,
    100,
  )
  return new Map(apps.map((row) => {
    let a = row.app as { slug?: string; git_slug?: string }
    let former = row.former as { slug?: string; slugs?: string } | undefined
    return [
      row.entity.eid,
      new Set([
        a.slug,
        a.git_slug,
        former?.slug,
        ...former?.slugs?.split(' ') ?? [],
      ].filter((slug): slug is string => !!slug)),
    ]
  }))
}

let deployFields =
  line`.deploy.commit&.deploy.tree&.fields=deploy.app,deploy.commit,deploy.tree`

/** What the directory says about a space's history: its apps and their
 * slugs, the releases that placed their paths, the snapshots its releases
 * and pushes recorded, and those rewritten before. An app given to another space keeps its paths here: its releases
 * still name this space's commits. */
let ledgerOf = async (repo: Repo, space: Eid): Promise<Ledger> => {
  let read: Read = async (query) => await repo.refs.read(query)
  let [slugs, deploys, commits, given] = await Promise.all([
    slugsOf(read, space),
    directoryPages(
      read,
      line`.deploy.app.app.space=${space}&${sub(deployFields)}`,
      100,
    ),
    directoryPages(
      read,
      line`.commit.target=${space}&.fields=commit.target,commit.origin`,
      100,
    ),
    directoryPages(
      read,
      line`.app_transfer.from=${space}&.app_transfer_answer&.fields=app_transfer.app`,
      100,
    ),
  ])
  let away = [
    ...new Set(
      given.map((row) => idOf((row.app_transfer as { app?: unknown }).app)),
    ),
  ].filter(Boolean)
  for (let at = 0; at < away.length; at += 100) {
    deploys.push(
      ...await directoryPages(
        read,
        line`.deploy.app=${away.slice(at, at + 100)}&${sub(deployFields)}`,
        100,
      ),
    )
  }
  let releases = deploys.map((row) => {
    let d = row.deploy as { app: unknown; commit: string; tree: string }
    return { app: idOf(d.app), commit: d.commit, tree: d.tree }
  })
  let originals = new Map(commits.flatMap((row) => {
    let { origin } = row.commit as { origin?: string }
    return origin ? [[row.entity.eid, origin]] : []
  }))
  return {
    slugs,
    releases,
    originals,
    recorded: new Set(
      commits.map(({ entity: { eid } }) => originals.get(eid) ?? eid),
    ),
    rows: new Set(commits.map(({ entity: { eid } }) => eid)),
    standing: new Set([...slugs.keys(), ...releases.map(({ app }) => app)]),
  }
}

/** Replace the ref and record the rewritten snapshots together. A snapshot
 * that changed only what goes loses its message, here and in the rows of the
 * snapshots it replaces, unless a release of another app shows it. */
let rewritten = async (
  repo: Repo,
  space: Eid,
  address: Bundle,
  tip: string,
  { originals, releases, rows }: Ledger,
  remove: (snapshot: Snapshot) => Set<string>,
  memo: Rewrites,
  erased?: string,
) => {
  let shown = new Set(
    releases.filter(({ app }) => app != erased).map(({ commit }) => commit),
  )
  let changed = await rewriteDirectory(
    repo,
    tip,
    'apps',
    remove,
    memo,
    (oid) => shown.has(originals.get(oid) ?? oid) ? undefined : ERASED,
  )
  if (tip == changed.tip) return tip
  // Keep the release records attached to the original snapshots. The
  // directory links rewritten commits to those records for a later erasure.
  await repo.refs.apply([
    address,
    ...changed.rewritten.map((commit) => ({
      entity: { eid: commit.oid },
      commit: {
        target: space,
        repo: address.entity.eid,
        origin: originals.get(commit.before) ?? commit.before,
        tree: commit.tree,
        parent: commit.parents[0] ?? null,
        message: commit.message,
      },
    })),
    ...[
      ...new Set(
        changed.rewritten.filter((commit) => commit.emptied).flatMap((
          { before },
        ) => [before, originals.get(before) ?? before]),
      ),
    ].filter((eid) => rows.has(eid)).map((eid) => ({
      entity: { eid },
      commit: { message: ERASED },
    })),
    ...retiringCommits([tip], erased),
    advancing(space, MAIN, tip, changed.tip),
  ])
  return changed.tip
}

/** Rewrite a space's history without what `remove` picks from it, rebuild
 * its clone pack, and finish with `done`, a write guarded on the tip it left.
 * A push or release that moves the ref meanwhile loses no work, neither the
 * writer's nor this one's: the next pass rewrites onto the tip that landed,
 * reading and writing only the objects that landed, and rebuilds the pack
 * only when that pass changed the history. A pass after the first costs those
 * objects, the directory reads and one guarded write, so passes end once one
 * fits between two writers' pushes.
 * `done` is also given the tip, null where the ref is gone. `landed` hears
 * each pass whose rewrite moved the ref, `lost` each pass that lost it to
 * another writer. */
let cleaning = async <T>(
  repo: Repo,
  space: Eid,
  address: Bundle,
  packs: Pick<StoredPacks, 'repack'>,
  remove: (ledger: Ledger) => (snapshot: Snapshot) => Set<string>,
  done: (guard: Bundle, tip: string | null) => Promise<T>,
  { landed, lost, erased }: {
    landed?: () => void
    lost?: (pass: number) => void
    erased?: string
  } = {},
): Promise<T> => {
  let eid = refEid(space, MAIN)
  let memo = rewrites()
  let packed = false
  for (let pass = 1;; pass++) {
    try {
      let was = await refAt(repo.refs, space)
      let tip = was
      if (was) {
        let ledger = await ledgerOf(repo, space)
        tip = await rewritten(
          repo,
          space,
          address,
          was,
          ledger,
          remove(ledger),
          memo,
          erased,
        )
        if (tip != was) landed?.()
      }
      if (tip != was || !packed) {
        await packs.repack(tip)
        packed = true
      }
      return await done({
        entity: { eid },
        $was: { ref: { commit: token(tip) } },
      }, tip)
    } catch (error) {
      if (!refMoved(error, eid)) throw error
      lost?.(pass)
    }
  }
}

/** Clean the space repo before its app release records disappear. The
 * erasure and the cleaned ref are compared in the same directory write. */
export let eraseAppHistory = <T>(
  repo: Repo,
  space: Eid,
  app: Eid,
  address: Bundle,
  packs: Pick<StoredPacks, 'repack'>,
  erase: (guard: Bundle) => Promise<T>,
): Promise<T> =>
  cleaning(
    repo,
    space,
    address,
    packs,
    (ledger) => erasedPaths(app, ledger),
    erase,
    { erased: app },
  )

let PRUNED = 'history_pruned'

/** Space refs that still need a prune run, including on deployment. The
 * effect pool owns retries while a run is owed; one it left failed is
 * `stalled`. */
export let unpruned: Built =
  line`.ref.name=${MAIN}&.ref.app.space&!${PRUNED}&.effects!.effect.handler=git_prune&.fields=entity.eid`

/** Prune runs the pool left failed on a space ref still not pruned, which a
 * deployment puts back to pending: a push that kept moving main through every
 * try, say, before a prune redid its passes onto the tip that landed. */
export let stalled: Built =
  line`.effect.handler=git_prune&.effect.state=failed&.effect.target.ref.name=${MAIN}&.effect.target.ref.app.space&!effect.target.${PRUNED}&.fields=effect.state`

/** Remove paths of formerly erased apps and refresh the pack before marking
 * the guarded ref finished. A ref that moves meanwhile is pruned onto its new
 * tip in the same call (`cleaning`); `lost` hears each pass that lost it. */
export let pruneHistory = async (
  repo: Repo,
  space: Eid,
  address: Bundle,
  packs: Pick<StoredPacks, 'repack'>,
  lost?: (pass: number) => void,
): Promise<{ paths: number; snapshots: number }> => {
  let eid = refEid(space, MAIN)
  let [row] = await repo.refs.read(
    line`.entity.eid=${eid}&!${PRUNED}&.fields=ref.commit`,
  )
  if (!idOf((row?.ref as { commit?: unknown } | undefined)?.commit)) {
    return { paths: 0, snapshots: 0 }
  }
  let gone = new Set<string>()
  let snapshots = 0
  let pass = { paths: new Set<string>(), snapshots: 0 }
  await cleaning(
    repo,
    space,
    address,
    packs,
    (ledger) => {
      let unheld = unheldPaths(ledger)
      pass = { paths: new Set(), snapshots: 0 }
      return (snapshot) => {
        let paths = unheld(snapshot)
        for (let path of paths) pass.paths.add(path)
        if (paths.size) pass.snapshots++
        return paths
      }
    },
    // A space erased meanwhile has no ref left to mark.
    async (guard, tip) => {
      if (tip) await repo.refs.apply([{ ...guard, [PRUNED]: {} }])
    },
    {
      landed: () => {
        for (let path of pass.paths) gone.add(path)
        snapshots += pass.snapshots
      },
      lost,
    },
  )
  return { paths: gone.size, snapshots }
}

/** What a push carries: the ref's tip before it, every commit in it, its
 * first-parent chain, and the names a commit's snapshot holds under apps/. */
export type Carried = {
  tip: string | null
  commits: string[]
  chain: string[]
  names: (commit: string) => Promise<string[]>
}

let AGAIN = 'Keep your own commits on another branch (git branch mine), ' +
  'run git fetch and git reset --hard origin/main, ' +
  'then re-apply them (git cherry-pick).'

/** Why a push would bring back what an erasure removed from a space's
 * history, or nothing. The door reads stored objects only through what its
 * ref reaches, so every commit the ref does not reach yet arrives in the
 * push. One the directory recorded for the space, as a commit or as the
 * origin of a rewritten one, that the ref no longer reaches was rewritten
 * away. A commit off the pushed first-parent chain, such as a merge's side
 * branch, may not hold a folder under apps/ that neither the tip nor any app
 * of the space holds; the chain's own folders are releases, checked as
 * such. */
export let revivedHistory = async (
  repo: Repo,
  space: Eid,
  { tip, commits, chain, names }: Carried,
): Promise<string | undefined> => {
  let refs: Read = async (query) => await repo.refs.read(query)
  let recorded = new Set<string>()
  for (let at = 0; at < commits.length; at += 100) {
    let bite = commits.slice(at, at + 100)
    let [rows, rewrites] = await Promise.all([
      directoryPages(
        refs,
        line`.commit.target=${space}&.entity.eid=${bite}&.fields=commit.target`,
        100,
      ),
      directoryPages(
        refs,
        line`.commit.target=${space}&.commit.origin=${bite}&.fields=commit.origin`,
        100,
      ),
    ])
    for (let row of rows) recorded.add(row.entity.eid)
    for (let row of rewrites) {
      recorded.add((row.commit as { origin: string }).origin)
    }
  }
  if (recorded.size) {
    let reached = new Set(
      tip
        ? await objects(repo.objects, repo.bytes).common!([tip], [...recorded])
        : [],
    )
    let gone = [...recorded].find((oid) => !reached.has(oid))
    if (gone) {
      return `commit ${gone.slice(0, 7)} was erased from this space's ` +
        `history, with an app erased for good. ${AGAIN}`
    }
  }
  let onChain = new Set(chain)
  let side = commits.filter((oid) => !onChain.has(oid))
  if (!side.length) return
  let tipped = new Set(tip ? await names(tip) : [])
  let strays: { oid: string; name: string }[] = []
  for (let oid of side) {
    for (let name of await names(oid)) {
      if (!tipped.has(name)) strays.push({ oid, name })
    }
  }
  if (!strays.length) return
  let slugs = await slugsOf(refs, space)
  let holds = (name: string) =>
    name.startsWith('~')
      ? slugs.has(name.slice(1))
      : [...slugs.values()].some((held) => held.has(name))
  let stray = strays.find(({ name }) => !holds(name))
  if (stray) {
    return `commit ${stray.oid.slice(0, 7)} holds apps/${stray.name}, ` +
      `which no app of this space holds; it may be an erased app's files. ` +
      AGAIN
  }
}
