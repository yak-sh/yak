// An app's model calls handed to a hosted executor, and the executor's
// callbacks answered over the app's store, budget and keys a host lends.
import type { Bucket } from '@yaks/blob'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import type { Images } from '@yaks/blob/transform'
import { type Ledger, spending } from '@yaks/billing/model-spend'
import { BUCKET_WAITS, QUEUE_WAITS } from '@yaks/durable-object/binding-waits'
import { type Grant, grants as authorized } from '@yaks/egress'
import type { Bundle, Graph } from '@yaks/graph'
import type { Config } from '@yaks/host/config'
import { whoseOf } from '@yaks/member/app-whose'
import {
  type Executor,
  type InferenceKernel,
  type Model,
  ModelError,
} from '@yaks/model'
import { type HostedExecutor, lending as lend } from '@yaks/model/app-inference'
import {
  type AppAt,
  type Host as Kept,
  hosting as hostOf,
  type Rows,
} from '@yaks/model/app-inference-host'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { reread } from '@yaks/session/model-inputs'
import { capture } from '@yaks/tracker/report'
import type { VocabDoc } from '@yaks/vocab'
import { outside } from '@yaks/workerd/defects'
import { answering } from '@yaks/workerd/stalls'
import type { ProviderEnv, Providers } from './app-providers.ts'
import type { ProviderNames } from './provider-names.ts'

/** The bindings a hosted call uses. */
export type InferenceEnv = ProviderEnv & {
  MODEL_RECEIPTS?: Bucket
  BLOBS?: Bucket
  IMAGES?: Images
  ERRORS?: { send(rows: Bundle[]): Promise<void> }
  MODEL?: HostedExecutor
}

/** An app with the space it stands in. */
export type AppPlace = { app: App; space: Space }
type At = AppPlace

/** The store a call is asked in. */
export type AsksAt<E> = {
  env: E
  app: string | null
  graph: Graph
  manifest: () => VocabDoc
  context?: AppPlace
}

/** What a host lends hosted calls. Its directory and ledger are absent where
 * the env reaches no stores. */
export type InferenceHost<E extends InferenceEnv> = {
  /** the executor's release, and the providers it serves */
  executor: { release: string; serves: readonly string[] }
  directory: (env: E) => Pick<Directory, 'appAt'> | undefined
  ledger: (env: E) => Ledger | undefined
  /** an app's rows, as the platform reads and writes them */
  rows: (env: E, at: AppPlace) => Rows
  egress: (env: E, app: string) => Parameters<typeof authorized>[0]
  names: Pick<ProviderNames, 'names'>
  providers: Pick<Providers, 'capped' | 'frozen' | 'granted' | 'ownKey'>
  serving: Config
  privateModels: Config
}

export type AppInference<E> = {
  hosting: (env: E, located?: AppAt<AppPlace>) => InferenceKernel<Grant>
  /** `hosting` for one callback from the executor, which has no Store around it
   * to restart: a bucket or queue call that never answers is filed and fails the
   * callback. The executor's Workflow makes a failed step again (workers/model
   * worker.ts `run`), and a delivery made twice charges and publishes once. A
   * generation is never bought twice, so a callback that fails once its call is
   * claimed can end that call: a read is asked again before it fails. A Store's
   * own bindings are fenced already, so its deliveries use `hosting` alone. */
  calledBack: (env: E) => InferenceKernel<Grant>
  lending: (
    at: AsksAt<E>,
    provider: string,
    lent?: Model,
    options?: { confidential?: boolean },
  ) => Promise<Executor | undefined>
}

/** The fault a bucket or queue call that never answered an executor's callback
 * is filed under. */
export let HOST_STALL = 'model host stalled'

let lentBy = <T>(lent: T | undefined): T => {
  if (!lent) throw new ModelError('unbound')
  return lent
}

export let appInferenceOf = <E extends InferenceEnv>(
  host: InferenceHost<E>,
): AppInference<E> => {
  let { serving, privateModels, names: { names } } = host
  let { capped, frozen: freeze, granted, ownKey } = host.providers

  let appAt = (env: E): AppAt<At> => (app) =>
    lentBy(host.directory(env)).appAt(app)
  let prefix: Kept<Grant, At>['prefix'] = ({ space, app }) =>
    blobPrefix(space, app)
  let paying = (env: E) => () => spending(lentBy(host.ledger(env)))

  let hosting = (
    env: E,
    located: AppAt<At> = appAt(env),
  ): InferenceKernel<Grant> =>
    hostOf<Grant, At>({
      MODEL_RECEIPTS: env.MODEL_RECEIPTS,
      clock: env.CLOCK,
      blobs: env.BLOBS,
      appAt: located,
      graph: (found) => host.rows(env, found),
      spending: paying(env),
      grants: async ({ app, provider: { name, key }, own, confidential }) => [
        ...key
          ? await authorized(host.egress(env, app), {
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

  let calledBack = (env: E): ReturnType<typeof hostOf<Grant, At>> => {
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

  let lending = async (
    at: AsksAt<E>,
    provider: string,
    lent?: Model,
    { confidential = false } = {},
  ): Promise<Executor | undefined> => {
    let { env, app } = at
    let config = confidential ? privateModels : serving
    if (
      at.context?.app.scope == 'store' || !app || !env.MODEL_RECEIPTS ||
      !host.executor.serves.includes(provider) ||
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
      host.executor.release,
      env.MODEL,
      confidential,
    )
  }

  return { hosting, calledBack, lending }
}
