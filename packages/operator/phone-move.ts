// What an Operator's store kept of phones in words of its own, moved to
// @yaks/phone's: how it uses each of a person's own numbers, `operator_line`,
// to that number's `own_number`, and whom a text went out for,
// `operator_text`, to the text's `for`. A store's object runs the pass as it
// opens the store, before anything reads it, and its alarm tries again what a
// failure leaves.
//
// It writes through the storage's own transaction, so nothing it writes owes
// an effect a run: no number's callback is set again and nothing is sent. A
// text names the same person throughout, so its kept owner stands. The session
// that sent it is not kept: its call's result names the text.
import { after } from '@yaks/fp'
import { type Bundle, type Comp, type Graph, identityEid } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { line } from '@yaks/query'

type Store = { g: Graph; marks?: Pick<Meta, 'get' | 'set'> }

/** Where a store says all it keeps of phones is in @yaks/phone's words. */
export let PHONES = 'operator:phones'

let BATCH = 50

/** One row in @yaks/phone's words. A number's row has the eid its connection
 * and number give in that word, so it is another entity. */
export let phoneMoved = (row: Bundle): Bundle => {
  let used = row.operator_line as Comp | undefined
  if (!used) {
    let { person } = row.operator_text as Comp
    return {
      entity: { eid: row.entity.eid },
      text: { for: person },
      operator_text: null,
    }
  }
  let { connection, number, outbound, inbound } = used
  return {
    entity: {
      eid: identityEid('own_number', [String(connection), String(number)]),
    },
    own_number: { connection, number, outbound, inbound },
    ...row.created ? { created: row.created as Comp } : {},
  }
}

/** One batch of the pass. Answers whether another has work. It does not wait
 * for a closed write window: a store holds a few of these, and a number whose
 * row is not moved takes no texts in. A store kept nowhere was made in memory
 * with the new words, and owes no pass. */
export let phoneBackfill = async ({ g, marks }: Store): Promise<boolean> => {
  if (!marks || marks.get(PHONES) == 'done') return false
  let rows = await g.read(
    line`(.operator_line|.operator_text)&.limit=${BATCH}&.fields=entity.eid`,
  )
  if (rows.length) {
    await g.storage.tx((tx) =>
      after(
        tx.get(rows.map((b) => b.entity.eid), [
          'operator_line',
          'operator_text',
          'created',
        ]),
        (held) =>
          after(
            tx.patch(held.map(phoneMoved)),
            () =>
              tx.remove(
                held.filter((b) => b.operator_line).map((b) => b.entity),
              ),
          ),
      )
    )
  }
  if (rows.length < BATCH) marks.set(PHONES, 'done')
  return rows.length == BATCH
}
