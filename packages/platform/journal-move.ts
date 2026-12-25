// A store's recorded values become versions a page at a time (@yaks/journal
// `rebuild`), while it goes on recording values: the host composes versions in
// the transaction whose page answers `done`.
import type { Derived, Driver, History } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { rebuild } from '@yaks/journal'
import {
  beginVersions,
  beside,
  bindStorage,
  chronicle,
  seeding,
  versions,
} from '@yaks/sqlite'
import { objects } from '@yaks/sqlite/physical'

/** The store a page is taken in. `seed` takes a page of the live rows no
 * change speaks of as their first versions (@yaks/sqlite `maintain`). */
export type Turning = {
  driver: Driver
  vocab: Vocab
  derived: Derived
  history: History
  seed: () => void
}

/** The next `limit` changes past `after`, their entities' versions written and
 * checked, then the rows no change speaks of. Run it in a transaction. */
export let journalPage = (
  { driver, vocab, derived, history, seed }: Turning,
  after: number,
  limit: number,
): { after: number; changes: number; done: boolean } => {
  let bound = bindStorage(driver, vocab)
  let begun = objects(driver, { type: 'table', name: beside('tombstone') })
  if (!begun.length) beginVersions(driver, bound, history)
  let page = rebuild(
    {
      rows: (s) => driver.query(s),
      vocab,
      derived,
      versions: versions(driver, bound, () => ({ derived }), history),
      write: (eid, past) =>
        chronicle(
          driver,
          bound,
          eid,
          past,
          () => Number(driver.query(history.clock)[0].id),
        ),
    },
    after,
    limit,
  )
  let { changes, done } = page
  if (done && seeding(driver)) {
    seed()
    done = false
  }
  return { after: page.after, changes, done }
}
