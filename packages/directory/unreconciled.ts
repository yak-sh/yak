// The mark a directory's own file carries from when it is put back to a
// bookmark until it is reconciled. The bucket keeps another
// (@yaks/durable-object/rewind `close`); this one is read by a start that
// cannot reach the bucket, and by builds that never look there.
import type { Driver } from '@yaks/sql'
import { keyed } from '@yaks/sqlite/beside'
import { meta, REQUIRED, requirements, requires } from '@yaks/sqlite/meta'
import { Closed } from '@yaks/durable-object/rewind'

/** What an unreconciled file requires. No build composes it, so a build that
 * knows nothing of this mark still refuses to start the directory, as it
 * refuses any store whose plugins it lacks (@yaks/host `meet`). */
export let RECONCILED = '@yaks/directory#reconciled'

/** Mark the file unreconciled. */
export let shut = (sql: Driver): void => {
  requires(sql, [RECONCILED])
  // A build that finds its own fit recorded does not ask what the store
  // requires (@yaks/store/store-fitting), and a rollback serves that build.
  let kv = keyed(sql, 'yak_kv')
  kv.raise()
  kv.del('fitted')
}

/** Take the mark off a reconciled file. */
export let reopen = (sql: Driver): void => meta(sql).del(REQUIRED + RECONCILED)

/** Refuse a file that is not yet reconciled. */
export let reconciled = (sql: Driver): void => {
  if (requirements(sql).includes(RECONCILED)) {
    throw new Closed('The directory was put back and is not yet reconciled')
  }
}
