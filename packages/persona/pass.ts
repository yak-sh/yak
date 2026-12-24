// One pass over the graph that reads each thing once. Writing the persona files
// wears every persona a checkout holds, and they share most of what they say:
// the same base documents, the same goals, the same projects. Read apart, that
// is hundreds of reads for a few dozen answers.
//
// A pass lasts one call and is thrown away with it, so nothing here is ever
// invalidated: every file it renders is said from the same reading. What it
// hands out is shared between callers, who read it and never change it.

import type { Bundle, Eid, Graph } from '@yaks/graph'
import { after } from '@yaks/fp'
import type { Reads } from './worn.ts'

/** What composing persona files reads of a graph. */
export type Source = Pick<Graph, 'vocab' | 'get'> & { storage: Reads }

// Entities by eid, each asked for once, a missing one included. A get naming
// components is a different answer, and is passed on.
let gets = (get: Reads['get']): Reads['get'] => {
  let held = new Map<Eid, Bundle | undefined>()
  return (eids, ...more) => {
    if (more.some((m) => m !== undefined)) return get(eids, ...more)
    let said = () => eids.flatMap((eid) => held.get(eid) ?? [])
    let owed = [...new Set(eids)].filter((eid) => !held.has(eid))
    if (!owed.length) return said()
    return after(get(owed), (found) => {
      for (let eid of owed) held.set(eid, undefined)
      for (let b of found) held.set(b.entity.eid, b)
      return said()
    })
  }
}

// Queries by what they ask, each run once.
let reads = (read: Reads['read']): Reads['read'] => {
  let held = new Map<string, Bundle[] | Promise<Bundle[]>>()
  return (query, ...more) => {
    if (more.some((m) => m !== undefined)) return read(query, ...more)
    let key = JSON.stringify(query)
    let found = held.get(key)
    if (!found) held.set(key, found = read(query))
    return found
  }
}

/** The same graph for the length of one pass, reading each entity and each
 * query once. */
export let pass = (g: Source): Source => ({
  vocab: g.vocab,
  get: gets((...a) => g.get(...a)) as Source['get'],
  storage: {
    get: gets((...a) => g.storage.get(...a)),
    read: reads((...a) => g.storage.read(...a)),
  },
})
