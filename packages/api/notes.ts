// What a watch remembers of the rows it sent, one copy for every watch of a
// query that remembers the same.
import type { Eid } from '@yaks/graph'
import { pool } from './pool.ts'

/** What a watch remembers of its answer. */
export type Notes = {
  /** the entities in the set */
  members: Set<Eid>
  /** the properties each sent row held */
  fields: Map<Eid, ReadonlySet<string>>
  /** the entities each sent row references */
  targets: Map<Eid, readonly Eid[]>
  /** how many watches hold these notes */
  users: number
  /** offered to the watches that come after */
  offered: boolean
}

/** A holder of notes: a watch. */
export type Noting = { query: string; notes: Notes }

/** Notes of nothing yet. */
export let blank = (): Notes => ({
  members: new Set(),
  fields: new Map(),
  targets: new Map(),
  users: 1,
  offered: false,
})

/// let alone = { query: '.book', notes: blank() }
/// own(alone) === alone.notes -> true
/** The notes a watch may write: its own, copied first when others hold them.
 * Every write goes through here. */
export let own = (w: Noting): Notes => {
  let was = w.notes
  if (was.users == 1) return was
  was.users--
  return w.notes = {
    members: new Set(was.members),
    fields: new Map(was.fields),
    targets: new Map(was.targets),
    users: 1,
    offered: false,
  }
}

/** Lets go of a closed watch's notes, so the last watch holding them writes
 * them in place. */
export let release = (w: Noting) => {
  w.notes.users--
  w.notes = blank()
}

let alikeMaps = <V>(a: Map<Eid, V>, b: Map<Eid, V>) =>
  a.size == b.size && [...a].every(([k, v]) => b.get(k) === v)
let alike = (a: Notes, b: Notes) =>
  a.members.size == b.members.size &&
  [...a.members].every((eid) => b.members.has(eid)) &&
  alikeMaps(a.fields, b.fields) && alikeMaps(a.targets, b.targets)

/// let settle = settling()
/// let a = { query: '.book', notes: blank() }
/// let b = { query: '.book', notes: blank() }
/// own(a).members.add('b1')
/// own(b).members.add('b1')
/// settle(a)
/// settle(b)
/// let shared = a.notes === b.notes
/// shared -> true
/// own(b).members.add('b2')
/// [a.notes.members.size, b.notes.members.size] -> [1, 2]
/**
 * Has a watch take up equal notes another watch of its query holds, or offers
 * its own. Each reader's answer is its own, so a crowd of strangers in one
 * place held 0.8 MB of the same notes apiece (T-10440). A watch nobody shares
 * with keeps writing its notes in place, and is compared once.
 */
export let settling = (): (w: Noting) => void => {
  let held = pool<Notes>(alike)
  return (w) => {
    if (w.notes.offered) return
    let found = held(w.query, w.notes)
    if (found === w.notes) found.offered = true
    else {
      found.users++
      w.notes = found
    }
  }
}
