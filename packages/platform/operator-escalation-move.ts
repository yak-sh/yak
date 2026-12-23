// What a conversation raised, kept while the Operator said it in a word of
// its own, `operator_escalation`, moved to @yaks/session's `escalation`, which
// holds the same properties. In alarm batches beside the store's other
// passes, never in boot, and all at once ({@link escalationsMoved}) where one
// is about to be read. Until then the owner rule (./operator-owner.ts) and
// the write guard (./operator-graph.ts) take either word.
import type { Comp, Graph } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { line } from '@yaks/query'

type Store = {
  g: Graph
  marks?: Pick<Meta, 'get' | 'set'>
  waiting?: () => number
}

/** Where a store says what was raised in it is all in @yaks/session's word. */
export let ESCALATIONS = 'operator:escalations'

let BATCH = 50

/** One batch of the pass, each copy moved whole, so none is in both words.
 * Answers whether another alarm has work. A store kept nowhere was made in
 * memory with the new word, and owes no pass. */
export let escalationBackfill = async (store: Store): Promise<boolean> => {
  let { g, marks } = store
  if (!marks || marks.get(ESCALATIONS) == 'done') return false
  if (store.waiting?.()) return true
  let rows = await g.read(line`.operator_escalation&.limit=${BATCH}&*`)
  let moved = rows.map((row) => ({
    entity: { eid: row.entity.eid },
    escalation: { ...row.operator_escalation as Comp },
    operator_escalation: null,
  }))
  if (moved.length) await g.apply(moved, { trusted: true, stamp: false })
  if (rows.length < BATCH) marks.set(ESCALATIONS, 'done')
  return rows.length == BATCH
}

/** Every copy of `store` moved now, for a reader that needs them. */
export let escalationsMoved = async (
  { g, marks }: Pick<Store, 'g' | 'marks'>,
): Promise<void> => {
  while (await escalationBackfill({ g, marks }));
}
