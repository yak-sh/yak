// Where the phone keeps the writes its page graph has yet to send
// (@yaks/sync `OutboxStore`): Web Storage, which the shell has in place of a
// browser's IndexedDB. A message is one of them (@yaks/operator/
// operator-message). An earlier shell kept each space's messages itself, under
// `yaks:outbox:<space>`; those are moved here, under their own request ids,
// before the first is read.
import { outboxShelf, type OutboxStore, type Pending } from '@yaks/sync/outbox'
import type { Bundle } from '@yaks/graph'
import {
  type Message,
  messageKey,
  messageWrite,
  type Unsent,
} from '@yaks/operator/operator-message'

type Shelf = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
>

let FORMER = 'yaks:outbox:'

let moved = (space: string, letter: Omit<Unsent, 'space'>, i: number) => {
  let { at, refused, ...message } = letter
  return {
    key: messageKey(letter.request),
    sent: messageWrite({ ...message, space } as Message),
    // Two sent in one millisecond keep their order.
    at: at + i / 1000,
    ...refused
      ? { state: 'refused', refusal: { name: 'Refused', message: refused } }
      : { state: 'pending' },
  } as Pending<Bundle[]>
}

/** The writes kept in `shelf` for `scope`. */
export let phoneOutbox = (
  shelf: Shelf,
  scope: string,
): OutboxStore<Bundle[]> => {
  let store = outboxShelf<Bundle[]>(shelf, scope)
  return {
    ...store,
    load: async () => {
      let former = Array.from({ length: shelf.length }, (_, i) => shelf.key(i))
        .filter((key): key is string => !!key?.startsWith(FORMER))
      for (let key of former) {
        let letters = JSON.parse(shelf.getItem(key) ?? '[]')
        for (let [i, letter] of letters.entries()) {
          await store.put(moved(key.slice(FORMER.length), letter, i))
        }
        shelf.removeItem(key)
      }
      return await store.load()
    },
  }
}
