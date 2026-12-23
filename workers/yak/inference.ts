// Lend the platform's inference host the Worker's stores and provider ports.
import { grants as authorized } from '@yaks/egress'
import { type Executor, type Model, ModelError } from '@yaks/model'
import {
  type AppAt,
  type Host,
  hosting as host,
} from '@yaks/platform/inference-host'
import { lending as lend } from '@yaks/platform/inference'
import { reread } from '@yaks/platform/model-inputs'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { RELEASE, serves } from '../model/worker.ts'
import { plugins } from '../model/config.ts'
import { blobPrefix } from '@yaks/platform/blob-prefix'
import { egressOf } from './outbound.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import type { Stored } from './graph.ts'
import { whoseOf } from '@yaks/platform/app-whose'
import { ledger } from './model-spend.ts'
import { capped, frozen as freeze, granted, ownKey } from './providers.ts'
import { names } from './provider-names.ts'
import { privateModels, serving } from './config.ts'

export { RELEASE }
type Bindings = Partial<Env>

let store = (env: Bindings): NonNullable<Env['STORE']> => {
  if (!env.STORE) throw new ModelError('unbound')
  return env.STORE
}
let appAt = (env: Bindings): AppAt => (app) =>
  directoryOf(store(env)).appAt(app)
let prefix: Host['prefix'] = ({ space, app }) => blobPrefix(space, app)
let paying = (env: Bindings) => () => ledger({ STORE: store(env) })

export let hosting = (env: Bindings): ReturnType<typeof host> =>
  host({
    MODEL_RECEIPTS: env.MODEL_RECEIPTS,
    blobs: env.BLOBS,
    appAt: appAt(env),
    graph: ({ space, app }) =>
      metaOf(appStore(store(env), space, app, env), KERNEL),
    ledger: paying(env),
    grants: async ({ app, provider: { name, key }, own, confidential }) => [
      ...key
        ? await authorized(egressOf({ ...env, STORE: store(env) }, app), {
          app,
          person: null,
          level: 'owner',
        }, [key])
        : [],
      ...own
        ? []
        : await granted(env, name, confidential ? privateModels : serving),
    ],
    prefix,
    reread: (found, source) => reread(env, prefix(found), source),
    report: (rows) => {
      if (!env.ERRORS) throw new Error('tracker intake is unavailable')
      return env.ERRORS.send(rows)
    },
  })

let hosted = serves(plugins)
export let lending = async (
  at: Stored,
  provider: string,
  lent?: Model,
  { confidential = false } = {},
): Promise<Executor | undefined> => {
  let { env, app } = at
  let config = confidential ? privateModels : serving
  if (
    at.context?.app.scope == 'store' || !app || !env.MODEL_RECEIPTS ||
    !hosted.includes(provider) || !names(env, config).includes(provider)
  ) return
  return await lend(
    {
      MODEL_RECEIPTS: env.MODEL_RECEIPTS,
      app,
      graph: at.graph,
      appAt: appAt(env),
      ledger: paying(env),
      whose: (conversation) => whoseOf(at, conversation),
      ownKey: () => ownKey(env, app, provider),
      freeze: (model, theirs) =>
        freeze(env, app, provider, model, config, theirs),
      capped: () => capped(env, provider, config),
      delivered: (job) => hosting(env).delivered(job),
    },
    provider,
    lent,
    RELEASE,
    env.MODEL,
    confidential,
  )
}
