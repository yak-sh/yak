// The object index: Git objects written into a graph, once each.
//
// An object's entity id is its SHA-1 object id, so the same object written by
// two deploys, two apps or two runs is one row — there is no lookup, no
// uniqueness constraint and nothing to reconcile. Beside each row goes an
// @yaks/key holding the same object's SHA-256 object id, so a client that asks
// for `object-format=sha256` is answered by a single read.
//
// What is A row and what is bytes. The body is the truth about a tree or a
// commit — byte for byte, because Git's ids are digests of it — so the body
// goes to the @yaks/blob store and the row keeps only what a query has to
// follow: the type and size a packfile entry header needs, the `blob{sha}`
// the bytes are stored under, and `parent` edges (commit → commit). Trees keep
// both Git bodies, so their children need no graph rows. Author, message, entry
// order and mode are all in the body already; a property for them would be a
// second copy free to drift.
//
// A git blob is the blob you already have. The bytes an app deployed are
// already in the store under their SHA-256 address; a Git blob object is those
// same bytes with a header hashed over them, so nothing is re-encoded and the
// row simply points at what is there. Naming a manifest's file twice, or
// across versions, costs an indexed read and no read of the bytes.
//
// A release is folded against the commit before it (`Base`): a directory
// whose files all stand as they did is that commit's tree again, read and
// written nowhere, and a changed one reads its two immutable bodies. So a
// release reads and writes what it changed, not the whole manifest.
//
// This module writes objects and nothing else: it never reads a packfile,
// serves HTTP, or touches a branch. Landing a manifest on a branch is
// ./refs.ts, and the row joining a commit to whatever it was built from is the
// application's own, written there alongside the moved ref.

import { type Blobs, hasher } from '@yaks/blob'
import { link } from '@yaks/edge'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { keyed, valueOf } from '@yaks/key'
import { line, sub } from '@yaks/query'
import { lanes } from '@yaks/fp'
import {
  type Commit,
  commitBody,
  commitParts,
  compatibleCommit,
  treeOf,
} from './commit.ts'
import { sha1 } from './sha1.ts'
import type { Obj } from './pack.ts'
import { BLOB, COMPAT, GITOBJ, PARENT, TREE_ENTRY } from './comp.ts'
import {
  concat,
  framed,
  header,
  hex,
  type Kind,
  oid,
  oid256,
  type Oids,
} from './oid.ts'
import {
  DIR,
  type Dir,
  FILE,
  type Files,
  nest,
  treeBody,
  treeEntries,
} from './tree.ts'

/** One child of a tree, named both ways. */
export type Child = { name: string; mode: string } & Oids

/** A commit to write: the same as a {@link Commit}, but with every id given
 * under both hash algorithms, since the two bodies are built from the two. */
export type Mint = Omit<Commit, 'tree' | 'parents'> & {
  tree: Oids
  parents?: Oids[]
}

/**
 * What writing objects needs from a graph: a read and an apply, nothing else.
 *
 * Narrower than `Graph` on purpose. The object index is the same code whether
 * the graph is in this process or behind an HTTP API — a Durable Object's
 * `/query` and `/apply` endpoints satisfy both of these — and a parameter that
 * demanded a whole `Graph` would have forced a remote caller to invent a
 * storage layer and a vocabulary it has no use for.
 */
export type Writes = Pick<Graph, 'read' | 'apply'>

/** Writing objects into one graph and one byte store. */
export type Index = {
  /** Keep a received object with its exact SHA-1 body and translated links. */
  receive: (object: Obj, children: Map<string, Oids>) => Promise<Oids>
  /** the git blob object over bytes the store already holds */
  blob: (sha: string) => Promise<Oids>
  /** a tree over children already written */
  tree: (children: Child[]) => Promise<Oids>
  /** The entries of an existing tree, with both object IDs. */
  children: (tree: Oids) => Promise<Child[]>
  /** a commit over a tree and parents already written */
  commit: (mint: Mint) => Promise<Oids>
  /** a whole deploy manifest, bottom up: every blob, every directory, and the
   * root tree it returns. Given the commit before it (`base`), only what
   * moved since is read or written. */
  files: (manifest: Files, base?: Base) => Promise<Oids>
}

/** The commit a manifest follows: its tree, and the manifest that tree was
 * made from. The tree may still be on its way, none where it could not be
 * read: the files that moved since are named while it comes. */
export type Base = { tree: Oids | Promise<Oids | undefined>; files: Files }

/** Resolve Git commits to their root trees in one batch. */
export let commitTrees = async (
  g: Pick<Writes, 'read'>,
  bytes: Blobs,
  commits: string[],
): Promise<Map<string, string>> => {
  let ids = [...new Set(commits)]
  let shas = await addresses(g, ids, 'commit')
  let trees = new Map<string, string>()
  await lanes(6)(ids, async (commit) => {
    let sha = shas.get(commit)
    let body = sha ? await bytes.get(sha) : undefined
    let tree = body && treeOf(body)
    if (!tree) throw new Error(`git: missing commit tree ${commit}`)
    trees.set(commit, tree)
  })
  return trees
}

/** Resolve a Git commit to its root tree. */
export let commitTree = async (
  g: Pick<Writes, 'read'>,
  bytes: Blobs,
  commit: string,
): Promise<string> => (await commitTrees(g, bytes, [commit])).get(commit)!

/** List the files below a tree, without reading any file bodies. */
export let listFiles = async (
  g: Pick<Writes, 'read'>,
  bytes: Blobs,
  tree: string,
): Promise<Files> => (await listTrees(g, bytes, [tree])).get(tree)!

/** Objects a caller holds in hand (a push's), with each blob's address, the
 * name its bytes are kept under (`carriedOf`). */
export type Carried = {
  objects: ReadonlyMap<string, Obj>
  addresses: ReadonlyMap<string, string>
}

/** One child of a tree as a walk reads it: a directory or a file. */
export type TreeItem = { name: string; oid: string; dir: boolean }

// The address each object's bytes are kept under, by object id: a hundred ids
// to a read, and the reads sent together.
let addresses = async (
  g: Pick<Writes, 'read'>,
  ids: string[],
  type?: Kind,
) => {
  let objects = type == null ? line`.${GITOBJ}` : line`.${GITOBJ}.type=${type}`
  let chunks = []
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100))
  let rows = await Promise.all(
    chunks.map((part) =>
      g.read(line`${sub(objects)}&.${BLOB}&.entity.eid=${part}`)
    ),
  )
  let shas = new Map<string, string>()
  for (let row of rows.flat()) {
    let sha = (row[BLOB] as Comp).sha
    if (typeof sha == 'string') shas.set(row.entity.eid, sha)
  }
  return shas
}

let entriesOf = (body: Uint8Array): TreeItem[] =>
  treeEntries(body).map((child) => ({
    name: child.name,
    oid: child.oid,
    dir: child.mode == DIR,
  }))

/** Trees already read, as {@link treesRead} keeps them. */
export type TreesRead = {
  get: (tree: string) => TreeItem[] | undefined
  set: (tree: string, entries: TreeItem[]) => void
}

/** The entries of trees already read, by object id, the newest `most`. A
 * tree's id is the digest of its body, so what one read says stands for good,
 * whichever store it came from: a process that keeps one and hands it to
 * {@link listTrees} and {@link diffTrees} reads each tree once. */
export let treesRead = (most = 4_000): TreesRead => {
  let held = new Map<string, TreeItem[]>()
  return {
    get: (tree) => held.get(tree),
    set: (tree, entries) => {
      held.set(tree, entries)
      if (held.size > most) held.delete(held.keys().next().value!)
    },
  }
}

// The entries of each of these trees, those `read` holds from there and the
// rest by their addresses and bodies, six bodies at a time; and the addresses
// of `files`, asked in the same read.
let treesAt = async (
  g: Pick<Writes, 'read'>,
  bytes: Blobs,
  trees: string[],
  read?: TreesRead,
  files: string[] = [],
) => {
  let entries = new Map<string, TreeItem[]>()
  let unread = []
  for (let tree of new Set(trees)) {
    let held = read?.get(tree)
    if (held) entries.set(tree, held)
    else unread.push(tree)
  }
  let ids = [...unread, ...files]
  let shas = ids.length ? await addresses(g, ids) : new Map<string, string>()
  await lanes(6)(unread, async (tree) => {
    let sha = shas.get(tree)
    let body = sha && await bytes.get(sha)
    if (!body) throw new Error(`git: missing tree body ${tree}`)
    let children = entriesOf(body)
    entries.set(tree, children)
    read?.set(tree, children)
  })
  return { entries, shas }
}

/** The files below each of several trees, without reading any file bodies.
 * The trees are walked together, a level at a time, so a directory or file
 * they share is read once: an app's versions share most of theirs, and twenty
 * of them cost about what one does. An object `carried` holds is read from
 * there and not the graph, so a pushed tree lists before it is stored. */
export let listTrees = async (
  g: Pick<Writes, 'read'>,
  bytes: Blobs,
  trees: string[],
  carried?: Carried,
  read?: TreesRead,
): Promise<Map<string, Files>> => {
  let shas = new Map<string, string>()
  let entries = new Map<string, TreeItem[]>()
  let dirs = new Set(trees)
  let next = new Set(trees)
  let held = (id: string) => carried?.objects.get(id)
  while (next.size) {
    let ids = [...next]
    next = new Set()
    let files = ids.filter((id) => !dirs.has(id))
    for (let id of files) {
      let address = carried?.addresses.get(id)
      if (address) shas.set(id, address)
    }
    let walked = await treesAt(
      g,
      bytes,
      ids.filter((id) => dirs.has(id) && !held(id)),
      read,
      files.filter((id) => !held(id)),
    )
    for (let id of files) {
      let sha = walked.shas.get(id)
      if (sha) shas.set(id, sha)
    }
    let missing = files.find((id) => !shas.has(id))
    if (missing) throw new Error(`git: missing object ${missing}`)
    for (let tree of ids.filter((id) => dirs.has(id))) {
      let body = held(tree)?.bytes
      let children = body ? entriesOf(body) : walked.entries.get(tree)!
      entries.set(tree, children)
      for (let child of children) {
        if (child.dir) dirs.add(child.oid)
        if (!shas.has(child.oid) && !entries.has(child.oid)) {
          next.add(child.oid)
        }
      }
    }
  }
  let under = (tree: string, path: string): [string, string][] =>
    entries.get(tree)!.flatMap((e) =>
      e.dir
        ? under(e.oid, path + e.name + '/')
        : [[path + e.name, shas.get(e.oid)!] as [string, string]]
    )
  return new Map(trees.map((t) => [t, Object.fromEntries(under(t, ''))]))
}

/** The paths one tree added, changed and removed over another. */
export type Changes = { added: string[]; changed: string[]; removed: string[] }

/** What each pair of trees changed, the tree before (null for none) to the
 * tree after. A directory both hold the same is the same all the way down, so
 * only the directories that differ are read, and no file's row at all: a file
 * named by the same object id is the same file. The pairs are walked together,
 * a level at a time, so a directory several of them reach is read once.
 *
 * ```ts
 * // let [d] = await diffTrees(g, bytes, [[v1.tree, v2.tree]])
 * // d.changed // ['index.html']
 * ```
 */
export let diffTrees = async (
  g: Pick<Writes, 'read'>,
  bytes: Blobs,
  pairs: [before: string | null, after: string][],
  read?: TreesRead,
): Promise<Changes[]> => {
  type Step = { n: number; path: string; a: string | null; b: string | null }
  let entries = new Map<string, TreeItem[]>()
  let out: Changes[] = pairs.map(() => ({
    added: [],
    changed: [],
    removed: [],
  }))
  let steps: Step[] = pairs.flatMap(([a, b], n) =>
    a == b ? [] : [{ n, path: '', a, b }]
  )
  while (steps.length) {
    let ids = [
      ...new Set(
        steps.flatMap((s) => [s.a, s.b]).filter((t): t is string =>
          !!t && !entries.has(t)
        ),
      ),
    ]
    for (let [tree, children] of (await treesAt(g, bytes, ids, read)).entries) {
      entries.set(tree, children)
    }
    let named = (tree: string | null) =>
      new Map((tree ? entries.get(tree)! : []).map((e) => [e.name, e]))
    let next: Step[] = []
    for (let { n, path, a, b } of steps) {
      let [was, now] = [named(a), named(b)]
      let d = out[n]
      for (let name of new Set([...was.keys(), ...now.keys()])) {
        let x = was.get(name), y = now.get(name), at = path + name
        if (x && y && x.oid == y.oid && x.dir == y.dir) continue
        if (x?.dir || y?.dir) {
          next.push({
            n,
            path: at + '/',
            a: x?.dir ? x.oid : null,
            b: y?.dir ? y.oid : null,
          })
        }
        let file = (e?: TreeItem) => !!e && !e.dir
        if (file(x)) (file(y) ? d.changed : d.removed).push(at)
        else if (file(y)) d.added.push(at)
      }
    }
    steps = next
  }
  for (let d of out) for (let paths of Object.values(d)) paths.sort()
  return out
}

/**
 * Each object's SHA-256 id by its SHA-1 id, for those of `oids` the graph
 * holds: the compat keys off them, a hundred at a time. Asked by the key's
 * own index on `key.of`, so it reads one row per object named.
 */
export let names = async (
  g: Pick<Writes, 'read'>,
  oids: string[],
): Promise<Map<string, string>> => {
  let out = new Map<string, string>()
  let unique = [...new Set(oids)]
  for (let i = 0; i < unique.length; i += 100) {
    let part = unique.slice(i, i + 100)
    for (let b of await g.read(line`.key.of=${part}&?${COMPAT}`)) {
      let name = b[COMPAT] && valueOf(b)
      if (name) out.set(String((b.key as { of: string }).of), name)
    }
  }
  return out
}

// Whether two directories hold the same files under the same names, all the
// way down: such a directory is the tree it was.
let same = (a: Dir, b: Dir): boolean =>
  a.files.size == b.files.size && a.dirs.size == b.dirs.size &&
  [...a.files].every(([name, sha]) => b.files.get(name) == sha) &&
  [...a.dirs].every(([name, d]) => {
    let was = b.dirs.get(name)
    return !!was && same(d, was)
  })

/**
 * The entity id of a retained tree link to one child, derived from the string
 * `tree_entry|<tree>|<name>`.
 *
 * Not @yaks/edge's own derivation, for a reason a duplicate file makes
 * obvious: two names in one tree may point at one blob (two empty files, say),
 * and `from|relation|to` is the same string for both, so one link would
 * overwrite the other. Within a tree it is the name that is unique, so the
 * name is what the id is derived from.
 */
export let entryEid = (tree: Eid, name: string): Eid =>
  derivedEid(`${TREE_ENTRY}|${tree}|${name}`)

let sha256 = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))

let ids = async (
  type: Kind,
  body: Uint8Array,
  body256 = body,
): Promise<Oids> => {
  let [one, two] = await Promise.all([oid(type, body), oid256(type, body256)])
  return { oid: one, oid256: two }
}

/**
 * An object index over a graph that carries this package's components and a
 * @yaks/blob store that holds the bytes.
 *
 * ```ts
 * // let git = index(g, store)
 * // let tree = await git.files({ 'index.html': sha })
 * // let head = await git.commit({ tree, author, committer, message: 'deploy 1' })
 * ```
 */
export let index = (
  g: Writes,
  store: Blobs,
  buffered = false,
  inHand?: ReadonlyMap<string, Uint8Array>,
  eager = false,
): Index & { flush: () => Promise<void> } => {
  // Stores a body we built, under its own address. A blob object's bytes are
  // already in the store under that same address, which is why this is only
  // ever called for trees and commits.
  let put = async (body: Uint8Array<ArrayBuffer>): Promise<string> => {
    let sha = await sha256(body)
    await store.put(sha, body)
    return sha
  }

  // The row every object gets, plus its SHA-256 object id and parent edges.
  let rows = (
    oids: Oids,
    type: Kind,
    size: number,
    sha: string,
    walk: Bundle[] = [],
  ): Bundle[] => [
    {
      entity: { eid: oids.oid },
      [GITOBJ]: { type, size },
      [BLOB]: { sha },
    },
    keyed(COMPAT, oids.oid, oids.oid256),
    ...walk,
  ]

  type Pending = {
    oid: string
    bytes: number
    check: boolean
    save: () => Bundle[] | Promise<Bundle[]>
  }
  let pending = new Map<string, Pending>()
  let known = new Set<string>()
  let held = 0
  // Find the objects already stored with one graph read; only new objects
  // are named in the graph, and their bodies land before the graph names them. A
  // release's batch (its app's tree and commit, its space's two trees and
  // commit) is a put or two each, all sent at once: a Worker holds those past
  // its six open connections until one closes, so more lanes cost nothing,
  // where three made a second round of puts behind the first.
  //
  // `eager` asks nothing first: it puts every body and writes every row. A
  // body is stored under its own address and a row is named for it, so
  // putting or writing one already there changes nothing, and the graph drops
  // a row it already holds inside the write (@yaks/graph unchanged.ts). A
  // draft's commit and tree are a few hundred bytes, and a read ahead of the
  // write held every draft write on the one git store twice (T-5250, T-5249).
  // Otherwise only what the read did not find is put.
  let publish = async () => {
    let batch = [...pending.values()]
    let saved = new Map<string, Bundle[]>()
    let save = (some: Pending[]) =>
      lanes(6)(some, async (p) => {
        saved.set(p.oid, await p.save())
      })
    let fresh = batch
    if (eager) await save(batch)
    else {
      let checks = batch.filter((p) => p.check).map((p) => p.oid)
      let found = checks.length
        ? await g.read(line`.${GITOBJ}&.entity.eid=${checks}`)
        : []
      let exists = new Set(found.map((b) => b.entity.eid))
      fresh = batch.filter((p) => !exists.has(p.oid))
      await save(fresh)
    }
    let written = fresh.flatMap((p) => saved.get(p.oid)!)
    if (written.length) await g.apply(written)
    for (let p of batch) {
      pending.delete(p.oid)
      known.add(p.oid)
      held -= p.bytes
    }
  }
  let flushing: Promise<void> | undefined
  let flush = (): Promise<void> =>
    flushing ??= (async () => {
      while (pending.size) await publish()
    })().finally(() => flushing = undefined)
  let queue = (p: Pending): void | Promise<void> => {
    if (!known.has(p.oid) && !pending.has(p.oid)) {
      pending.set(p.oid, p)
      held += p.bytes
    }
    if (pending.size >= 100 || held >= 8 * 1024 ** 2) return flush()
  }

  let write = async (
    oids: Oids,
    type: Kind,
    body: Uint8Array<ArrayBuffer>,
    walk: Bundle[] = [],
    body256?: Uint8Array<ArrayBuffer>,
  ): Promise<Oids> => {
    let save = async () => {
      let [sha] = await Promise.all([
        put(body),
        body256 ? put(framed(type, body256)) : undefined,
      ])
      return rows(oids, type, body.length, sha, walk)
    }
    if (buffered) {
      await queue({
        oid: oids.oid,
        bytes: body.length + (body256?.length ?? 0),
        check: true,
        save,
      })
      return oids
    }
    // The object and its links are one atomic graph write. Its digest names
    // immutable bytes, so finding it also means its keys and links stand.
    if ((await g.read(line`.${GITOBJ}&.entity.eid=${oids.oid}`)).length) {
      return oids
    }
    await g.apply(await save())
    return oids
  }

  // A manifest's files are independent. Read their existing names in bounded
  // batches and write new names together, so a large deploy does not make two
  // serial graph round trips for every file it already committed before.
  let blobs = async (shas: string[]): Promise<Map<string, Oids>> => {
    let out = new Map<string, Oids>()
    let unique = [...new Set(shas)]
    // Bytes the caller has in hand are named from them, and their rows wait
    // in the batch, whose one read before it publishes finds those already
    // stored: no read of their own goes ahead of the tree that names them.
    if (buffered && inHand?.size) {
      let mine = unique.filter((sha) => inHand.has(sha))
      unique = unique.filter((sha) => !inHand.has(sha))
      for (let sha of mine) {
        let bytes = inHand.get(sha)!
        let oids = await ids('blob', bytes)
        await queue({
          oid: oids.oid,
          bytes: 0,
          check: true,
          save: () => rows(oids, 'blob', bytes.length, sha),
        })
        out.set(sha, oids)
      }
    }
    for (let i = 0; i < unique.length; i += 100) {
      let part = unique.slice(i, i + 100)
      let found = await g.read(line`.gitobj.type=blob&.blob.sha=${part}`)
      let byId = await names(g, found.map((b) => b.entity.eid))
      for (let b of found) {
        let sha = String((b[BLOB] as { sha: string }).sha)
        let oid256 = byId.get(b.entity.eid)
        if (oid256) out.set(sha, { oid: b.entity.eid, oid256 })
      }
      let fresh = []
      let unseen = part.filter((sha) => !out.has(sha))
      for (let i = 0; i < unseen.length; i += 6) {
        fresh.push(
          ...await Promise.all(
            unseen.slice(i, i + 6).map(async (sha) => ({
              sha,
              ...await nameBlob(store, sha),
            })),
          ),
        )
      }
      if (fresh.length) {
        if (buffered) {
          for (let { sha, size, oids } of fresh) {
            await queue({
              oid: oids.oid,
              bytes: 0,
              check: false,
              save: () => rows(oids, 'blob', size, sha),
            })
          }
        } else {
          await g.apply(
            fresh.flatMap(({ sha, size, oids }) =>
              rows(oids, 'blob', size, sha)
            ),
          )
        }
        for (let { sha, oids } of fresh) out.set(sha, oids)
      }
    }
    return out
  }

  // The Git blob object over these bytes. A manifest that repeats a file, or
  // a second version of the same app, reads a row instead of the bytes.
  let blob = async (sha: string): Promise<Oids> =>
    (await blobs([sha])).get(sha)!

  let tree = async (children: Child[]): Promise<Oids> => {
    let body = treeBody(children)
    let body256 = treeBody(children.map((c) => ({ ...c, oid: c.oid256 })))
    let oids = await ids('tree', body, body256)
    return write(oids, 'tree', body, [], body256)
  }

  let commit = async (mint: Mint): Promise<Oids> => {
    let parents = mint.parents ?? []
    let body = commitBody({
      ...mint,
      tree: mint.tree.oid,
      parents: parents.map((p) => p.oid),
    })
    let body256 = commitBody({
      ...mint,
      tree: mint.tree.oid256,
      parents: parents.map((p) => p.oid256),
    })
    let oids = await ids('commit', body, body256)
    return write(
      oids,
      'commit',
      body,
      parents.map((p, i) => link(oids.oid, PARENT, p.oid, i)),
    )
  }

  let receive: Index['receive'] = async ({ type, bytes }, children) => {
    let body = concat([bytes])
    let named = (id: string) => {
      let child = children.get(id)
      if (!child) throw new Error(`git: missing compatibility ID for ${id}`)
      return child.oid256
    }
    if (type == 'tree') {
      let translated = treeBody(
        treeEntries(body).map((e) => ({
          ...e,
          oid: named(e.oid),
        })),
      )
      return write(
        await ids(type, body, translated),
        type,
        body,
        [],
        translated,
      )
    }
    if (type == 'commit') {
      let { parents } = commitParts(body)
      let translated = compatibleCommit(body, named)
      let oids = await ids(type, body, translated)
      return write(
        oids,
        type,
        body,
        parents.map((p, i) => link(oids.oid, PARENT, p, i)),
      )
    }
    return write(await ids(type, body), type, body)
  }

  // Both native Git tree bodies carry the same names in the same order, with
  // child ids in their own format. Read one object row, then bytes, regardless
  // of how many unchanged entries the directory contains.
  let readChildren = async (tree: Oids): Promise<Child[]> => {
    if (pending.has(tree.oid)) await flush()
    // The framed SHA-256 tree's byte address is its Git object id, so no
    // extra graph pointer is needed to find the other body's children, and
    // it is asked for beside the row that leads to the SHA-1 body.
    let framed = Promise.resolve(store.get(tree.oid256))
    framed.catch(() => {})
    let [row] = await g.read(line`.${GITOBJ}&?${BLOB}&.entity.eid=${tree.oid}`)
    let sha = String((row?.[BLOB] as Comp)?.sha ?? '')
    let body = sha && await store.get(sha)
    if (!body) throw new Error(`git: no bytes stored under ${sha}`)
    let one = treeEntries(body)
    let known: Map<string, string>
    let bytes = await framed
    if (bytes) {
      let start = bytes.indexOf(0) + 1
      let body256 = bytes.subarray(start)
      let prefix = header('tree', body256.length)
      if (start != prefix.length || prefix.some((b, i) => bytes[i] != b)) {
        throw new Error(`git: malformed tree frame for ${tree.oid256}`)
      }
      let two = treeEntries(body256, 32)
      if (
        one.length != two.length ||
        one.some((e, i) => e.name != two[i].name || e.mode != two[i].mode)
      ) throw new Error(`git: tree formats disagree for ${tree.oid}`)
      known = new Map(one.map((e, i) => [e.oid, two[i].oid]))
    } else {
      // Historical objects have only a SHA-1 body. Their compat keys supply
      // the other ids; the objects themselves are never rewritten.
      known = await names(g, one.map((e) => e.oid))
    }
    return one.map((e) => {
      let oid256 = known.get(e.oid)
      if (!oid256) throw new Error(`git: missing compatibility ID for ${e.oid}`)
      return { ...e, oid256 }
    })
  }

  // Bottom up: a directory has no id until every child under it has one.
  // Folded against what it was (`was`), a directory that stands is its old
  // tree, and a changed one takes each child that stands from its old
  // entries. The files that moved are named by their bytes (`fresh`).
  let fold = async (
    at: Dir,
    fresh: Map<string, Oids>,
    was?: { dir: Dir; oids: Oids },
    read?: Child[],
  ): Promise<Oids> => {
    if (was && same(at, was.dir)) return was.oids
    let held = new Map(
      was ? (read ?? await readChildren(was.oids)).map((e) => [e.name, e]) : [],
    )
    let stood = (name: string, sha?: string) =>
      held.has(name) &&
      (sha == null ? was?.dir.dirs.has(name) : was?.dir.files.get(name) == sha)
    let children: Child[] = []
    for (let [name, sha] of at.files) {
      let oids = (stood(name, sha) && held.get(name)) || fresh.get(sha) ||
        await blob(sha)
      children.push({ name, mode: FILE, ...oids })
    }
    for (let [name, dir] of at.dirs) {
      let oids = stood(name) && held.get(name)
      let before = oids ? { dir: was!.dir.dirs.get(name)!, oids } : undefined
      children.push({ name, mode: DIR, ...await fold(dir, fresh, before) })
    }
    return tree(children)
  }

  return {
    flush,
    receive,
    blob,
    tree,
    children: readChildren,
    commit,
    files: async (m, base) => {
      let at = nest(m)
      let dir = base && nest(base.files)
      // The base's root entries are read while the moved files are named:
      // neither waits on the other.
      let tree = Promise.resolve(base?.tree)
      let root = tree.then((oids) =>
        oids && dir && !same(at, dir) ? readChildren(oids) : undefined
      )
      root.catch(() => {})
      let [fresh, oids] = await Promise.all([
        blobs(
          Object.entries(m).filter(([path, sha]) => base?.files[path] != sha)
            .map(([, sha]) => sha),
        ),
        tree,
      ])
      // A base whose tree could not be read is followed by nothing.
      if (base && !oids) fresh = await blobs(Object.values(m))
      return fold(at, fresh, oids && { dir: dir!, oids }, await root)
    },
  }
}

let nameBlob = async (store: Blobs, sha: string) => {
  if (store.open) {
    let opened = await store.open(sha)
    if (!opened) throw new Error(`git: no bytes stored under ${sha}`)
    let { size } = opened
    let one = sha1()
    let two = hasher()
    let prefix = header('blob', size)
    one.update(prefix)
    two.add(prefix)
    let measured = 0
    for await (let part of await opened.read()) {
      measured += part.byteLength
      one.update(part)
      two.add(part)
    }
    if (measured != size) throw new Error(`git: truncated blob ${sha}`)
    return {
      size,
      oids: { oid: hex(one.digest()), oid256: two.end(prefix.length + size) },
    }
  }
  let bytes = await store.get(sha)
  if (!bytes) throw new Error(`git: no bytes stored under ${sha}`)
  return { size: bytes.length, oids: await ids('blob', bytes) }
}
