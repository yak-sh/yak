// The effects of an app's store this Worker runs for yak-upkeep
// (@yaks/directory/relay `Relays`): the handlers that store's own pool has, over
// the door of the store that rang instead of inside it. The keys, the uploads
// and the Operators they need are here.
import type { Relays } from '@yaks/directory/relay'
import { relaying } from '@yaks/directory/relay'
import type { Handlers } from '@yaks/effects'
import type { Graph, ReadTx } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { effects as operator } from '@yaks/operator/effects'
import type { AppAbout } from '@yaks/platform/app-letters'
import { effects as selling } from '@yaks/selling/effects'
import { effects as speech } from '@yaks/speech/effects'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'
import { loansOf } from './app-loans.ts'
import { declarationOf } from './declaration.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { effects as documents } from './facets/documents-effects.ts'
import type { Stored } from './graph.ts'
import { graphOver } from './relay-graph.ts'
import { appVocab } from './vocab.ts'
import { waits } from './wake.ts'

let handlersOf = (at: Stored): Handlers => {
  let lent = (plugin: string) => ({ store: at, ...loansOf(plugin, at) })
  return {
    ...operator(at, lent('@yaks/operator')),
    ...speech(at, lent('@yaks/speech')),
    ...selling(at, lent('@yaks/selling')),
    ...documents({ graph: at.graph } as Host, { store: at }),
  }
}

/** An app store's relayed effects, done by this Worker. A store that holds no
 * app owes nobody. */
export let appRelay = (env: Env): Relays<AppAbout> => ({
  effectFor: async (of, effect, event, last, claim) => {
    let found = of.app ? await directoryOf(env.STORE).appAt(of.app) : null
    if (!found) return {}
    let { space } = found
    // The store that rang, which a preview's is not its app's.
    let app = { ...found.app, store: of.store }
    let graph = {
      ...graphOver(metaOf(appStore(env.STORE, space, app, env), KERNEL)),
      vocab: appVocab((await declarationOf(env, space, found.app)).vocab),
    }
    let at = {
      env,
      meta: false,
      app: of.app,
      name: of.store,
      ...of.preview ? { context: { space, app } } : {},
      graph: graph as unknown as Graph,
      now: () => env.CLOCK?.now() ?? Date.now(),
    } as unknown as Stored
    let handlers = handlersOf(at)
    // An app that declares a `metadata` of its own has none read for it.
    if (effect == 'metadata_extract' && !handlers[effect]) return {}
    return await relaying({
      handlers,
      tx: graph as unknown as ReadTx,
      write: graph.apply,
      land: graph.land,
      waits,
      report: (error, effect) =>
        caught(error, { request: `effect ${effect}`, store: of.store }),
      clock: env.CLOCK,
    }).effect(effect, event, last, claim)
  },
})
