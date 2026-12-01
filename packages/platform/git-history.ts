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
import { type Built, line } from '@yaks/query'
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

/** Find an app's paths across renames, trash and reuse of its former slugs.
 * A release establishes ownership, which later snapshots inherit from their
 * parents. The archived name already carries the app's identity. */
let erasedPaths = (
  erased: string,
  slugs: Map<string, Set<string>>,
  releases: Release[],
  originals: Map<string, string>,
): (snapshot: Snapshot) => Set<string> => {
  let atCommit = groupBy(releases, (release) => release.commit)
  let treeOwner = new Map([...groupBy(releases, (release) => release.tree)]
    .map((
      [tree, rows],
    ) => [tree, one([...new Set(rows.map((row) => row.app))])]))
  let history = new Map<string, Map<string, Placement>>()

  return ({ oid, parents, entries }) => {
    let current = new Map<string, Placement>()
    let previous = new Map(entries.map(({ name }) => [
      name,
      parents.flatMap((parent) => {
        let held = history.get(parent)?.get(name)
        return held ? [held] : []
      }),
    ]))
    let placed = placements(
      entries,
      atCommit.get(originals.get(oid) ?? oid) ?? [],
      previous,
      slugs,
    )
    for (let { name, oid: tree } of entries) {
      let former = previous.get(name)!
      let same = former.find((held) => held.tree == tree)
      let app = name.startsWith('~')
        ? name.slice(1)
        : placed.get(name) ?? same?.app ??
          former.find((held) => held.app == erased)?.app ?? former[0]?.app ??
          treeOwner.get(tree) ??
          (slugs.get(erased)?.has(name) ? erased : undefined)
      if (app) current.set(name, { app, tree })
    }
    history.set(oid, current)
    return new Set(
      [...current].filter(([, place]) => place.app == erased).map(([name]) =>
        name
      ),
    )
  }
}

let withoutApp = async (
  repo: Repo,
  space: Eid,
  app: Eid,
  address: Bundle,
  tip: string,
) => {
  let read = async (query: Built) => await repo.refs.read(query)
  let [apps, deploys, origins] = await Promise.all([
    directoryPages(
      read,
      line`.app.space=${space}&?former&.fields=app.slug,app.git_slug,former.slug,former.slugs`,
      100,
    ),
    directoryPages(
      read,
      line`.deploy.app.app.space=${space}&.deploy.commit&.deploy.tree&.fields=deploy.app,deploy.commit,deploy.tree`,
      100,
    ),
    directoryPages(
      read,
      line`.commit.target=${space}&.commit.origin&.fields=commit.origin`,
      100,
    ),
  ])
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
  let originals = new Map(origins.map((row) => [
    row.entity.eid,
    (row.commit as { origin: string }).origin,
  ]))
  let changed = await rewriteDirectory(
    repo,
    tip,
    'apps',
    erasedPaths(app, slugs, releases, originals),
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
  ])
  await repo.refs.apply([advancing(space, MAIN, tip, changed.tip)])
  return changed.tip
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
