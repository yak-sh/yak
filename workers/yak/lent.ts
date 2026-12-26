// What the providers config.ts names lend the Worker's own layers: the
// senders mail-host.ts selects from, the notice readers mail-receipts.ts asks, the
// arrival mail-arrivals.ts reads a letter with, the phones phones.ts texts and calls
// through and the payments payments.ts takes money through. Each provider is
// a plugin whose graph facet lends by name (@yaks/host/loans), its options
// read from the Worker's env as they are accessed.
import { type Config, holding, type Options } from '@yaks/host/config'
import type { Lends } from '@yaks/host/lending'
import { loans } from '@yaks/host/loans'
import { observer } from '@yaks/workerd/defects'
import { posts } from './config.ts'
import { load } from './gateway-load.ts'

// What a provider hears of the invocation that calls it, read as it calls.
let host = {
  get observed() {
    return observer()
  },
}

/** What `config`'s providers lend of one kind, by name, with `add` beside
 * their options: what the Worker lends one call, such as the tags a letter's
 * notices are routed by. */
export let lent = <K extends keyof Lends>(
  env: object,
  kind: K,
  config: Config = posts.apps,
  add: Options = {},
): Promise<Readonly<Record<string, Lends[K]>>> =>
  loans(config, holding(env), load, kind, add, host)
