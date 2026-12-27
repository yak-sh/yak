// Lend the providers config.ts names (@yaks/serving/app-providers) this
// Worker's keys and connections.
import { type Providers, providersOf } from '@yaks/serving/app-providers'
import { answering, ownKeys, providing, serving } from './config.ts'
import { ctxOf } from './connections.ts'
import { type Env, hasStore } from './env.ts'
import { keyed } from './platform-keys.ts'
import { configured, plugged, setting } from './provider-names.ts'

export let {
  platform,
  ready,
  native,
  served,
  provided,
  credentials,
  bare,
  capped,
  connection,
  ownKey,
  owned,
  frozen,
  granted,
}: Providers = providersOf({
  names: { configured, plugged, setting },
  keyed,
  connected: (given) => {
    let env = given as Partial<Env>
    return hasStore(env) ? ctxOf(env) : undefined
  },
  providing,
  answering,
  serving,
  ownKeys,
})
