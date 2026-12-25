// Live value attribution: who wrote the words a row still holds. A row its
// stamps already describe keeps none, so most writes read and write nothing
// here.
import { after, same } from '@yaks/fp'
import type { Bundle, Comp, Plugin, Tracker, Tx } from '@yaks/graph'
import { PROVENANCE, writers } from '@yaks/graph/provenance'
import type { Vocab } from '@yaks/vocab'
import {
  authors,
  type Fields,
  retained,
  stamped,
  type Stamps,
} from './authorship.ts'

let stampsOf = (row?: Bundle): Stamps => ({
  created: row?.created,
  updated: row?.updated,
})

// One writer throughout, the one the stamps name.
let told = (row: Bundle, fields: Fields): boolean => {
  let by = authors({ entity: row.entity, authorship: { fields } })
  return by.length < 2 &&
    (!by.length || stamped(undefined, stampsOf(row), by[0]))
}

/** Whether a component's values are attributed on the row holding it. */
export type Keeps = (comp: string, row: Bundle) => boolean

// A row as attribution reads it: its stamps, and the components `keeps` takes.
let narrowed = (row: Bundle, keeps: Keeps): Bundle =>
  Object.fromEntries(
    Object.entries(row).filter(([name]) =>
      name == 'entity' || name[0] == '$' || PROVENANCE.includes(name) ||
      keeps(name, row)
    ),
  ) as Bundle

/** Retain value writers inside the same transaction as the values. `keeps`
 * says which components' values are attributed: every one by default. */
export let authorship = (
  vocab: Vocab,
  keeps: Keeps = () => true,
): Plugin => ({
  name: '@yaks/provenance',
  admission: () => true,
  wants: (bundles) => [{ eids: bundles.map((b) => b.entity.eid) }],
  track: (tx, found, context): Tracker => {
    let before = new Map<string, Bundle | undefined>()
    let stamps = new Map<string, Stamps>()
    let deleted = new Set<string>()
    let writer = writers(context?.bundles ?? [])
    let restores = new Map((context?.bundles ?? []).flatMap((patch) => {
      let source = patch.$restore && patch.authorship &&
        context?.restoreSource?.(patch)
      // Only archive attribution explicitly carried by the admitted patch can
      // seed the tracker; a restore marker by itself does not write metadata.
      if (!source || !same(source.authorship, patch.authorship)) return []
      return [[patch.entity.eid, { patch, source }] as const]
    }))
    let remember = (eids: string[]) => {
      let missing = [...new Set(eids)].filter((eid) => !before.has(eid))
      let unknown = missing.filter((eid) => found(eid) === undefined)
      return after(unknown.length ? tx.get(unknown) : [], (rows) => {
        let read = new Map(rows.map((b) => [b.entity.eid, b]))
        for (let eid of missing) before.set(eid, found(eid) ?? read.get(eid))
      })
    }
    // The stamps as this batch leaves them, folded from its own patches.
    let stamp = (bundles: Bundle[]) => {
      for (let b of bundles) {
        let { eid } = b.entity
        let now: Stamps = stamps.get(eid) ?? stampsOf(before.get(eid))
        for (let c of ['created', 'updated'] as const) {
          if (b[c] === undefined) continue
          now[c] = b[c] && { ...now[c] as Comp, ...b[c] as Comp }
        }
        stamps.set(eid, { created: now.created, updated: now.updated })
      }
    }
    let wrapped: Tx = {
      ...tx,
      patch: (bundles) =>
        after(
          remember(bundles.map((b) => b.entity.eid)),
          () => {
            stamp(bundles)
            return tx.patch(bundles)
          },
        ),
      remove: (entities) => {
        for (let e of entities) deleted.add(e.eid)
        return tx.remove(entities)
      },
    }
    return {
      tx: wrapped,
      flush: (bundles) => {
        let eids = [...before.keys()].filter((eid) =>
          !deleted.has(eid) && (restores.has(eid) ||
            !stamped(before.get(eid), stamps.get(eid) ?? {}, writer(eid)))
        )
        if (!eids.length) {
          before.clear()
          stamps.clear()
          return bundles
        }
        return after(tx.get(eids), (rows) => {
          // Attribution is this facet's own bookkeeping: quiet, so it rides on
          // an entity the write already returns and never adds one to the
          // answer (@yaks/graph `composed`).
          let patches: Bundle[] = []
          let applied = rows.flatMap((row): Bundle[] => {
            let { eid } = row.entity
            let held = before.get(eid)
            let fields = retained(
              held && narrowed(held, keeps),
              narrowed(row, keeps),
              writer(eid),
              vocab,
              restores.get(eid),
            )
            if (!held?.authorship && told(row, fields)) return []
            let authorship = { fields }
            if (!same(row.authorship, authorship)) {
              patches.push({ entity: { eid }, $quiet: true, authorship })
            }
            return [{ entity: row.entity, $quiet: true, authorship }]
          })
          before.clear()
          stamps.clear()
          return after(
            patches.length ? tx.patch(patches) : undefined,
            () => [...bundles, ...applied],
          )
        })
      },
    }
  },
})
