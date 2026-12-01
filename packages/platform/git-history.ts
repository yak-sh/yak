import { groupBy } from '@yaks/fp'
import {
  advancing,
  MAIN,
  refAt,
  refEid,
  refMoved,
  type Repo,
  rewriteDirectory,
  type StoredPacks,
} from '@yaks/git'
import type { Bundle, Eid } from '@yaks/graph/bundle'
import { token } from '@yaks/graph/sha256'
import { type Built, line, sub } from '@yaks/query'
import { directoryPages } from './directory-pages.ts'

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
  standing: Set<string>
}

let deployFields =
  line`.deploy.commit&.deploy.tree&.fields=deploy.app,deploy.commit,deploy.tree`

/** What the directory says about a space's history: its apps and their
 * slugs, the releases that placed their paths, the snapshots its releases
 * and pushes recorded, and those rewritten before. An app given to another space keeps its paths here: its releases
 * still name this space's commits. */
let ledgerOf = async (repo: Repo, space: Eid): Promise<Ledger> => {
  let read = async (query: Built) => await repo.refs.read(query)
  let [apps, deploys, commits, given] = await Promise.all([
    directoryPages(
      read,
      line`.app.space=${space}&?former&.fields=app.slug,app.git_slug,former.slug,former.slugs`,
      100,
    ),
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
  let slugs = new Map(apps.map((row) => {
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
    standing: new Set([...slugs.keys(), ...releases.map(({ app }) => app)]),
  }
}

/** The space's history with the selected paths removed. The rewritten
 * snapshots are recorded, then the ref is advanced, guarded on `tip`, with
 * the components of `mark` written on it whether or not it moved. */
let rewritten = async (
  repo: Repo,
  space: Eid,
  address: Bundle,
  tip: string,
  originals: Map<string, string>,
  remove: (snapshot: Snapshot) => Set<string>,
  mark?: Omit<Bundle, 'entity'>,
) => {
  let changed = await rewriteDirectory(repo, tip, 'apps', remove)
  if (tip == changed.tip) {
    if (mark) {
      await repo.refs.apply([{
        entity: { eid: refEid(space, MAIN) },
        ...mark,
        $was: { ref: { commit: token(tip) } },
      }])
    }
    return tip
  }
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
  ])
  await repo.refs.apply([{
    ...advancing(space, MAIN, tip, changed.tip),
    ...mark,
  }])
  return changed.tip
}

let withoutApp = async (
  repo: Repo,
  space: Eid,
  app: Eid,
  address: Bundle,
  tip: string,
) => {
  let ledger = await ledgerOf(repo, space)
  return await rewritten(
    repo,
    space,
    address,
    tip,
    ledger.originals,
    erasedPaths(app, ledger),
  )
}

/** Clean the space repo before its app release records disappear. The
 * erasure and the cleaned ref are compared in the same directory write. */
export let eraseAppHistory = async <T>(
  repo: Repo,
  space: Eid,
  app: Eid,
  address: Bundle,
  packs: Pick<StoredPacks, 'repack'>,
  erase: (guard: Bundle) => Promise<T>,
): Promise<T> => {
  let eid = refEid(space, MAIN)
  for (;;) {
    try {
      let was = await refAt(repo.refs, space)
      let tip = was && await withoutApp(repo, space, app, address, was)
      await packs.repack(tip)
      return await erase({
        entity: { eid },
        $was: { ref: { commit: token(tip) } },
      })
    } catch (error) {
      if (!refMoved(error, eid)) throw error
    }
  }
}

/** Remove every path no standing app holds from the space's history, and
 * write `mark` with the ref, so a space is walked once. An app erased before
 * erasure rewrote history left its paths there. Answers how many paths and
 * snapshots went; nothing on a second pass. */
export let pruneHistory = async (
  repo: Repo,
  space: Eid,
  address: Bundle,
  packs: Pick<StoredPacks, 'repack'>,
  mark: Omit<Bundle, 'entity'>,
): Promise<{ paths: number; snapshots: number }> => {
  let eid = refEid(space, MAIN)
  for (;;) {
    try {
      let tip = await refAt(repo.refs, space)
      if (!tip) return { paths: 0, snapshots: 0 }
      let ledger = await ledgerOf(repo, space)
      let unheld = unheldPaths(ledger)
      let gone = new Set<string>()
      let snapshots = 0
      let next = await rewritten(
        repo,
        space,
        address,
        tip,
        ledger.originals,
        (snapshot) => {
          let paths = unheld(snapshot)
          for (let path of paths) gone.add(path)
          if (paths.size) snapshots++
          return paths
        },
        mark,
      )
      if (next != tip) await packs.repack(next)
      return { paths: gone.size, snapshots }
    } catch (error) {
      if (!refMoved(error, eid)) throw error
    }
  }
}
