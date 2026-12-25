// Lend the platform's inference host the Worker's stores and provider ports.
import { type Grant, grants as authorized } from '@yaks/egress'
import {
  type Executor,
  type InferenceKernel,
  type Model,
  ModelError,
} from '@yaks/model'
import {
  type AppAt,
  type Host,
  hosting as host,
} from '@yaks/model/app-inference-host'
import { lending as lend } from '@yaks/model/app-inference'
import { reread } from '@yaks/session/model-inputs'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { model as executor } from '../model/config.ts'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import { egressOf } from './outbound.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { BUCKET_WAITS, QUEUE_WAITS } from '@yaks/durable-object/binding-waits'
import { outside } from '@yaks/workerd/defects'
import { answering } from '@yaks/workerd/stalls'
import type { Stored } from './graph.ts'
import { whoseOf } from '@yaks/member/app-whose'
import type { App, Space } from '@yaks/platform/directory-types'
import { capture } from '@yaks/tracker/report'
import { spending } from '@yaks/billing/model-spend'
import { ledger } from './model-spend.ts'
import { capped, frozen as freeze, granted, ownKey } from './providers.ts'
import { names } from './provider-names.ts'
import { privateModels, serving } from './config.ts'

export let RELEASE: string = executor.release
type Bindings = Partial<Env>

let store = (env: Bindings): NonNullable<Env['STORE']> => {
  if (!env.STORE) throw new ModelError('unbound')
  return env.STORE
}
let appAt = (env: Bindings): AppAt<At> => (app) =>
  directoryOf(store(env)).appAt(app)
type At = { app: App; space: Space }
let prefix: Host<Grant, At>['prefix'] = ({ space, app }) =>
  blobPrefix(space, app)
let paying = (env: Bindings) => () => spending(ledger({ STORE: store(env) }))

export let hosting = (
  env: Bindings,
  located: AppAt<At> = appAt(env),
): InferenceKernel<Grant> =>
  host<Grant, At>({
    MODEL_RECEIPTS: env.MODEL_RECEIPTS,
    clock: env.CLOCK,
    blobs: env.BLOBS,
    appAt: located,
    graph: ({ space, app }) =>
      metaOf(appStore(store(env), space, app, env), KERNEL),
    spending: paying(env),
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
    reread: (found, source) =>
      reread(env, prefix(found), source, outside(env.CLOCK)),
    report: (error, detail) => {
      if (!env.ERRORS) throw new Error('tracker intake is unavailable')
      return env.ERRORS.send(capture(error, { sink: () => {}, ...detail }))
    },
  })

/** The fault a bucket or queue call that never answered an executor's callback
 * is filed under. */
export let HOST_STALL = 'model host stalled'

/** `hosting` for one callback from the executor, which has no Store around it
 * to restart: a bucket or queue call that never answers is filed and fails the
 * callback. The executor's Workflow makes a failed step again (workers/model
 * worker.ts `run`), and a delivery made twice charges and publishes once. A
 * generation is never bought twice, so a callback that fails once its call is
 * claimed can end that call: a read is asked again before it fails. A Store's
 * own bindings are fenced already, so its deliveries use `hosting` alone. */
export let calledBack = (env: Bindings): ReturnType<typeof host> => {
  let store: string | null | undefined
  let bounded = answering(
    env,
    {
      MODEL_RECEIPTS: BUCKET_WAITS,
      BLOBS: BUCKET_WAITS,
      ERRORS: QUEUE_WAITS,
    },
    { fault: HOST_STALL, tags: () => ({ store }) },
    env.CLOCK,
  )
  // The frozen request names the app, so a stall reading it knows no store.
  return hosting(bounded, async (app) => {
    let found = await appAt(bounded)(app)
    store = found?.app.store
    return found
  })
}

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
    !executor.serves.includes(provider) ||
    !names(env, config).includes(provider)
  ) return
  return await lend(
    {
      MODEL_RECEIPTS: env.MODEL_RECEIPTS,
      clock: env.CLOCK,
      app,
      graph: at.graph,
      appAt: appAt(env),
      spending: paying(env),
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
