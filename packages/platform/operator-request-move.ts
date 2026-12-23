/**
 * Words kept while the Operator said how they came in a word of its own,
 * `operator_request`, moved to the item and `operator_arrival` every door now
 * writes (./operator-arrival.ts). A store's object runs the pass as it opens
 * the store, before anything reads it, and its alarm finishes what a closed
 * write window or a failure leaves.
 *
 * Every one was answered or refused long ago, so the pass writes through the
 * storage's own transaction: nothing it writes owes an effect a run, and no
 * turn starts and nothing is sent again. Each row is moved whole in one
 * commit and names the same person throughout, so its kept owner stands. The
 * store's trash keeps each row as it stood.
 *
 * @module
 */
import { after } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { line } from '@yaks/query'
import { arrivalOf, ASKED } from './operator-arrival.ts'
import { SPACED } from './operator-root.ts'

type Store = {
  g: Graph
  marks?: Pick<Meta, 'get' | 'set'>
  waiting?: () => number
}

/** Where a store says how all its words came is in the words of an item. */
export let REQUESTS = 'operator:requests'

let BATCH = 50

/** An older request as an item. What a letter or a text already says of who
 * sent it is left to it, and a component the row holds keeps its values. */
export let requestMoved = (row: Bundle): Bundle => {
  let request = row.operator_request as
    & { person: string; channel: string }
    & Comp
  let { channel, task, about, session } = request
  let { text, ...came } = arrivalOf({
    ...request,
    // In chat, a task the words filed is what they are about.
    ...channel == 'chat' && task && !about ? { about: task } : {},
  }, (row.created as { at?: string } | undefined)?.at)
  let made: Record<string, Comp> = {
    ...came,
    ...text && !row.text && !row.mail ? { text } : {},
    operator_arrival: {
      ...came.operator_arrival,
      ...session ? { session } : {},
    },
  }
  return {
    entity: { eid: row.entity.eid },
    ...Object.fromEntries(
      Object.entries(made).map((
        [name, value],
      ) => [name, { ...value, ...row[name] as Comp | undefined }]),
    ),
    operator_request: null,
  }
}

/** One batch of the pass. Answers whether another alarm has work. A store
 * kept nowhere was made in memory with the new words, and owes no pass. */
export let requestBackfill = async (store: Store): Promise<boolean> => {
  let { g, marks } = store
  if (!marks || marks.get(REQUESTS) == 'done') return false
  if (store.waiting?.()) return true
  let rows = await g.read(
    line`.operator_request&.limit=${BATCH}&.fields=operator_request.space`,
  )
  if (!marks.get(SPACED)) {
    let space = rows.map((b) => (b.operator_request as Comp).space)
      .find(Boolean)
    if (space) marks.set(SPACED, String(space))
  }
  if (rows.length) {
    let ids = rows.map((b) => b.entity.eid)
    await g.storage.tx((tx) =>
      after(
        tx.get(ids, [...ASKED, 'mail', 'created']),
        (held) =>
          tx.patch(
            held.filter((b) => b.operator_request).map(requestMoved),
          ),
      )
    )
  }
  if (rows.length < BATCH) marks.set(REQUESTS, 'done')
  return rows.length == BATCH
}
