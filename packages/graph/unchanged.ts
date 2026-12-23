// A write that changes nothing is no write. A patch is compared with what the
// graph holds before anything acts on it: a component whose every property
// already holds the value the patch gives it, or whose removal names a
// component the entity does not have, leaves the batch. An entity left with
// nothing to say leaves it whole, so nothing stamps it `updated`, journals it,
// fires a rule or an effect on it, or wakes whoever is watching it.
//
// It runs twice: before the rules, so a caller repeating what is stored
// triggers nothing, and before the write, so a rule or hook repeating it
// writes nothing either. An entity the graph does not hold, or holds only as a
// tombstone, is left alone: a write gives it exactly the components it names
// (./mutate.ts), so every one of them is a change. A delete is left alone too,
// and so is a bundle carrying `$touch`, whose writer knows the graph's copy is
// not the truth: a page's write goes to the server whatever the page held
// (@yaks/sync).
//
// What leaves is the caller's still: `apply()` hands each entity, and each
// component that left a changed one, back where the caller put it in its
// return value, so a caller that writes what is stored learns it is stored.
// An entity's components leave the same way whatever else the batch holds.

import { after, same } from '@yaks/fp'
import type { Bundle, Comp, Eid } from './bundle.ts'
import { alive, comps, dead, reserved } from './bundle.ts'
import { merged } from './gather.ts'
import { writers } from './stamp.ts'
import type { ReadTx } from './storage.ts'

/** Whether a patch to one component leaves `held` as it was: a removal of one
 * it lacks, or a value for each property that it already holds. */
/// idle(null, undefined) -> true
/// idle({ title: 'Dune' }, { title: 'Dune', body: 'x' }) -> true
/// idle({ title: null }, { body: 'x' }) -> true
/// idle({ title: 'Dune' }, { title: 'Emma' }) -> false
/// idle({}, undefined) -> false
export let idle = (patch: Comp | null, held: Comp | undefined): boolean =>
  patch == null ? held == null : !!held &&
    Object.keys(patch).every((p) => same(patch[p] ?? null, held[p] ?? null))

// The keys a bundle carries for the pipeline alone: who wrote it, when, what
// they read, and what a phase before this one read for a later one
// (@yaks/effects carries its generation on `$effect`, its reading on
// `$before`, and the subjects of targeted effects on `$effectTargets`). Any other `$` key
// asks a plugin for something (`$num`, a number), so a bundle carrying one
// stays in the batch, if only as its entity.
let bookkeeping = new Set([
  '$actor',
  '$at',
  '$was',
  '$quiet',
  '$effect',
  '$before',
  '$effectTargets',
])
let asks = (b: Bundle): boolean =>
  Object.keys(b).some((k) => k[0] == '$' && !bookkeeping.has(k))

// Whether any component of a bundle would leave its stored row as it is.
let repeats = (b: Bundle, row: Bundle): boolean => {
  for (let c of Object.keys(b)) {
    if (!reserved(c) && idle(b[c] as Comp | null, row[c] as Comp)) return true
  }
  return false
}

// What of a bundle changes its stored row, and what would leave it as it is:
// the bundle without its idle components and those components on their own,
// or nothing to keep when nothing would change.
let changes = (
  b: Bundle,
  row: Bundle | undefined,
): [Bundle | undefined, Bundle | undefined] => {
  if (dead(b) || b.$prune || b.$touch || !alive(row)) return [b, undefined]
  // Most patches repeat nothing, and are told so without building a list.
  if (!repeats(b, row)) return [b, undefined]
  let said = comps(b)
  let still = said.filter(([c, patch]) => idle(patch, row[c] as Comp))
  let moves = (k: 'num' | 'archetype') =>
    b.entity[k] !== undefined && b.entity[k] !== (row.entity[k] ?? null)
  if (
    still.length == said.length && !moves('num') && !moves('archetype') &&
    !asks(b)
  ) return [undefined, b]
  let out = { ...b }
  let part: Bundle = { entity: { eid: b.entity.eid } }
  for (let [c, patch] of still) delete out[c], part[c] = patch
  return [out, part]
}

/**
 * The batch without what it would not change, read through `tx`, and what
 * left it: the bundles that left whole and the components that left a kept
 * one. A bundle that leaves takes no writer with it: every entity still in
 * the batch keeps the one it had.
 */
export let unchanged = (
  bundles: Bundle[],
  tx: ReadTx,
):
  | { kept: Bundle[]; idle: Bundle[] }
  | Promise<{
    kept: Bundle[]
    idle: Bundle[]
  }> => {
  let eids = new Set<Eid>()
  let names = new Set<string>()
  for (let b of bundles) {
    if (dead(b) || b.$prune || b.$touch) continue
    for (let c in b) {
      if (reserved(c)) continue
      names.add(c)
      eids.add(b.entity.eid)
    }
  }
  if (!eids.size) return { kept: bundles, idle: [] }
  // Whether each bundle names an entity of its own. No row is then compared
  // twice, so none needs the batch's own patches folded in.
  let once = eids.size == bundles.length
  return after(tx.get([...eids], [...names]), (rows) => {
    if (!rows.length) return { kept: bundles, idle: [] }
    // Each row with the batch's earlier patches folded in, so a later patch
    // is compared with what an earlier one in the same batch left.
    let held = new Map(rows.map((r) => [r.entity.eid, r]))
    let kept: Bundle[] = []
    let left: Bundle[] = []
    let parts: Bundle[] = []
    for (let b of bundles) {
      let eid = b.entity.eid
      let row = held.get(eid)
      let [out, part] = changes(b, row)
      if (!out) {
        left.push(b)
        continue
      }
      kept.push(out)
      if (part) parts.push(part)
      if (once) continue
      if (dead(out)) held.delete(eid)
      else if (alive(row)) held.set(eid, merged(row, out))
    }
    let gone = [...left, ...parts]
    if (!left.some((b) => b.$actor)) return { kept, idle: gone }
    let writer = writers(bundles)
    return {
      kept: kept.map((b) =>
        b.$actor ? b : { ...b, $actor: writer(b.entity.eid) }
      ),
      idle: gone,
    }
  })
}
