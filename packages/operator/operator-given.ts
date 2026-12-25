// What waits in a space's Operator store to be given a conversation as one
// input: watch firings (./operator-watches.ts) and events that may need their
// person (./operator-event.ts). Each row keeps the input that took it, written
// in the input's own commit, so a row is given once however many runs carry it.
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { inputOf } from '@yaks/session/intake'
import type { Request } from './operator-receive.ts'

/** The platform's own words for a person, and how they came. */
export type Telling = Omit<Request, 'space'>

/** Gives a person's conversation words as its next input, named by `item`,
 * with the rows `beside` in the same commit. Answers false when they are no
 * longer in the space, so nobody was given them. */
export type Give = (
  telling: Telling,
  text: string,
  item: Bundle,
  beside?: Bundle[],
) => Promise<boolean>

/** Give every row `pending` reads in one `give`, handed what names the batch
 * and the links that settle its rows (`comp{input}`). Where another run took
 * one of them first, what still waits is read again. */
export let together = async <T extends Bundle>(
  comp: string,
  name: string,
  pending: () => Promise<T[]>,
  give: (rows: T[], id: string, links: Bundle[]) => Promise<unknown>,
) => {
  for (;;) {
    let rows = await pending()
    if (!rows.length) return
    let id = derivedEid(`${name}|${rows.map((b) => b.entity.eid).join('|')}`)
    let links = rows.map((b): Bundle => ({
      entity: { eid: b.entity.eid },
      [comp]: { input: inputOf(id) },
      $was: { [comp]: { input: token(undefined) } },
    }))
    try {
      await give(rows, id, links)
      return
    } catch (error) {
      if (!(error instanceof Stale) || error.comp != comp) throw error
    }
  }
}
