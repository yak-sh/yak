// Reconcile an older receipt without replacing newer optimistic transactions.
import { after, same } from '@yaks/fp'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { comps, dead } from '@yaks/graph/bundle'
import { asked, asking, before, replicate, ruling } from './mark.ts'

let patched = (row: Bundle, patch: Bundle): Bundle => {
  let entity = { ...row.entity, ...patch.entity }
  if (dead(patch)) return { entity, tombstone: {} }
  let next: Bundle = { ...row, entity }
  for (let [name, values] of comps(patch)) {
    if (values == null) {
      delete next[name]
      continue
    }
    let comp = { ...(next[name] as Comp | undefined), ...values }
    for (let prop of Object.keys(values)) {
      if (values[prop] == null) delete comp[prop]
    }
    next[name] = comp
  }
  return next
}

let difference = (held: Bundle | undefined, next: Bundle): Bundle => {
  if (!held || dead(next)) return next
  let patch: Bundle = { entity: next.entity }
  for (let [name] of comps(held)) if (!(name in next)) patch[name] = null
  for (let [name, values] of comps(next)) {
    let was = held[name] as Comp | undefined
    if (same(was, values)) continue
    patch[name] = {
      ...Object.fromEntries(
        Object.keys(was ?? {}).filter((prop) => !(prop in (values ?? {})))
          .map((prop) => [prop, null]),
      ),
      ...values,
    }
  }
  return patch
}

export let rebase = (
  graph: Graph,
  landing: Bundle[],
  later: { bundles: Bundle[]; held: boolean }[],
): Bundle[] | Promise<Bundle[]> => {
  let affected = new Set(landing.map((b) => b.entity.eid))
  let rows = new Map<Eid, Bundle>()
  for (let write of later) {
    if (write.held) continue
    let snapshots = new Map<Eid, Bundle>()
    write.bundles = write.bundles.map((b) => {
      let eid = b.entity.eid
      if (!affected.has(eid) || before(b) === undefined) return b
      let row = rows.get(eid)
      if (!row) {
        row = before(b) ?? { entity: b.entity }
        for (let patch of landing) {
          if (patch.entity.eid === eid) row = patched(row, patch)
        }
      }
      if (!snapshots.has(eid)) snapshots.set(eid, row)
      rows.set(eid, dead(row) ? row : patched(row, b))
      let base = snapshots.get(eid)!
      return asked(b) ? asking(b, base) : ruling(b, base)
    })
  }
  if (!rows.size) return replicate(graph, landing)
  return after(graph.get([...rows.keys()]), (held) => {
    let prior = new Map(held.map((b) => [b.entity.eid, b]))
    return replicate(graph, [
      ...landing.filter((b) => !rows.has(b.entity.eid)),
      ...[...rows].map(([eid, row]) => difference(prior.get(eid), row)),
    ])
  })
}
