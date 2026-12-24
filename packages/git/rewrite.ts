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

export type Revision = ReturnType<typeof commitParts> & { bytes: Uint8Array }
type Rewritten = ReturnType<typeof commitParts> & {
  before: string
  oid: string
  /** whether its message was replaced, its own change all removed */
  emptied: boolean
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

/** What rewrites of one branch have read and written. Passed to a rewrite of
 * a later tip, it reads and writes only the commits that landed since, so a
 * rewrite that lost its ref to a push can be made again onto the new tip at
 * the cost of what the push brought. What a rewrite wrote is read back from
 * here only by a tip that reaches it, which only a stored object can be. */
export type Rewrites = {
  history: Map<string, Revision>
  trees: Map<string, Entry[]>
  named: Map<string, Oids>
  rooted: Map<string, string>
  made: Map<string, string>
}

export let rewrites = (): Rewrites => ({
  history: new Map(),
  trees: new Map(),
  named: new Map(),
  rooted: new Map(),
  made: new Map(),
})

/** Remove selected entries from one root directory throughout a branch.
 * The selector sees the original snapshots in parent order. Commits whose
 * tree and parents stand keep their exact object IDs. A commit whose own
 * change was all removed is given the message `emptied` answers for it, and
 * keeps its own where that answers none. */
export let rewriteDirectory = async (
  repo: Pick<Repo, 'objects' | 'bytes'>,
  tip: string,
  folder: string,
  remove: (snapshot: Snapshot) => Set<string>,
  memo: Rewrites = rewrites(),
  emptied: (oid: string) => string | undefined = () => undefined,
): Promise<{ tip: string; rewritten: Rewritten[] }> => {
  let from = objects(repo.objects, repo.bytes)
  let { history, trees } = memo
  for (let [oid, bytes] of await from.commits(tip, history)) {
    history.set(oid, { ...commitParts(bytes), bytes })
  }
  let read = async (ids: string[]) => {
    let at = 0
    for await (let obj of from.read(ids)) {
      trees.set(ids[at++], treeEntries(obj.bytes))
    }
  }
  let roots = [...new Set([...history.values()].map((rev) => rev.tree))]
  let atFolder = (entries: Entry[]) =>
    entries.find((entry) => entry.name == folder && entry.mode == DIR)
  await read(roots.filter((oid) => !trees.has(oid)))
  let folders = [
    ...new Set(roots.flatMap((oid) => {
      let child = atFolder(trees.get(oid)!)
      return child ? [child.oid] : []
    })),
  ]
  await read(folders.filter((oid) => !trees.has(oid)))

  let named = new Map(memo.named)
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
  let rooted = new Map(memo.rooted)
  let made = new Map(memo.made)
  await preparing(repo, async (git) => {
    let treeOf = async (entries: Entry[]) => {
      let ids = await known(entries.map((entry) => entry.oid))
      let tree = await git.tree(entries.map((entry, i) => ({
        ...entry,
        ...ids[i],
      })))
      named.set(tree.oid, tree)
      trees.set(tree.oid, entries)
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
    // Each commit's tree once rewritten, by the commit it was.
    let after = new Map<string, string>()
    let nothing = (rev: Revision, tree: string) => {
      let [parent] = rev.parents
      return parent
        ? rev.tree != history.get(parent)!.tree && tree == after.get(parent)
        : tree != rev.tree && !trees.get(tree)!.length
    }
    for (let [oid, rev] of ordered(tip, history)) {
      let child = atFolder(trees.get(rev.tree)!)
      let discard = remove({
        oid,
        parents: rev.parents,
        entries: child ? trees.get(child.oid)! : [],
      })
      let tree = discard.size ? await filtered(rev.tree, discard) : rev.tree
      after.set(oid, tree)
      let parents = rev.parents.map((parent) => moved.get(parent) ?? parent)
      if (tree == rev.tree && parents.every((p, i) => p == rev.parents[i])) {
        continue
      }
      let said = nothing(rev, tree) ? emptied(oid) : undefined
      let key = JSON.stringify([oid, tree, parents, said])
      let commit = made.get(key)
      if (!commit) {
        let ids = await known([tree, ...parents])
        let bytes = rewrittenCommit(rev.bytes, tree, parents, said)
        let receipt = await git.receive(
          { type: 'commit', bytes },
          new Map(ids.map((id) => [id.oid, id])),
        )
        named.set(receipt.oid, receipt)
        made.set(key, commit = receipt.oid)
        // A later tip that builds on this one walks it as read.
        history.set(commit, { ...commitParts(bytes), bytes })
      }
      moved.set(oid, commit)
      rewritten.push({
        before: oid,
        oid: commit,
        tree,
        parents,
        message: history.get(commit)!.message,
        emptied: said != null,
      })
    }
  })
  Object.assign(memo, { named, rooted, made })
  return { tip: moved.get(tip) ?? tip, rewritten }
}
