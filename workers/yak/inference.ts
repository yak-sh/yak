// Lend hosted model calls (@yaks/serving/app-inference) this Worker's
// directory, stores, ledger and egress.
import { type AppInference, appInferenceOf } from '@yaks/serving/app-inference'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { model as executor } from '../model/config.ts'
import { privateModels, serving } from './config.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Bindings } from './facets/store.ts'
import { ledger } from './model-spend.ts'
import { egressOf } from './outbound.ts'
import { names } from './provider-names.ts'
import { capped, frozen, granted, ownKey } from './providers.ts'

export { HOST_STALL } from '@yaks/serving/app-inference'
export let RELEASE: string = executor.release

export let { hosting, calledBack, lending }: AppInference<Bindings> =
  appInferenceOf<Bindings>({
    executor,
    directory: ({ STORE }) => STORE && directoryOf(STORE),
    ledger: ({ STORE }) => STORE && ledger({ STORE }),
    rows: (env, { space, app }) =>
      metaOf(appStore(env.STORE!, space, app, env), KERNEL),
    egress: (env, app) => egressOf({ ...env, STORE: env.STORE! }, app),
    names: { names },
    providers: { capped, frozen, granted, ownKey },
    serving,
    privateModels,
  })
