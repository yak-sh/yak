// What this Worker lends speech (@yaks/serving/speech-account): its keys, spend
// ledger, directory, stores and connections, and the access an app's models
// ask for.
import {
  onHere,
  speechAccount,
  type SpeechHost,
} from '@yaks/serving/speech-account'
import type { On } from '@yaks/speech/choices'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { ledger } from './model-spend.ts'
import { modelAccess } from './models.ts'
import { keyed } from './platform-keys.ts'

export let speechHost: SpeechHost<Env> = {
  keyed,
  ledger,
  directory: (env) => directoryOf(env.STORE),
  store: (env, space, app) => appStore(env.STORE, space, app, env),
  connections: () => import('./connections.ts'),
  denied: modelAccess,
}

export let { ownKey, sampled, speaking, speechOn } = speechAccount(
  speechHost,
)

/** Which speech providers are on, with the platform's own keys read. */
export let speechKeyed = async (env: Env): Promise<On> =>
  onHere(await keyed(env))
