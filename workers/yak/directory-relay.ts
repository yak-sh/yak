// The directory's effects this Worker runs for yak-account and yak-upkeep
// (@yaks/directory/relay): their handlers, over the directory's
// door instead of inside it.
import type { Handlers } from '@yaks/effects'
import type { Bundle, Graph, ReadTx } from '@yaks/graph'
import { type Relay, relaying } from '@yaks/directory/relay'
import { effects as platform } from '@yaks/platform/effects'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { effects as replay } from '@yaks/replay/effects'
import { caught } from '@yaks/workerd/defects'
import { directoryDelivery } from './directory-delivery.ts'
import { directoryLoansOf } from './directory-loans.ts'
import type { Env } from './env.ts'
import { effects as attribution } from './facets/attribution-effects.ts'
import { effects as directory } from './facets/directory-effects.ts'
import type { Stored } from './facets/store.ts'
import { embedding } from './embedding-work.ts'
import { graphOver, reaching } from '@yaks/store/store-graph'
import { directoryStore, meta } from './speaks.ts'
import { waits } from '@yaks/directory/maintenance'

// The directory's graph, and the writes its handlers book.
let graphOf = (env: Env) => {
  let store = meta(env)
  return {
    ...graphOver(store),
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
    handlers: {
      ...handlersOf(at),
      ...embedding(env, {
        go: reaching(directoryStore(env)),
        space: null,
        store: PLATFORM_STORE,
      }),
    },
    tx: graph.tx as unknown as ReadTx,
    write: graph.apply,
    land: graph.land,
    waits,
    report: (error, effect) => caught(error, { request: `effect ${effect}` }),
    clock: env.CLOCK,
  })
}
