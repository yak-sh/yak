// What a clone has to carry: every object reachable from the commits a client
// asked for, each one once, and the bytes of each — the other half of a
// packfile, which ./pack.ts writes without looking anything up.
//
// Two walks and a read. Commits are followed along `parent` edges; trees and
// a commit's own tree are read from their immutable bodies (`treeEntries`,
// ./tree.ts; `treeOf`, ./commit.ts). Each entry's mode says whether its child
// is a tree or a blob, without another query of the object index. Each
// object is listed once: the same tree under two commits, or one blob under
// two names, is one entry in the packfile.
//
// A `have` is subtraction, not negotiation. Everything the client reports it
// holds is walked first into the same seen set, so those objects are simply
// absent from the answer. One round, no deltas, no shallow clones: a first
// clone is the full reachable set, and a fetch after it is the difference
// (D-34943). A `have` naming an object this graph never held is ignored — the
// client may hold objects we do not.
//
// The frontier is read in batches because a query's any-of list becomes bound
// parameters and a database limits how many there may be. The commit walk
// follows the parent relation in the graph on the other side of that door.

import { type Blobs, streamOf } from '@yaks/blob'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { type Line, line } from '@yaks/query'
import { WALK_LIMIT } from '@yaks/query/core'
import { commitParts, treeOf } from './commit.ts'
import { BLOB, GITOBJ, PARENT } from './comp.ts'
import type { Kind } from './oid.ts'
import { type Obj, pack } from './pack.ts'
import { DIR, treeEntries } from './tree.ts'

/**
 * What reading objects needs from a graph: a read, and nothing else — the read
 * half of {@link Writes}, for the same reason (./index.ts). A packfile is
 * served wherever the request arrived, which may be nowhere near the graph.
 */
export type Reads = Pick<Graph, 'read'>

/** Reading a graph's Git objects out, in the order a packfile lists them. */
export type Objects = {
  /** every object these commits need, each once: commits, then trees, then
   * blobs — minus whatever the client already has */
  reach: (wants: string[], haves?: string[]) => Promise<string[]>
  /** objects in the ref tips' snapshots, without walking prior commits */
  snapshots?: (tips: string[]) => Promise<string[]>
  /** Common commits offered by the client during fetch negotiation. */
  common?: (wants: string[], haves: string[]) => Promise<string[]>
  /** those objects' bytes, one at a time, in the order given */
  read: (oids: string[]) => AsyncIterable<Obj>
  /** both at once: the packfile that a clone of these commits consists of */
  pack: (
    wants: string[],
    haves?: string[],
  ) => Promise<ReadableStream<Uint8Array>>
}

/** The outgoing links of every object reachable from a commit. */
export type Catalog = Map<string, string[]>

export let reachable = (from: Catalog, roots: string[]): Set<string> => {
  let found = new Set<string>()
  let next = [...roots]
  while (next.length) {
    let oid = next.pop()!
    let links = from.get(oid)
    if (!links || found.has(oid)) continue
    found.add(oid)
    for (let link of links) next.push(link)
  }
  return found
}

export type Membership = (oids: string[]) => Promise<Set<string>>

export type History = Objects & {
  additions?: (tip: string, held: Membership) => Promise<{
    links: Catalog
    met: Set<string>
  }>
  catalog: (tip: string, prior?: Catalog) => Promise<Catalog>
  packObjects: (
    oids: string[],
    prior?: Parameters<typeof pack>[2],
  ) => ReadableStream<Uint8Array>
}

type IndexedHistory = History & {
  /** The bodies of a tip and its ancestors, except those `held` names. */
  commits: (
    tip: string,
    held?: { has: (oid: string) => boolean },
  ) => Promise<Map<string, Uint8Array>>
}

// How many ids go into one query's any-of list.
let BITE = 100

let comp = (b: Bundle, name: string): Comp => (b[name] ?? {}) as Comp

/** Where an object's bytes are kept, what it is and how big. */
type Indexed = { sha: string; type: Kind; size: number }

/** An object reader over a graph that carries this package's components and
 * the @yaks/blob store that holds the bytes — the same pair the index writes
 * to. */
export let objects = (
  g: Reads,
  store: {
    get: (sha: string, kind: Kind) => ReturnType<Blobs['get']>
    open?: (sha: string, kind: Kind) => ReturnType<NonNullable<Blobs['open']>>
  },
): IndexedHistory => {
  // One query per batch of the frontier, with the results appended.
  let some = async (
    query: (list: string[]) => Line,
    oids: string[],
  ): Promise<Bundle[]> => {
    let out: Bundle[] = []
    for (let i = 0; i < oids.length; i += BITE) {
      out.push(...await g.read(query(oids.slice(i, i + BITE))))
    }
    return out
  }

  // Each object's index row, as this reader has read it: an object's id names
  // its content, so its row never changes, and a walk that reads an object
  // to follow its links leaves the row for the pack that carries it.
  let known = new Map<string, Indexed>()

  // The type of each of these objects — and, by absence, which we never had.
  let kinds = async (oids: string[]): Promise<Map<string, Kind>> => {
    let unread = oids.filter((oid) => !known.has(oid))
    let read = new Map(
      (await some((l) => line`.${GITOBJ}&.entity.eid=${l}`, unread))
        .map((r) => [r.entity.eid, comp(r, GITOBJ).type as Kind]),
    )
    return new Map(oids.flatMap((oid) => {
      let type = known.get(oid)?.type ?? read.get(oid)
      return type ? [[oid, type]] : []
    }))
  }

  let ancestors = async (tip: string): Promise<string[]> => {
    let rows = await g.read(line`.gitobj&.parent<-${tip}&.limit=${WALK_LIMIT}`)
    let ids = rows.map((r) => r.entity.eid)
    if (ids.length < WALK_LIMIT) return ids
    // A capped query may have stopped at any boundary. Follow only the
    // edges that leave the set it returned, then repeat at those parents.
    let covered = new Set([tip, ...ids])
    let edges = await some(
      (l) => line`.${PARENT}&.edge.from=${l}`,
      [...covered],
    )
    let next = new Set(edges.map((r) => String(comp(r, 'edge').to)))
    for (let id of next) {
      if (!covered.has(id)) ids.push(id, ...await ancestors(id))
    }
    return ids
  }

  async function* indexed(oids: string[]) {
    for (let i = 0; i < oids.length; i += BITE) {
      let bite = oids.slice(i, i + BITE)
      // `?blob` is not decoration: a query returns the components it names,
      // and a graph reached over @yaks/api's read endpoint returns exactly
      // those — so a read that asked only for `.gitobj` came back with rows
      // that did not include where the bytes were, and every object was
      // reported missing.
      let unread = bite.filter((oid) => !known.has(oid))
      for (
        let row of await some(
          (l) => line`.${GITOBJ}&?${BLOB}&.entity.eid=${l}`,
          unread,
        )
      ) {
        let { type, size } = comp(row, GITOBJ)
        known.set(row.entity.eid, {
          sha: String(comp(row, BLOB).sha),
          type: type as Kind,
          size: Number(size),
        })
      }
      yield bite.map((oid) => {
        let row = known.get(oid)
        if (!row) throw new Error(`git: no object ${oid}`)
        return row
      })
    }
  }

  let bytesOf = async (sha: string, type: Kind) => {
    let bytes = await store.get(sha, type)
    if (!bytes) throw new Error(`git: no bytes stored under ${sha}`)
    return bytes
  }

  async function* read(oids: string[]): AsyncIterable<Obj> {
    let width = 6
    for await (let bite of indexed(oids)) {
      for (let at = 0; at < bite.length; at += width) {
        let group = bite.slice(at, at + width)
        yield* await Promise.all(group.map(async ({ type, sha }) => ({
          type,
          bytes: await bytesOf(sha, type),
        })))
      }
    }
  }

  async function* streamed(oids: string[]) {
    for await (let bite of indexed(oids)) {
      for (let { type, sha, size } of bite) {
        yield {
          type,
          size,
          body: async () => {
            if (!store.open) return streamOf(await bytesOf(sha, type)).stream
            let object = await store.open(sha, type)
            if (!object) throw new Error(`git: no bytes stored under ${sha}`)
            return object.read()
          },
        }
      }
    }
  }

  let packObjects: History['packObjects'] = (oids, prior) =>
    pack(oids.length + (prior?.count ?? 0), streamed(oids), prior)

  // Walk immutable bodies only up to the packed frontier. A held tree
  // covers its whole subtree, and a held commit covers its entire ancestry.
  let additions: NonNullable<History['additions']> = async (tip, held) => {
    let links: Catalog = new Map()
    let met = new Set<string>()
    let seen = new Set<string>()
    let front = async (oids: string[]) => {
      let fresh = oids.filter((oid) => !seen.has(oid) && (seen.add(oid), true))
      let known = await held(fresh)
      for (let oid of known) met.add(oid)
      return fresh.filter((oid) => !known.has(oid))
    }
    let commits = [tip]
    let trees: string[] = []
    while (commits.length) {
      let batch = await front(commits)
      commits = []
      let at = 0
      for await (let obj of read(batch)) {
        let { tree, parents } = commitParts(obj.bytes)
        links.set(batch[at++], [tree, ...parents])
        trees.push(tree)
        for (let parent of parents) commits.push(parent)
      }
    }
    let blobs = new Set<string>()
    while (trees.length) {
      let batch = await front(trees)
      trees = []
      let at = 0
      for await (let obj of read(batch)) {
        let entries = treeEntries(obj.bytes)
        links.set(batch[at++], entries.map((e) => e.oid))
        for (let entry of entries) {
          if (entry.mode == DIR) trees.push(entry.oid)
          else blobs.add(entry.oid)
        }
      }
    }
    for (let oid of await front([...blobs])) links.set(oid, [])
    return { links, met }
  }

  // One graph walk gets the commit frontier; its bodies name the tree
  // frontier. Previously packed objects already carry their immutable links.
  let catalog = async (tip: string, prior: Catalog = new Map()) => {
    let links = new Map(prior)
    let commits = prior.has(tip) ? [] : [
      ...new Set([
        tip,
        ...await ancestors(tip),
      ]),
    ].filter((oid) => !links.has(oid))
    let trees = new Set<string>()
    let n = 0
    for await (let obj of read(commits)) {
      let { tree, parents } = commitParts(obj.bytes)
      links.set(commits[n++], [tree, ...parents])
      trees.add(tree)
    }
    while (trees.size) {
      let front = [...trees].filter((oid) => !links.has(oid))
      trees.clear()
      let at = 0
      for await (let obj of read(front)) {
        let entries = treeEntries(obj.bytes)
        links.set(front[at++], entries.map((e) => e.oid))
        for (let entry of entries) {
          if (entry.mode == DIR) trees.add(entry.oid)
          else if (!links.has(entry.oid)) links.set(entry.oid, [])
        }
      }
    }
    let all = reachable(links, [tip])
    let out: Catalog = new Map()
    for (let oid of all) {
      let children = links.get(oid)!
      if (children.some((child) => !all.has(child))) {
        throw new Error(`git: incomplete history at ${oid}`)
      }
      out.set(oid, children)
    }
    return out
  }

  // The walk itself. `seen` comes in holding what the client has and goes out
  // holding that plus every object this answer lists.
  let walk = async (
    roots: string[],
    seen: Set<string>,
    history = true,
  ): Promise<string[]> => {
    let fresh = (oids: string[]) =>
      oids.filter((o) => !seen.has(o) && (seen.add(o), true))
    let kind = await kinds(roots)
    let missing = roots.find((o) => !kind.has(o))
    if (missing) throw new Error(`git: no object ${missing}`)

    let found = fresh(roots.filter((o) => kind.get(o) == 'commit'))
    if (history) {
      for (let tip of [...found]) found.push(...fresh(await ancestors(tip)))
    }

    // A commit's tree is in its body; a `want` that is a tree is its own root.
    let tops = roots.filter((o) => kind.get(o) == 'tree')
    for await (let o of read(found)) {
      let tree = treeOf(o.bytes)
      if (tree) tops.push(tree)
    }

    let blobs = fresh(roots.filter((o) => kind.get(o) == 'blob'))
    let front = fresh(tops)
    while (front.length) {
      found.push(...front)
      let next: string[] = []
      for await (let tree of read(front)) {
        for (let entry of treeEntries(tree.bytes)) {
          if (seen.has(entry.oid)) continue
          seen.add(entry.oid)
          if (entry.mode == DIR) next.push(entry.oid)
          else blobs.push(entry.oid)
        }
      }
      front = next
    }
    return [...found, ...blobs]
  }

  let reach = async (wants: string[], haves: string[] = []) => {
    let seen = new Set<string>()
    // Only the haves we recognise: a client may hold objects we never had.
    if (haves.length) await walk([...(await kinds(haves)).keys()], seen)
    return walk(wants, seen)
  }

  return {
    commits: async (tip, held) => {
      let ids = [...new Set([tip, ...await ancestors(tip)])]
        .filter((oid) => !held?.has(oid))
      let found = new Map<string, Uint8Array>()
      let i = 0
      for await (let object of read(ids)) found.set(ids[i++], object.bytes)
      return found
    },
    additions,
    catalog,
    common: async (wants, haves) => {
      let known = new Set(wants)
      for (let want of wants) {
        for (let parent of await ancestors(want)) known.add(parent)
      }
      return haves.filter((oid) => known.has(oid))
    },
    reach,
    snapshots: (tips) => walk(tips, new Set(), false),
    read,
    packObjects,
    pack: async (wants, haves) => packObjects(await reach(wants, haves)),
  }
}
