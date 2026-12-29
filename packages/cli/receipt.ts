// A box's nightly copies tell the platform's tracker that they ran, so a night
// cron never started is noticed by a clock that is not this box's
// (@yaks/tracker "Backup receipts").

import { given, revealed, used } from '@yaks/host/config'
import { freshFetch } from '@yaks/process/http'
import { type Receipt, receipts } from '@yaks/tracker/backup'
import type { Remote } from '@yaks/tracker/remote'
import { type Config, dbOf } from './config.ts'
import { lookup, vaultOf } from './vault.ts'

/** Posts the receipt of the night a copy began in, to the tracker the config's
 * @yaks/tracker names as its `remote`. A config that names none posts nothing. */
export let ran = async (
  config: Config,
  copy: string,
  status: Receipt['status'],
  began: Date,
  go: typeof fetch = freshFetch(),
): Promise<void> => {
  let plug = config.plugins?.find((p) => used(p) == '@yaks/tracker')
  if (!plug || !given(plug).remote) return
  let { remote } = revealed(given(plug), {
    secret: lookup(vaultOf(dbOf(config))),
  }) as { remote: Remote }
  await receipts({ remote, fetch: go })({
    copy,
    night: began.toISOString().slice(0, 10),
    status,
  })
}
