// What an Operator session works with, kept while the Operator said it in a
// word of its own, `operator_session`, moved to the words ./operator-working.ts
// reads. A store's object runs the pass as it opens the store, and its alarm
// finishes what a closed write window or a failure leaves. Each row is moved
// whole in one commit, so its person is named by one word or the other
// throughout, and the owner rule (./operator-owner.ts) reads both.
//
// The space a row named is its store's own, kept as the store's mark before
// the first row that names it goes. The files it listed are attachments of
// the messages they came with. A helper copied the mark of its person's one
// conversation, which is not one: it is left without.
import type { Comp, Graph } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { line } from '@yaks/query'
import { SPACED } from './operator-root.ts'
import { workingFrom, workingRow } from './operator-working.ts'

type Store = {
  g: Graph
  marks?: Pick<Meta, 'get' | 'set'>
  waiting?: () => number
}

/** Where a store says its sessions are all in the words they share. */
export let SESSIONS = 'operator:sessions'

let BATCH = 50

/** One batch of the pass. Answers whether another alarm has work. A store
 * kept nowhere was made in memory with the new words, and owes no pass. */
export let sessionBackfill = async (store: Store): Promise<boolean> => {
  let { g, marks } = store
  if (!marks || marks.get(SESSIONS) == 'done') return false
  if (store.waiting?.()) return true
  let rows = await g.read(
    line`.operator_session&?spawned&.limit=${BATCH}&.fields=operator_session,withholds,spawned.parent`,
  )
  if (!marks.get(SPACED)) {
    let space = rows.map((b) => (b.operator_session as Comp).space).find(
      Boolean,
    )
    if (space) marks.set(SPACED, String(space))
  }
  let moved = rows.map((row) => {
    let o = workingFrom(row)!
    return {
      entity: { eid: row.entity.eid },
      ...workingRow({ ...o, conversation: o.conversation && !row.spawned }),
    }
  })
  if (moved.length) await g.apply(moved, { trusted: true, stamp: false })
  if (rows.length < BATCH) marks.set(SESSIONS, 'done')
  return rows.length == BATCH
}
