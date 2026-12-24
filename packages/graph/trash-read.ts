// Saved deletions are read under the same visibility and outgoing policy as
// live entities. Reference predicates may consult live rows, while the saved
// group supplies the entities that were deleted together.
import { filter, type Index, Unsupported } from '@yaks/match'
import { type Bundle, dead, type Eid } from './bundle.ts'
import { Refused } from './errors.ts'
import type { Graph } from './graph.ts'
import type { Query, ReadOpts } from './storage.ts'
import type { Trash, TrashPage } from './trash.ts'

class Missing extends Error {
  constructor(readonly eid: Eid) {
    super(eid)
  }
}

let screened = async (
  graph: Graph,
  entry: Trash,
  opts: ReadOpts,
): Promise<Bundle[]> => {
  // A partial copy says nothing of the components its write left alone, so it
  // is judged as the row standing now with the saved values in place. Where
  // that row is gone, a scope over entities shows nothing of it.
  let parts = opts.visibility
    ? entry.bundles.filter((b) => b.$partial).map((b) => b.entity.eid)
    : []
  let live = new Map(
    (parts.length ? await graph.storage.get(parts) : [])
      .filter((b) => !dead(b)).map((b) => [b.entity.eid, b]),
  )
  let judged = (b: Bundle): Bundle =>
    b.$partial ? { ...live.get(b.entity.eid), ...b } : b
  let held = new Map<Eid, Bundle | undefined>(
    entry.bundles.map((b) => [b.entity.eid, judged(b)]),
  )
  let source: Index = {
    get list(): Bundle[] {
      throw new Refused('this trash read scope requires a whole-graph scan')
    },
    of: (eid) => {
      if (!held.has(eid)) throw new Missing(eid)
      return held.get(eid)
    },
  }
  let allows = (q: Query) => {
    let test = filter(q, graph.vocab, { exactIds: true, now: opts.now })
    return async (b: Bundle): Promise<boolean> => {
      for (;;) {
        try {
          return test(b, source)
        } catch (e) {
          if (!(e instanceof Missing)) throw e
          let [row] = await graph.storage.get([e.eid])
          held.set(e.eid, row)
        }
      }
    }
  }
  let entity = opts.visibility?.entity
  let seen = entity ? allows(entity) : () => true
  let aspects = Object.entries(opts.visibility?.components ?? {})
    .map(([name, q]) => [name, allows(q)] as const)
  let out: Bundle[] = []
  for (let b of entry.bundles) {
    if (entity && b.$partial && !live.has(b.entity.eid)) continue
    let whole = judged(b)
    if (!await seen(whole)) continue
    let row: Bundle = { ...b, entity: { ...b.entity } }
    for (let [name, sees] of aspects) {
      if (row[name] == null || await sees(whole)) continue
      delete row[name]
      delete row.entity.archetype
    }
    out.push(row)
  }
  return await graph.answer(out, opts, true)
}

/** Read saved deletion groups, applying the graph's mandatory read scopes.
 * Omitted ids discovers the newest groups; an empty array reads nothing. */
export let readTrash = async (
  graph: Graph,
  eids?: Eid[],
  opts?: ReadOpts,
  page?: TrashPage,
): Promise<Trash[]> => {
  if (!graph.storage.trash) throw new Refused('this graph keeps no trash')
  let scoped = graph.scope(opts)
  for (;;) {
    let entries = await graph.storage.trash(eids, page)
    let out: Trash[] = []
    for (let entry of entries) {
      let bundles = await screened(graph, entry, scoped)
      if (bundles.length) out.push({ ...entry, bundles })
    }
    if (out.length || page?.id || entries.length < (page?.limit ?? 20)) {
      return out
    }
    let after = entries.at(-1)?.id
    if (!after || after == page?.after) return out
    page = { ...page, before: undefined, after }
  }
}

/** What a write's answer says of the deleted rows it leaves out. */
export let unlisted = (rows: number): string =>
  rows == 1
    ? '1 more deleted row is not listed: you may not read it.'
    : `${rows} more deleted rows are not listed: you may not read them.`

/** A write's answer with the deleted rows it leaves out said beside it, where
 * there are any. */
export let counted = (rows: Bundle[], unread: number): Bundle[] =>
  unread
    ? [...rows, {
      entity: { eid: '$unread' },
      content: { body: unlisted(unread) },
    }]
    : rows

/** A write's answer as this caller may be told it: a deleted row they could
 * not read is left out and counted in `unread`. A row the delete took is read
 * as its newest saved snapshot holds it, a rehearsal's as it still stands, and
 * one there is nothing to judge by counts as unread. `known` names rows the
 * caller was already found to read, such as those a screened batch names. */
export let readDeletions = async (
  graph: Graph,
  rows: Bundle[],
  opts?: ReadOpts,
  known?: Set<Eid>,
): Promise<{ rows: Bundle[]; unread: number }> => {
  let gone = rows.filter(dead).map((b) => b.entity.eid)
    .filter((eid) => !known?.has(eid))
  let scoped = gone.length ? graph.scope(opts) : undefined
  if (!scoped?.visibility?.entity) return { rows, unread: 0 }
  let ids = (found: Bundle[]) => found.map((b) => b.entity.eid)
  let held = await graph.storage.get(gone, ['entity'])
  let live = ids(held.filter((b) => !dead(b)))
  let seen = new Set(ids(await graph.storage.get(live, ['entity'], scoped)))
  let wanted = new Set(gone)
  for (let eid of live) wanted.delete(eid)
  let after: string | undefined
  while (wanted.size && graph.storage.trash) {
    let entries = await graph.storage.trash([...wanted], { limit: 100, after })
    for (let entry of entries) {
      let here = ids(entry.bundles.filter((b) => !b.$partial))
        .filter((eid) => wanted.delete(eid))
      if (!here.length) continue
      let may: Set<Eid>
      try {
        may = new Set(ids(await screened(graph, entry, scoped)))
      } catch (e) {
        // A scope a snapshot cannot answer shows none of these rows.
        if (e instanceof Refused || e instanceof Unsupported) continue
        throw e
      }
      for (let eid of here) if (may.has(eid)) seen.add(eid)
    }
    if (entries.length < 100) break
    after = entries.at(-1)?.id
  }
  let hidden = new Set(gone.filter((eid) => !seen.has(eid)))
  return {
    rows: rows.filter((b) => !hidden.has(b.entity.eid)),
    unread: hidden.size,
  }
}
