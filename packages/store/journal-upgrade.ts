// Offline bridge for a local graph whose journal still records field values.
// The caller keeps all old writers stopped until the graph opens with versions.
import { beside, storage } from '@yaks/sqlite'
import { meta, requirements, requires } from '@yaks/sqlite/meta'
import { objects } from '@yaks/sqlite/physical'
import { unit } from '@yaks/sqlite/unit'
import { journalPage, type Turning } from './journal-move.ts'

let JOURNAL = '@yaks/journal'
let BRIDGE = 'journal:local-upgrade'
let present = (driver: Turning['driver'], name: string) =>
  objects(driver, { type: 'table', name }).length > 0

/** Rebuild a stopped local graph, one transaction per page. A failed page
 * unwinds; the next attempt rechecks all history and never drops its source.
 * `false` means this bridge already finished. */
export let journalUpgrade = (
  { driver, vocab, derived, history }: Omit<Turning, 'seed'>,
  limit = 200,
): boolean => {
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new Error('Invalid page size')
  }
  let marks = meta(driver)
  if (!present(driver, 'journal_field')) {
    throw new Error('No legacy journal table')
  }
  if (marks.get(BRIDGE) == 'done') return false
  if (requirements(driver).includes(JOURNAL)) {
    throw new Error('This graph already requires versioned history')
  }
  unit(driver, () => {
    if (!marks.get(BRIDGE) && present(driver, beside('tombstone'))) {
      throw new Error('This graph already has versions; do not rebuild them')
    }
    marks.set(BRIDGE, 'started')
  })
  let seed = storage(driver, vocab, { derived }).maintain
  let turn = {
    driver,
    vocab,
    derived,
    history,
    seed: () => void seed(() => true),
  }
  for (let after = 0;;) {
    let page = unit(driver, () => journalPage(turn, after, limit))
    if (page.done) break
    after = page.after
  }
  unit(driver, () => {
    requires(driver, [JOURNAL])
    marks.set(BRIDGE, 'done')
  })
  return true
}
