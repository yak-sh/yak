// Letters and chat messages an Operator's door kept but could not take in,
// before they named their person (`operator_item`): with no owner, every
// member of the space could read them. Each is given the person at the address
// it came from; where nobody is known there, it names nobody, and nobody reads
// it. In bounded alarm batches, selected by what is missing rather than a
// completion mark, so rows written on a rollback are picked up again.
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import type { OperatorStore } from './operator-store.ts'

/** How many items one batch repairs. */
export let BATCH = 50

/** One batch; answers whether another alarm has work. */
export let itemBackfill = async (
  store: Pick<OperatorStore, 'g' | 'waiting'>,
  personAt: (email: string) => Promise<string | null>,
): Promise<boolean> => {
  let rows = await store.g.read(
    line`.failed&(.mail|.chat_message)&!owner&!deliver&.limit=${BATCH}&.fields=mail.from`,
  )
  if (!rows.length) return false
  if (store.waiting?.()) return true
  let owed = await Promise.all(rows.map(async (b): Promise<Bundle> => {
    let from = (b.mail as Comp | undefined)?.from
    let person = typeof from == 'string'
      ? await personAt(from.trim().toLowerCase())
      : null
    return { entity: b.entity, operator_item: person ? { person } : {} }
  }))
  await store.g.apply(owed, { trusted: true, stamp: false })
  return rows.length == BATCH
}
