import { after } from '@yaks/fp'
import type { Asked } from '@yaks/query'
import type { Bundle } from './bundle.ts'
import type { Graph } from './graph.ts'
import type { Query, ReadTx } from './storage.ts'

/** Replace one query's membership. Each wanted patch names a stable eid and
 * says how to make that entity a member, including how to restore one. */
export type Reconciliation<Q extends Query> = {
  /** Select just the current members. */
  scope: Q & Asked<Q>
  wanted: Bundle[]
  /** Additional patches in the same write, e.g. a collection's owner. */
  also?: Bundle[]
  /** Check every existing identity, including those outside the scope. */
  check?: (next: Bundle, held: Bundle) => void
  /** How to withdraw a member that is missing from wanted. */
  retire: (held: Bundle) => Bundle
}

/** Newly included patches in input order, withdrawn rows in query order. */
export type Membership = { added: Bundle[]; removed: Bundle[] }

let byId = (rows: Bundle[]) => new Map(rows.map((b) => [b.entity.eid, b]))

let compare = <Q extends Query>(
  tx: ReadTx,
  { scope, wanted, check }: Reconciliation<Q>,
) =>
  after(tx.read<Q>(scope), (members) => {
    let before = byId(members)
    let next = byId(wanted)
    let added = [...next.values()].filter((b) => !before.has(b.entity.eid))
    let removed = members.filter((b) => !next.has(b.entity.eid))
    if (!check) return { added, removed }
    let ids = added.map((b) => b.entity.eid)
    return after(ids.length ? tx.get(ids) : [], (others) => {
      for (let held of others) before.set(held.entity.eid, held)
      for (let [id, patch] of next) {
        let held = before.get(id)
        if (held) check(patch, held)
      }
      return { added, removed }
    })
  })

/** Apply the wanted patches, changes to existing members and retirements
 * together. Checks and the membership difference read the same transaction
 * that writes the set, even on asynchronous storage. */
export let reconcile = async <Q extends Query>(
  g: Graph,
  set: Reconciliation<Q>,
): Promise<Membership> => {
  let change: Membership
  await g.apply([...(set.also ?? []), ...set.wanted], {
    expand: (tx) =>
      after(compare(tx, set), (delta) => {
        change = delta
        return delta.removed.map(set.retire)
      }),
  })
  return change!
}
