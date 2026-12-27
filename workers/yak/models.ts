// Lend an app's models (@yaks/serving/store-models) this Worker's directory,
// stores, budget, egress and the Operator's visitor tools.
import { chatTools } from '@yaks/operator/visitor-chat'
import { type StoreModels, storeModelsOf } from '@yaks/serving/store-models'
import { KERNEL } from '@yaks/store/meta'
import { images, privateModels, serving } from './config.ts'
import { appStore, type Directory, directoryOf, url } from './directory.ts'
import type { Env } from './env.ts'
import type { Bindings } from './facets/store.ts'
import { lending } from './inference.ts'
import { accounted } from './meter.ts'
import { metered } from './metered.ts'
import { ledger } from './model-spend.ts'
import { outbound } from './outbound.ts'
import { keyed, keysOn } from './platform-keys.ts'
import { names, planting, plugged } from './provider-names.ts'
import {
  bare,
  capped,
  connection,
  owned,
  ownKey,
  ready,
  served,
} from './providers.ts'
import { meta, storeOf } from './speaks.ts'
import { mediaRoom } from './usage.ts'

let spaceOf = (app: string) => async (dir: Directory) =>
  (await dir.appAt(app))?.space ?? null

export let { appModels, modelAccess, modelRun }: StoreModels<Bindings> =
  storeModelsOf<Bindings>({
    directory: ({ STORE }) => STORE && directoryOf(STORE),
    graph: ({ STORE }) => STORE && meta({ STORE }),
    ledger: ({ STORE }) => STORE && ledger({ STORE }),
    store: (env, { space, app }) => appStore(env.STORE!, space, app, env),
    url: (env, { space, app }) => url(space, app, env),
    room: (env, space) => mediaRoom(env as Env, space)(),
    outbound: (req, env, grant) =>
      outbound(req, { ...env, STORE: env.STORE! }, grant),
    visitorTools: chatTools,
    accounted: (env, app, ...args) => accounted(env, spaceOf(app), ...args),
    metered: (env, app, rows, visitor) =>
      metered(env, spaceOf(app), rows, visitor),
    recover: (env, store, body) =>
      storeOf(env.STORE!, store).consume(
        '/recover',
        (r) => Promise.resolve(r),
        { method: 'POST', body },
        KERNEL,
      ),
    keyed,
    keysOn,
    lending,
    names: { names, planting, plugged },
    providers: { bare, capped, connection, owned, ownKey, ready, served },
    serving,
    privateModels,
    images,
  })
