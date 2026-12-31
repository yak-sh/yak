// Whether a store still holds its history as recorded values (`journal_field`),
// which a journal keeping versions does not read.
import {
  catalogue,
  col,
  type Driver,
  eq,
  populated,
  select,
  table,
  val,
} from '@yaks/sql/core'

/** The store's own mark of its move to versions: `started`, then `done`. */
export let MOVE = 'journal:local-upgrade'

let holds = (driver: Driver, name: string) =>
  catalogue(driver).some((o) => o.type == 'table' && o.name == name)

let moved = (driver: Driver) =>
  holds(driver, 'server_meta')
    ? driver.query(select({
      cols: [col('v')],
      from: table('server_meta'),
      where: eq(col('k'), val(MOVE)),
    }))[0]?.v
    : undefined

/** Whether the store's recorded values have yet to become versions: none were
 * begun, or the upgrade that began them never finished. */
export let legacy = (driver: Driver): boolean => {
  if (!populated(driver, 'journal_field')) return false
  let mark = moved(driver)
  return mark == 'started' || !mark && !holds(driver, 'tombstone$versions')
}

/** What a person is told on opening such a store with versions on. */
export let UPGRADE =
  "this graph's history was recorded by an older yak, and has to be moved " +
  'before it opens. Nothing is lost. Stop `yak serve` and anything else using ' +
  'the graph, then run: yak journal upgrade'
