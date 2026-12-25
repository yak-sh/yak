// What yaks.app lends the making of a private published app's sample
// (@yaks/visits/sample-store).
import { declarationOf } from './declaration.ts'
import { appStore, storeAt } from './directory.ts'
import type { Env } from './env.ts'
import { storeOf } from './speaks.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { type Samples, samples } from '@yaks/visits/sample-store'

export let { sampled, cleared }: Samples<Env> = samples<Env>({
  appStore: (env, space, app) => appStore(env.STORE, space, app),
  storeOf: (env, store, served) => storeOf(env.STORE, store, served),
  servedOf: (env, space, app) => storeAt(space, app, env).app,
  declarationOf,
  raw: (env) => r2RawObjects(env.BLOBS),
})
