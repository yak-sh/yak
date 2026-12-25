// What a writer books: entities that are only its own bookkeeping, such as an
// effect's run (@yaks/effects pool.ts), written through storage alone
// (`Graph.book`). Nothing refers to such a row and nothing derives from it, so
// none of `apply()`'s phases has anything to say about it, and through them a
// run's claim was stamped `created` and moved to another archetype, rows its
// removal then wrote again. No person restores one, so a value it clears
// keeps no recoverable copy (`Tx.book`), and a removal keeps none and leaves
// no tombstone (`Tx.discard`). A row is created only where its `$was` says the
// identity is unused, so a write to a row that has gone never brings it back.

import { after } from '@yaks/fp'
import type { Vocab } from '@yaks/vocab'
import { type Bundle, comps, dead, type Eid } from './bundle.ts'
import { Refused } from './errors.ts'
import { preconditions, token } from './guard.ts'
import { type And, and, limit } from '@yaks/query'
import type { ReadTx, Storage, Tx } from './storage.ts'

/** A condition on the transaction's snapshot. The batch writes nothing
 * when the number of matches already reaches this count. */
export type Below = { query: And; count: number }

/** Whether the rows `tx` reads still meet the condition. */
export let fewer = (
  tx: Pick<ReadTx, 'read'>,
  { query, count }: Below,
): boolean | Promise<boolean> =>
  count > 0 && after(
    tx.read(and(...query.clauses, limit(count)), { unordered: true }, []),
    (rows) => rows.length < count,
  )

/** Write these entities in one storage transaction, each named with its
 * `$was` and only where it still holds what that says (./guard.ts): a bundle
 * with `$delete` is erased, any other patched. One whose `$was` says no entity
 * has its eid (`entity.eid` null) is created. A changed one throws `Stale` and
 * writes nothing. → the eids written; one already gone is not. */
export let book = (
  storage: Pick<Storage, 'tx'>,
  vocab: Vocab,
  bundles: Bundle[],
  reader = vocab,
  below?: Below,
): Eid[] | Promise<Eid[]> => {
  for (let b of bundles) {
    for (let k of Object.keys(b)) {
      if (k == 'entity' || k == '$was' || k == '$delete') continue
      if (k.startsWith('$') || !vocab.comp(k)) {
        throw new Refused(`book writes declared components, not ${k}`)
      }
    }
  }
  let eids = [...new Set(bundles.map((b) => b.entity.eid))]
  if (!eids.length) return []
  // What the guards read, and no more.
  let read = [...new Set(bundles.flatMap((b) => Object.keys(b.$was ?? {})))]
    .filter((c) => vocab.comp(c))
  let unused = token(null)
  let creates = (b: Bundle) => !dead(b) && b.$was?.entity?.eid === unused
  let write = (tx: Tx) =>
    after(tx.get(eids, read), (found) => {
      let standing = new Set(
        found.filter((b) => !dead(b)).map((b) => b.entity.eid),
      )
      let here = bundles.filter((b) => standing.has(b.entity.eid) || creates(b))
      preconditions(here, found, vocab, reader)
      let gone = here.filter(dead).map((b) => b.entity)
      let patched = here.filter((b) => !dead(b) && comps(b).length)
        .map((b) => ({ entity: b.entity, ...Object.fromEntries(comps(b)) }))
      return after(
        patched.length ? (tx.book ?? tx.patch)(patched) : undefined,
        () =>
          after(
            gone.length
              ? tx.discard ? tx.discard(gone) : tx.remove(gone)
              : undefined,
            () => [
              ...new Set([...patched, ...gone.map((entity) => ({ entity }))]
                .map((b) => b.entity.eid)),
            ],
          ),
      )
    })
  if (!below) return storage.tx(write)
  return storage.tx((tx) =>
    after(fewer(tx, below), (yes) => yes ? write(tx) : [])
  )
}
