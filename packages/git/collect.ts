// Removing the objects nothing names any more. Objects are shared by content
// across repositories, so one goes only when no standing root reaches it.
//
// It takes two passes, at least `wait` apart. The first marks an object
// `unreached`; a writer reads a marked object as absent and writes it again,
// which clears the mark (./index.ts). The second walks the standing roots
// again, clears the mark of whatever is reached now, and removes the rest. So
// an object a push or a release came to name between the two is kept.
//
// The emptied entity keeps its mark for another `wait`, so a write that began
// before its bytes went still meets the mark and stores them again.
//
// Rows go before bytes, commits before trees, so a reader never finds a commit
// whose tree is gone. An object's entity keeps the bucket keys it still owes
// until they are deleted, so a removal cut off anywhere is finished by the
// next pass.
import type { Objects as Bucket } from '@yaks/blob'
import { lanes } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { keyEid, valueOf } from '@yaks/key'
import { line, sub } from '@yaks/query'
import { commitParts } from './commit.ts'
import { BLOB, COMPAT, GITOBJ, UNREACHED } from './comp.ts'
import type { Writes } from './index.ts'
import type { Objects } from './objects.ts'
import type { Kind } from './oid.ts'
import { DIR, treeEntries } from './tree.ts'

/** Where a walk starts: commits, and trees named without a commit. */
export type Roots = { commits: string[]; trees: string[] }

/** One stored object, as the keys of its bytes are worked out from it. */
export type Stored = { oid: string; oid256?: string; type: Kind; sha: string }

let BITE = 100
let PAGE = 500

let comp = (b: Bundle, name: string): Comp => (b[name] ?? {}) as Comp

let bites = <T>(items: T[]): T[][] =>
  Array.from(
    { length: Math.ceil(items.length / BITE) },
    (_, i) => items.slice(i * BITE, (i + 1) * BITE),
  )

/** Every object `roots` reach, with its type: commits, then trees, then blobs.
 * What `except` holds is left out with all it reaches. `present` picks the
 * objects of a frontier that are still stored; without it a missing object
 * throws, so a walk that answers has read everything. */
export let reached = async (
  from: Pick<Objects, 'read'>,
  roots: Roots,
  except: { has: (oid: string) => boolean } = new Set(),
  present: (oids: string[]) => Promise<string[]> = (oids) =>
    Promise.resolve(oids),
): Promise<Map<string, Kind>> => {
  let found = new Map<string, Kind>()
  let take = (type: Kind, oids: string[]) =>
    oids.filter((oid) =>
      !except.has(oid) && !found.has(oid) && !!found.set(oid, type)
    )
  let still = async (oids: string[]) => {
    let kept = new Set(await present(oids))
    for (let oid of oids) if (!kept.has(oid)) found.delete(oid)
    return oids.filter((oid) => kept.has(oid))
  }
  let front = await still(take('commit', roots.commits))
  let tops = [...roots.trees]
  while (front.length) {
    let next: string[] = []
    for await (let { bytes } of from.read(front)) {
      let { tree, parents } = commitParts(bytes)
      tops.push(tree)
      next.push(...take('commit', parents))
    }
    front = await still(next)
  }
  let blobs: string[] = []
  front = await still(take('tree', tops))
  while (front.length) {
    let next: string[] = []
    for await (let { bytes } of from.read(front)) {
      for (let { oid, mode } of treeEntries(bytes)) {
        if (mode == DIR) next.push(...take('tree', [oid]))
        else blobs.push(oid)
      }
    }
    front = await still(next)
  }
  await still(take('blob', blobs))
  return found
}

/** What a pass did, in objects. */
export type Collected = {
  standing: number
  marked: number
  cleared: number
  removed: number
}

/** The store to collect from. `keys` names every bucket key holding an
 * object's own bytes, `prefix` what they all start with, and `purge` erases
 * the saved copies of deleted rows. */
export type Collecting = {
  objects: Writes
  from: Pick<Objects, 'read'>
  bucket: Pick<Bucket, 'delete' | 'put' | 'read' | 'uploaded'>
  prefix: string
  keys: (object: Stored) => string[]
  purge: (eids: string[]) => Promise<void>
}

/** The objects `owed` reaches that `standing` does not. */
export let loose = (
  { objects, from }: Pick<Collecting, 'objects' | 'from'>,
  owed: string[],
  standing: { has: (oid: string) => boolean },
): Promise<Map<string, Kind>> =>
  reached(from, { commits: owed, trees: [] }, standing, async (oids) => {
    let out: string[] = []
    for (let bite of bites(oids)) {
      let rows = await objects.read(line`.${GITOBJ}&.entity.eid=${bite}`)
      out.push(...rows.map((row) => row.entity.eid))
    }
    return out
  })

let markedRows = async (g: Writes): Promise<Bundle[]> => {
  let out: Bundle[] = []
  let after = line``
  for (;;) {
    let page = await g.read(
      line`.${UNREACHED}&?${GITOBJ}&?${BLOB}&.order=entity.eid&.limit=${PAGE}${
        sub(after)
      }`,
    )
    out.push(...page)
    if (page.length < PAGE) return out
    after = line`&.after=${page.at(-1)!.entity.eid}`
  }
}

let atOf = (row: Bundle) => String(comp(row, UNREACHED).at)
let guard = (row: Bundle) => ({ [UNREACHED]: { at: token(atOf(row)) } })

// These objects as they stand now, if still marked. A writer clears a mark
// whenever it writes the object, so each step reads its batch again and a
// batch a writer got into first is read once more.
let whileMarked = async (
  g: Writes,
  oids: string[],
  act: (rows: Bundle[]) => Promise<void>,
): Promise<void> => {
  for (let tries = 1;; tries++) {
    let rows = await g.read(
      line`.${UNREACHED}&?${GITOBJ}&?${BLOB}&.entity.eid=${oids}`,
    )
    if (!rows.length) return
    try {
      return await act(rows)
    } catch (error) {
      if (!(error instanceof Stale) || tries >= 5) throw error
    }
  }
}

// Take an object's rows away: its own components, its other id and its links
// to its parents. Its entity keeps the keys and the rows still to be erased.
let strip = async (at: Collecting, oids: string[]) => {
  let g = at.objects
  await whileMarked(g, oids, async (all) => {
    let rows = all.filter((row) => row[GITOBJ])
    if (!rows.length) return
    let ids = rows.map((row) => row.entity.eid)
    let [compat, links] = await Promise.all([
      g.read(line`.key.of=${ids}&?${COMPAT}`),
      g.read(line`.parent&.edge.from=${ids}`),
    ])
    let beside = new Map<string, string[]>()
    let owe = (oid: unknown, eid: string) =>
      beside.set(String(oid), [...beside.get(String(oid)) ?? [], eid])
    let named = new Map<string, string>()
    for (let row of compat) {
      let of = comp(row, 'key').of
      owe(of, row.entity.eid)
      let name = row[COMPAT] && valueOf(row)
      if (name) named.set(String(of), name)
    }
    for (let row of links) owe(comp(row, 'edge').from, row.entity.eid)
    await g.apply([
      ...rows.map((row) => {
        let oid = row.entity.eid
        return {
          entity: { eid: oid },
          [GITOBJ]: null,
          [BLOB]: null,
          [UNREACHED]: {
            keys: at.keys({
              oid,
              oid256: named.get(oid),
              type: comp(row, GITOBJ).type as Kind,
              sha: String(comp(row, BLOB).sha),
            }),
            rows: beside.get(oid) ?? [],
          },
          $was: guard(row),
        }
      }),
      ...[...beside.values()].flat().map((eid) => ({
        entity: { eid },
        $delete: true as const,
      })),
    ])
  })
}

// Delete the bytes stripped objects owe. Bytes a writer put back lately wait:
// the row that names them may be on its way. Bytes another object is stored
// under stay. A writer that cleared the mark while its bytes were going gets
// them back from here.
let empty = async (
  at: Collecting,
  oids: string[],
  now: number,
  recent: { has: (key: string) => boolean },
) => {
  let g = at.objects
  await whileMarked(g, oids, async (all) => {
    let rows = all.filter((row) =>
      !row[GITOBJ] && !comp(row, UNREACHED).emptied &&
      !owedKeys(row).some((key) => recent.has(key))
    )
    if (!rows.length) return
    let keys = [...new Set(rows.flatMap(owedKeys))]
    let shared = await sharing(g, keys.map((k) => k.slice(at.prefix.length)))
    let going = keys.filter((key) => !shared.has(key.slice(at.prefix.length)))
    let held = new Map<string, Uint8Array<ArrayBuffer>>()
    await lanes(6)(going, async (key) => {
      let bytes = await at.bucket.read(key)
      if (bytes) held.set(key, bytes)
    })
    await at.bucket.delete(going)
    try {
      await g.apply(rows.map((row) => ({
        entity: { eid: row.entity.eid },
        [UNREACHED]: { emptied: new Date(now).toISOString() },
        $was: guard(row),
      })))
    } catch (error) {
      await lanes(6)([...held], ([key, bytes]) => at.bucket.put(key, bytes))
      throw error
    }
  })
}

let owedKeys = (row: Bundle) => (comp(row, UNREACHED).keys ?? []) as string[]

// Which of these addresses an object still standing is stored under.
let sharing = async (g: Writes, shas: string[]): Promise<Set<string>> => {
  let out = new Set<string>()
  for (let bite of bites(shas)) {
    let [bodies, frames] = await Promise.all([
      g.read(line`.${GITOBJ}&.${BLOB}.sha=${bite}`),
      g.read(line`.key&.entity.eid=${bite.map((s) => keyEid(COMPAT, s))}`),
    ])
    for (let row of bodies) out.add(String(comp(row, BLOB).sha))
    let framed = new Set(frames.map((row) => row.entity.eid))
    for (let sha of bite) if (framed.has(keyEid(COMPAT, sha))) out.add(sha)
  }
  return out
}

// Forget objects whose bytes went `wait` ago or more: every write that was
// under way then has ended, so none can still need the mark.
let forget = async (
  at: Collecting,
  oids: string[],
  now: number,
  wait: number,
): Promise<number> => {
  let removed = 0
  await whileMarked(at.objects, oids, async (all) => {
    let rows = all.filter((row) => {
      let { emptied } = comp(row, UNREACHED)
      return !row[GITOBJ] && !!emptied &&
        now - Date.parse(String(emptied)) >= wait
    })
    if (!rows.length) return
    let beside = rows.flatMap((row) =>
      (comp(row, UNREACHED).rows ?? []) as string[]
    )
    if (beside.length) await at.purge(beside)
    await at.objects.apply(rows.map((row) => ({
      entity: { eid: row.entity.eid },
      $delete: true as const,
      $was: guard(row),
    })))
    await at.purge(rows.map((row) => row.entity.eid))
    removed += rows.length
  })
  return removed
}

/** One pass: mark what only `owed` reaches, and remove what an earlier pass,
 * `wait` ms ago or more, marked and nothing standing reaches still. Once it
 * answers, `owed` is marked and need not be given again. */
export let collect = async (
  at: Collecting,
  { roots, owed, now, wait }: {
    roots: Roots
    owed: string[]
    now: number
    wait: number
  },
): Promise<Collected> => {
  let g = at.objects
  let standing = await reached(at.from, roots)
  let marked = await markedRows(g)
  let back = marked.filter((row) => standing.has(row.entity.eid))
  for (let bite of bites(back)) {
    await g.apply(
      bite.map(({ entity }) => ({
        entity: { eid: entity.eid },
        [UNREACHED]: null,
      })),
    )
  }
  let gone = await loose(at, owed, standing)
  let was = new Set(marked.map((row) => row.entity.eid))
  let fresh = [...gone.keys()].filter((oid) => !was.has(oid))
  for (let bite of bites(fresh)) {
    await g.apply(
      bite.map((eid) => ({
        entity: { eid },
        [UNREACHED]: { at: new Date(now).toISOString() },
      })),
    )
  }
  let due = marked.filter((row) =>
    !standing.has(row.entity.eid) && now - Date.parse(atOf(row)) >= wait
  )
  let order = ['commit', 'tree', 'blob', 'tag']
  let typed = due.filter((row) => row[GITOBJ]).sort((a, b) =>
    order.indexOf(String(comp(a, GITOBJ).type)) -
    order.indexOf(String(comp(b, GITOBJ).type))
  )
  for (let bite of bites(typed)) {
    await strip(at, bite.map((row) => row.entity.eid))
  }
  let removed = 0
  if (due.length) {
    let recent = new Set(
      Object.entries(
        await at.bucket.uploaded(
          at.prefix,
          (_key, landed) => now - landed < wait,
        ),
      ).filter(([, landed]) => now - landed < wait).map(([key]) => key),
    )
    for (let bite of bites(due)) {
      let oids = bite.map((row) => row.entity.eid)
      await empty(at, oids, now, recent)
      removed += await forget(at, oids, now, wait)
    }
  }
  return {
    standing: standing.size,
    marked: fresh.length,
    cleared: back.length,
    removed,
  }
}
