// Which Git objects an erased app or space leaves behind, and the pass that
// removes them (./collect.ts). What lets go of a commit records it as a
// `git_retirement` owned by its app or space, in the same write. The commits
// fall due once that owner is erased: until then a discarded draft can still
// be restored, and needs its commit.
import { bites } from '@yaks/fp'
import type { Bundle, Eid } from '@yaks/graph/bundle'
import { type Built, line } from '@yaks/query'
import { byId, directoryPages } from '@yaks/query/paged'
import { bodies, BODY, type GitStorage, type Held } from './app-source.ts'
import {
  collect,
  type Collected,
  type Collecting,
  loose,
  type Roots,
  savedWalk,
  walked,
} from './collect.ts'
import { objects as objectReader } from './objects.ts'

/** How long an object stays marked before it goes, and its mark after. */
export let WAIT = 86_400_000

let SOME = 100

let idOf = (value: unknown): string =>
  typeof value == 'string'
    ? value
    : String((value as { eid?: string } | null | undefined)?.eid ?? '')

let pages = (dir: Held, query: Built) =>
  directoryPages(dir.read, query, 1000, byId)

// One property of each row, where it is set.
let each = (rows: Bundle[], comp: string, prop: string): string[] =>
  rows.map((row) =>
    idOf((row[comp] as Record<string, unknown> | undefined)?.[prop])
  ).filter(Boolean)

/** Every commit the directory still reads objects through, for everything not
 * yet erased, the trash included. A release's space snapshot is left out where
 * its app commit is known: only its directory row is read, and the snapshot
 * from before an erasure holds the erased app's files. */
export let standingRoots = async (
  dir: Held,
  except: ReadonlySet<string> = new Set(),
): Promise<Roots> => {
  let [refs, apps, drafts, written, deploys] = await Promise.all([
    pages(dir, line`.ref.commit&.fields=ref.app,ref.commit`),
    pages(dir, line`.app.commit&.fields=app.commit`),
    pages(dir, line`.app_draft.commit&.fields=app_draft.app,app_draft.commit`),
    pages(dir, line`.written.commit&.fields=written.app,written.commit`),
    pages(
      dir,
      line`.deploy&.fields=deploy.app,deploy.commit,deploy.app_commit,deploy.tree`,
    ),
  ])
  let of = (rows: Bundle[], comp: string) =>
    rows.filter((row) =>
      !except.has(idOf((row[comp] as Record<string, unknown>).app))
    )
  let releases = of(deploys, 'deploy')
  return {
    commits: [
      ...new Set([
        ...each(of(refs, 'ref'), 'ref', 'commit'),
        ...each(
          apps.filter((row) => !except.has(row.entity.eid)),
          'app',
          'commit',
        ),
        ...each(of(drafts, 'app_draft'), 'app_draft', 'commit'),
        ...each(of(written, 'written'), 'written', 'commit'),
        ...each(releases, 'deploy', 'app_commit'),
        ...each(
          releases.filter((row) =>
            !(row.deploy as Record<string, unknown>).app_commit
          ),
          'deploy',
          'commit',
        ),
      ]),
    ],
    trees: [...new Set(each(releases, 'deploy', 'tree'))],
  }
}

/** Every commit the rows of these apps and spaces name: what their erasure
 * lets go of. A space's apps are named beside it. */
export let commitsOf = async (
  dir: Held,
  apps: Eid[],
  spaces: Eid[] = [],
): Promise<string[]> => {
  let out: string[] = []
  for (let some of bites([...apps, ...spaces], SOME)) {
    let [refs, own, drafts, written, deploys] = await Promise.all([
      pages(dir, line`.ref.app=${some}&.fields=ref.commit`),
      pages(dir, line`.entity.eid=${some}&.app.commit&.fields=app.commit`),
      pages(dir, line`.app_draft.app=${some}&.fields=app_draft.commit`),
      pages(dir, line`.written.app=${some}&.fields=written.commit`),
      pages(
        dir,
        line`.deploy.app=${some}&.fields=deploy.commit,deploy.app_commit`,
      ),
    ])
    out.push(
      ...each(refs, 'ref', 'commit'),
      ...each(own, 'app', 'commit'),
      ...each(drafts, 'app_draft', 'commit'),
      ...each(written, 'written', 'commit'),
      ...each(deploys, 'deploy', 'commit'),
      ...each(deploys, 'deploy', 'app_commit'),
    )
  }
  for (let some of bites(spaces, SOME)) {
    let rows = await pages(
      dir,
      line`.commit.target=${some}&.fields=commit.target`,
    )
    out.push(...rows.map((row) => row.entity.eid))
  }
  return [...new Set(out)]
}

let collecting = (loan: GitStorage): Collecting => {
  let graph = loan.store()
  return {
    objects: graph,
    from: objectReader(graph, bodies(loan.blobs())),
    bucket: loan.raw(),
    prefix: BODY,
    // A tree is kept in both formats. An app's file is pinned outside this
    // prefix; the few kept inside it go with their object.
    keys: ({ oid, oid256, type, sha }) => [
      BODY + sha,
      ...type == 'tree' && oid256 ? [BODY + oid256] : [],
      ...type == 'commit'
        ? [`${BODY}manifest-${oid}`, `${BODY}manifest-${oid}.root`]
        : [],
    ],
    purge: async (eids) => {
      for (let some of bites(eids, SOME)) await loan.purge(some)
    },
  }
}

let ownerOf = (row: Bundle) =>
  idOf((row.git_retirement as { owner?: unknown }).owner)

let retiredBy = (rows: Bundle[]): string[] =>
  rows.flatMap((row) => (row.git_retirement as { commits: string[] }).commits)

// The retirements, `due` where the owner is gone from the directory or is one
// of `except`. The rest are still needed: a discarded draft can be restored.
let retirements = async (
  dir: Held,
  except: ReadonlySet<string> = new Set(),
): Promise<{ due: Bundle[]; held: Bundle[] }> => {
  let rows = await pages(dir, line`.git_retirement`)
  let standing = new Set<string>()
  let owners = [...new Set(rows.map(ownerOf))]
    .filter((eid) => eid && !except.has(eid))
  for (let some of bites(owners, SOME)) {
    let found = await dir.read(
      line`.entity.eid=${some}&(.app|.space)&.fields=entity.eid`,
    )
    for (let row of found) standing.add(row.entity.eid)
  }
  return {
    due: rows.filter((row) => !standing.has(ownerOf(row))),
    held: rows.filter((row) => standing.has(ownerOf(row))),
  }
}

let withHeld = (roots: Roots, held: Bundle[]): Roots => ({
  ...roots,
  commits: [...new Set([...roots.commits, ...retiredBy(held)])],
})

// The walk of everything standing, kept in the bucket under this name.
let walking = (loan: GitStorage, name: string) =>
  savedWalk(loan.raw(), `${BODY}walk-${name}`)

/** One pass over what erased apps and spaces left, null where nothing is owed
 * or marked. Its walk is saved as it goes, so one cut off or `spent` (`more`)
 * goes on from there next time. A retirement is forgotten once its commits are
 * marked, so a pass that fails is made again. Pass a zero wait only on an
 * isolated restore; it starts a fresh walk and skips the grace periods. */
export let collectGit = async (
  loan: GitStorage,
  dir: Held,
  now: number,
  spent?: () => boolean,
  wait = WAIT,
): Promise<Collected | null> => {
  let at = collecting(loan)
  let { due } = await retirements(dir)
  if (!due.length) {
    let marked = await at.objects.read(line`.unreached&.limit=1`)
    if (!marked.length) return null
  }
  let saved = walking(loan, 'collect')
  if (wait === 0) await saved.clear() // The saved live walk predates the scrub.
  let { walk, more } = await walked(at.from, saved, {
    owed: due.map((row) => row.entity.eid),
    roots: async () =>
      withHeld(await standingRoots(dir), (await retirements(dir)).held),
    spent,
  })
  if (more) {
    let standing = walk.found.size
    return { standing, marked: 0, cleared: 0, removed: 0, more }
  }
  // An owner erased since the walk began stood for part of it: the next walk's.
  let began = new Set(walk.owed)
  let rows = due.filter((row) => began.has(row.entity.eid))
  let done = await collect(at, {
    standing: walk.found,
    owed: retiredBy(rows),
    now,
    wait,
  })
  await saved.clear()
  for (let some of bites(rows, SOME)) {
    await dir.write(
      some.map(({ entity }) => ({
        entity: { eid: entity.eid },
        $delete: true as const,
      })),
    )
  }
  return done
}

/** What erasing these apps and spaces would remove: how many objects of each
 * type, beside how many stay. It writes only its own saved walk, and `more`
 * says that `spent` stopped it. An app's folders in the history of a space
 * that stays count as staying, since only the erasure's own rewrite takes them
 * out, so the first pass after it marks more than this says. */
export let rehearsed = async (
  loan: GitStorage,
  dir: Held,
  { apps, spaces }: { apps: Eid[]; spaces: Eid[] },
  spent?: () => boolean,
): Promise<
  { standing: number; going: Record<string, number>; more?: boolean }
> => {
  let at = collecting(loan)
  let going = new Set([...apps, ...spaces])
  let { due, held } = await retirements(dir, going)
  let saved = walking(loan, 'rehearse')
  let { walk, more } = await walked(at.from, saved, {
    owed: [],
    roots: async () => withHeld(await standingRoots(dir, going), held),
    spent,
  })
  if (more) return { standing: walk.found.size, going: {}, more }
  let owed = [...await commitsOf(dir, apps, spaces), ...retiredBy(due)]
  let counts: Record<string, number> = {}
  for (let type of (await loose(at, owed, walk.found)).values()) {
    counts[type] = (counts[type] ?? 0) + 1
  }
  await saved.clear()
  return { standing: walk.found.size, going: counts }
}
