// A store's recorded values become versions a page at a time (./rebuild.ts),
// while it goes on recording values: a host composes versions in the
// transaction whose page answers `done`. `journalUpgrade` takes every page of a
// graph nobody else has open, which is what `yak journal upgrade` runs.
import type { Derived, Driver, History } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import {
  beginVersions,
  beside,
  bindStorage,
  chronicle,
  seeding,
  storage,
  versions,
} from '@yaks/sqlite'
import { meta, requires } from '@yaks/sqlite/meta'
import { objects } from '@yaks/sqlite/physical'
import { unit } from '@yaks/sqlite/unit'
import { MOVE } from './legacy.ts'
import { rebuild } from './rebuild.ts'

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
      versions: versions(driver, bound, () => ({ derived })),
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

let present = (driver: Driver, name: string) =>
  objects(driver, { type: 'table', name }).length > 0

/** Whether {@link journalUpgrade} has finished in this store. */
export let journalUpgraded = (driver: Driver): boolean =>
  meta(driver).get(MOVE) == 'done'

/** Write every recorded value of a store as versions, one transaction a page,
 * and answer whether there was anything left to do. The recorded values stay.
 * A page that fails unwinds, and the next attempt checks all history again.
 * Once done the store requires the journal with `versions` on, so a config that
 * would record values refuses to open it. Nothing else may have the store open;
 * `turned` hears the last change each page read, and is awaited before the
 * next. */
export let journalUpgrade = async (
  { driver, vocab, derived, history }: Omit<Turning, 'seed'>,
  { limit = 200, turned }: {
    limit?: number
    turned?: (after: number) => void | Promise<void>
  } = {},
): Promise<boolean> => {
  if (journalUpgraded(driver)) return false
  if (!present(driver, 'journal_field')) {
    throw new Error('this graph has no journal to upgrade')
  }
  let marks = meta(driver)
  unit(driver, () => {
    if (!marks.get(MOVE) && present(driver, beside('tombstone'))) {
      throw new Error('this graph already keeps versions')
    }
    marks.set(MOVE, 'started')
  })
  let { maintain } = storage(driver, vocab, { derived })
  let seed = () => void maintain(() => true)
  let turn = { driver, vocab, derived, history, seed }
  for (let after = 0;;) {
    let page = unit(driver, () => {
      let page = journalPage(turn, after, limit)
      if (page.done) {
        requires(driver, ['@yaks/journal', '@yaks/journal#versions'])
        marks.set(MOVE, 'done')
      }
      return page
    })
    if (page.done) return true
    after = page.after
    await turned?.(after)
  }
}
