// The directory's effects this Worker runs for yak-account and yak-upkeep
// (@yaks/directory/relay): the handlers the directory's own pool has, over the
// directory's door instead of inside it.
import type { Handlers } from '@yaks/effects'
import type { Bundle, Graph, ReadTx } from '@yaks/graph'
import { type Relay, relaying } from '@yaks/directory/relay'
import { effects as platform } from '@yaks/platform/effects'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { effects as replay } from '@yaks/replay/effects'
import { KERNEL } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'
import { directoryDelivery } from './directory-delivery.ts'
import { directoryLoansOf } from './directory-loans.ts'
import type { Env } from './env.ts'
import { effects as attribution } from './facets/attribution-effects.ts'
import { effects as directory } from './facets/directory-effects.ts'
import type { Stored } from './graph.ts'
import { meta } from './speaks.ts'
import { waits } from './wake.ts'

// The directory's graph as its own handlers use it: every property, as it now
// stands, each write the kernel's.
let graphOf = (env: Env) => {
  let store = meta(env)
  let read = (q: unknown): Promise<Bundle[]> =>
    store.query(String(q) as never, { trusted: true, live: true })
  return {
    read,
    get: async (eids: string[], comps?: string[]): Promise<Bundle[]> =>
      eids.length
        ? await read(
          `${line`.entity.eid=${eids}`}&${
            comps ? comps.map((c) => `?${c}`).join('&') : '*'
          }`,
        )
        : [],
    apply: (rows: Bundle[]) => store.apply(rows, KERNEL),
    book: (rows: Bundle[]) => store.book!(rows),
  }
}

let handlersOf = (at: Stored): Handlers => ({
  ...directory(null, { store: at }),
  ...attribution(null, { store: at }),
  ...platform(null, directoryLoansOf('@yaks/platform', at)),
  ...replay({ graph: at.graph }, directoryLoansOf('@yaks/replay', at)),
})

/** The directory's relayed effects, done by this Worker. */
export let directoryRelay = (env: Env): Relay => {
  let graph = graphOf(env)
  let at = {
    env,
    meta: true,
    app: null,
    name: PLATFORM_STORE,
    directory: directoryDelivery(env),
    graph: graph as unknown as Graph,
    now: () => env.CLOCK?.now() ?? Date.now(),
  } as unknown as Stored
  return relaying({
    handlers: handlersOf(at),
    tx: graph as unknown as ReadTx,
    write: graph.apply,
    waits,
    report: (error, effect) => caught(error, { request: `effect ${effect}` }),
    clock: env.CLOCK,
  })
}
