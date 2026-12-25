import { commitParts, projectedCommit } from './commit.ts'
import { names } from './index.ts'
import type { Oids } from './oid.ts'
import { preparing, type Repo } from './refs.ts'
import { BadPush, type ReadObject } from './unpack.ts'
import { DIR, treeEntries } from './tree.ts'

type Revision =
  & { oid: string; bytes: Uint8Array }
  & ReturnType<typeof commitParts>
type Change = { tree: string | null; commit: Revision }

/** Follow the branch through the first parent that reaches its former tip. */
export let pushedCommits = async (
  before: string | null,
  tip: string,
  read: ReadObject,
): Promise<Revision[]> => {
  let next: { oid: string; child?: Revision }[] = [{ oid: tip }]
  let commits = new Map<string, { commit: Revision; child?: Revision }>()
  while (next.length) {
    let { oid, child } = next.pop()!
    if (oid == before) {
      let selected: Revision[] = []
      for (
        let commit = child;
        commit;
        commit = commits.get(commit.oid)?.child
      ) {
        selected.push(commit)
      }
      return selected
    }
    if (commits.has(oid)) continue
    let object = await read(oid)
    if (object?.type != 'commit') throw new BadPush(`missing commit ${oid}`)
    let commit = { oid, bytes: object.bytes, ...commitParts(object.bytes) }
    commits.set(oid, { commit, child })
    if (!before && !commit.parents.length) {
      let selected = [commit]
      for (let at = child; at; at = commits.get(at.oid)?.child) {
        selected.push(at)
      }
      return selected
    }
    for (
      let parent
        of (before ? [...commit.parents].reverse() : commit.parents.slice(0, 1))
    ) {
      next.push({ oid: parent, child: commit })
    }
  }
  throw new BadPush('non-fast-forward; pull before pushing again')
}

// Git's name for a tree with no entries.
let EMPTY = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

// The directories in one root directory. An empty one counts as absent: a Git
// client checks none out, so its next commit leaves it out, which would read
// as that directory being removed.
let subtrees = async (id: string | null, read: ReadObject, folder: string) => {
  let children = async (oid: string) => {
    let object = await read(oid)
    if (object?.type != 'tree') throw new BadPush(`missing tree ${oid}`)
    return treeEntries(object.bytes)
  }
  if (!id) return new Map<string, string>()
  let entry = (await children(id)).find((e) => e.name == folder)
  if (!entry) return new Map<string, string>()
  if (entry.mode != DIR) throw new BadPush(`${folder} must be a directory`)
  let dirs = new Map<string, string>()
  for (let child of await children(entry.oid)) {
    if (child.mode != DIR) {
      throw new BadPush(`${folder}/${child.name} must be a directory`)
    }
    if (child.oid != EMPTY) dirs.set(child.name, child.oid)
  }
  return dirs
}

/** The names a commit's snapshot holds in one root directory. */
export let namesAt = async (
  commit: string,
  read: ReadObject,
  folder: string,
): Promise<string[]> => {
  let object = await read(commit)
  if (object?.type != 'commit') throw new BadPush(`missing commit ${commit}`)
  return [...(await subtrees(commitParts(object.bytes).tree, read, folder))
    .keys()]
}

/** Subtrees added, changed or removed from one directory between snapshots. */
let changedDirs = async (
  before: string | null,
  after: string,
  read: ReadObject,
  folder: string,
) => {
  if (before == after) return []
  let [old, next] = await Promise.all([
    subtrees(before, read, folder),
    subtrees(after, read, folder),
  ])
  return [...new Set([...old.keys(), ...next.keys()])]
    .filter((slug) => old.get(slug) != next.get(slug))
    .map((slug) => ({ slug, tree: next.get(slug) ?? null }))
}

/** Give a space commit an app root and app parents for the split history. */
export let projectCommit = async (
  repo: Pick<Repo, 'objects' | 'bytes'>,
  bytes: Uint8Array,
  tree: string,
  parent: string | null,
  repository: string,
): Promise<Oids> => {
  let ids = [tree, ...parent ? [parent] : []]
  let keys = await names(repo.objects, ids)
  return await preparing(repo, (git) =>
    git.receive(
      {
        type: 'commit',
        bytes: projectedCommit(bytes, tree, parent, repository),
      },
      new Map(ids.map((oid) => {
        let oid256 = keys.get(oid)
        if (!oid256) throw new Error(`git: missing compatibility ID for ${oid}`)
        return [oid, { oid, oid256 }]
      })),
    ))
}

/** Group changed subtrees by directory in branch order. */
export let pushChanges = async (
  before: string | null,
  tip: string,
  read: ReadObject,
  folder: string,
): Promise<{ commits: Revision[]; changes: Map<string, Change[]> }> => {
  let [commits, first] = await Promise.all([
    pushedCommits(before, tip, read),
    before ? read(before) : null,
  ])
  let tree = first ? commitParts(first.bytes).tree : null
  let changes = new Map<string, Change[]>()
  for (let commit of commits) {
    for (let change of await changedDirs(tree, commit.tree, read, folder)) {
      let versions = changes.get(change.slug) ?? []
      versions.push({ tree: change.tree, commit })
      changes.set(change.slug, versions)
    }
    tree = commit.tree
  }
  return { commits, changes }
}
