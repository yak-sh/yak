// The lines a store kept of voice calls in a word of the Operator's own,
// `operator_call`, moved to @yaks/session's `voice_call`. Whose words a line
// holds was said twice, there and by its `notice`: the talking model's are
// `notice.own`, and what it asked the Operator has no notice. A store's object
// runs the pass as it opens the store, before anything reads it, and its alarm
// tries again what a failure leaves.
//
// It writes through the storage's own transaction, so nothing it writes owes
// an effect a run and no turn starts. The store's trash keeps each row as it
// stood.
import { after } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { line } from '@yaks/query'

type Store = { g: Graph; marks?: Pick<Meta, 'get' | 'set'> }

/** Where a store says its calls' lines are all in `voice_call`. */
export let CALLS = 'operator:calls'

let BATCH = 50

/** One line of a call in @yaks/session's word. */
export let callMoved = (row: Bundle): Bundle => {
  let { said, asked: _, ...call } = row.operator_call as Comp
  return {
    entity: { eid: row.entity.eid },
    voice_call: call,
    ...said ? { notice: { own: true } } : {},
    operator_call: null,
  }
}

/** One batch of the pass. Answers whether another has work. A store kept
 * nowhere was made in memory with the new word, and owes no pass. */
export let callBackfill = async ({ g, marks }: Store): Promise<boolean> => {
  if (!marks || marks.get(CALLS) == 'done') return false
  let rows = await g.read(
    line`.operator_call&.limit=${BATCH}&.fields=entity.eid`,
  )
  if (rows.length) {
    await g.storage.tx((tx) =>
      after(
        tx.get(rows.map((b) => b.entity.eid), ['operator_call']),
        (held) => tx.patch(held.filter((b) => b.operator_call).map(callMoved)),
      )
    )
  }
  if (rows.length < BATCH) marks.set(CALLS, 'done')
  return rows.length == BATCH
}
