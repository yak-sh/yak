// Live value attribution, opt-in: a store that wants it composes this tracker
// (@yaks/platform's `yak/authorship` for app stores). It is not a facet, so a
// graph that lists this package gets the stamps alone.
import { after, same } from '@yaks/fp'
import type { Bundle, Plugin, Tracker, Tx } from '@yaks/graph'
import { writers } from '@yaks/graph/provenance'
import type { Vocab } from '@yaks/vocab'
import { retained } from './authorship.ts'

/** Retain value writers inside the same transaction as the values. */
export let authorship = (vocab: Vocab): Plugin => ({
  name: '@yaks/provenance',
  admission: () => true,
  wants: (bundles) => [{ eids: bundles.map((b) => b.entity.eid) }],
  track: (tx, found, context): Tracker => {
    let before = new Map<string, Bundle | undefined>()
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
    let wrapped: Tx = {
      ...tx,
      patch: (bundles) =>
        after(
          remember(bundles.map((b) => b.entity.eid)),
          () => tx.patch(bundles),
        ),
      remove: (entities) => {
        for (let e of entities) deleted.add(e.eid)
        return tx.remove(entities)
      },
    }
    return {
      tx: wrapped,
      flush: (bundles) => {
        let eids = [...before.keys()].filter((eid) => !deleted.has(eid))
        if (!eids.length) return bundles
        return after(tx.get(eids), (rows) => {
          // Attribution is this facet's own bookkeeping: quiet, so it rides on
          // an entity the write already returns and never adds one to the
          // answer (@yaks/graph `composed`).
          let patches: Bundle[] = []
          let applied = rows.map((row): Bundle => {
            let { eid } = row.entity
            let fields = retained(
              before.get(eid),
              row,
              writer(eid),
              vocab,
              restores.get(eid),
            )
            let authorship = { fields }
            if (!same(row.authorship, authorship)) {
              patches.push({ entity: { eid }, $quiet: true, authorship })
            }
            return { entity: row.entity, $quiet: true, authorship }
          })
          before.clear()
          return after(
            patches.length ? tx.patch(patches) : undefined,
            () => [...bundles, ...applied],
          )
        })
      },
    }
  },
})
