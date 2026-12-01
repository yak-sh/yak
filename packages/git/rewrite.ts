import { commitParts, rewrittenCommit } from './commit.ts'
import { names } from './index.ts'
import { objects } from './objects.ts'
import type { Oids } from './oid.ts'
import { preparing, type Repo } from './refs.ts'
import { DIR, type Entry, treeEntries } from './tree.ts'

export type Snapshot = {
  oid: string
  parents: string[]
  entries: Entry[]
}

type Revision = ReturnType<typeof commitParts> & { bytes: Uint8Array }
type Rewritten = ReturnType<typeof commitParts> & {
  before: string
  oid: string
}

// A topological walk over every parent, including merged histories. Use a
// stack so the length of a branch does not limit what can be rewritten.
let ordered = function* (tip: string, history: Map<string, Revision>) {
  let stack = [tip]
  let done = new Set<string>()
  while (stack.length) {
    let oid = stack.at(-1)!
    let rev = history.get(oid)
    if (!rev) throw new Error(`git: missing revision ${oid}`)
    let next = rev.parents.find((parent) => !done.has(parent))
    if (next) stack.push(next)
    else {
      stack.pop()
      done.add(oid)
      yield [oid, rev] as const
    }
  }
}

/** Remove selected entries from one root directory throughout a branch.
 * The selector sees the original snapshots in parent order. Commits whose
 * tree and parents stand keep their exact object IDs. */
export let rewriteDirectory = async (
  repo: Pick<Repo, 'objects' | 'bytes'>,
  tip: string,
  folder: string,
  remove: (snapshot: Snapshot) => Set<string>,
): Promise<{ tip: string; rewritten: Rewritten[] }> => {
  let from = objects(repo.objects, repo.bytes)
  let history = new Map<string, Revision>()
  for (let [oid, bytes] of await from.commits(tip)) {
    history.set(oid, { ...commitParts(bytes), bytes })
  }
  let trees = new Map<string, Entry[]>()
  let read = async (ids: string[]) => {
    let at = 0
    for await (let obj of from.read(ids)) {
      trees.set(ids[at++], treeEntries(obj.bytes))
    }
  }
  let roots = [...new Set([...history.values()].map((rev) => rev.tree))]
  let atFolder = (entries: Entry[]) =>
    entries.find((entry) => entry.name == folder && entry.mode == DIR)
  await read(roots)
  let folders = [
    ...new Set(roots.flatMap((oid) => {
      let child = atFolder(trees.get(oid)!)
      return child ? [child.oid] : []
    })),
  ]
  await read(folders.filter((oid) => !trees.has(oid)))

  let named = new Map<string, Oids>()
  let known = async (ids: string[]) => {
    for (
      let [oid, oid256] of await names(
        repo.objects,
        ids.filter((oid) => !named.has(oid)),
      )
    ) named.set(oid, { oid, oid256 })
    return ids.map((oid) => {
      let found = named.get(oid)
      if (!found) throw new Error(`git: missing compatibility ID for ${oid}`)
      return found
    })
  }
  let rewritten: Rewritten[] = []
  let moved = new Map<string, string>()
  let rooted = new Map<string, string>()
  await preparing(repo, async (git) => {
    let treeOf = async (entries: Entry[]) => {
      let ids = await known(entries.map((entry) => entry.oid))
      let tree = await git.tree(entries.map((entry, i) => ({
        ...entry,
        ...ids[i],
      })))
      named.set(tree.oid, tree)
      return tree.oid
    }
    let filtered = async (tree: string, discard: Set<string>) => {
      let key = JSON.stringify([tree, [...discard].sort()])
      let saved = rooted.get(key)
      if (saved) return saved
      let root = trees.get(tree)!
      let child = atFolder(root)!
      let entries = trees.get(child.oid)!.filter((e) => !discard.has(e.name))
      let kept = root.filter((entry) => entry != child)
      if (entries.length) kept.push({ ...child, oid: await treeOf(entries) })
      let oid = await treeOf(kept)
      rooted.set(key, oid)
      return oid
    }
    for (let [oid, rev] of ordered(tip, history)) {
      let child = atFolder(trees.get(rev.tree)!)
      let discard = remove({
        oid,
        parents: rev.parents,
        entries: child ? trees.get(child.oid)! : [],
      })
      let tree = discard.size ? await filtered(rev.tree, discard) : rev.tree
      let parents = rev.parents.map((parent) => moved.get(parent) ?? parent)
      if (tree == rev.tree && parents.every((p, i) => p == rev.parents[i])) {
        continue
      }
      let ids = await known([tree, ...parents])
      let commit = await git.receive({
        type: 'commit',
        bytes: rewrittenCommit(rev.bytes, tree, parents),
      }, new Map(ids.map((id) => [id.oid, id])))
      named.set(commit.oid, commit)
      moved.set(oid, commit.oid)
      rewritten.push({
        before: oid,
        oid: commit.oid,
        tree,
        parents,
        message: rev.message,
      })
    }
  })
  return { tip: moved.get(tip) ?? tip, rewritten }
}
