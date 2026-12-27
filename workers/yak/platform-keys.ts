// Lend the platform's own keys (@yaks/connections/platform-keys) this Worker's
// connections. Each loads when the keys are first read.
import {
  type PlatformKeys,
  platformKeysOf,
} from '@yaks/connections/platform-keys'
import { vaulted } from '@yaks/connections/vault'
import { whole } from '@yaks/query'
import { type Env, hasStore } from './env.ts'

export let { keyed, keysOn, workerKey, workerKeys, platformKeys }:
  PlatformKeys = platformKeysOf(async (given) => {
    let env = given as Partial<Env>
    if (!hasStore(env) || !vaulted(env)) return null
    let [{ ctxOf }, { directoryAt }] = await Promise.all([
      import('./connections.ts'),
      import('./directory.ts'),
    ])
    // OAuth's environment inherits the Worker's bindings. Inside the
    // directory, `ctxOf` reads through the local `META` door.
    let c = ctxOf(env)
    if (!env.META && env.SERVING_COPY) {
      // The directory copy supplies connection metadata. keysOf still obtains
      // current credential values from the vault, and writes through the primary.
      let { read } = directoryAt(env)
      c.graph.read = (query) =>
        typeof query == 'string' ? read(whole(query)) : []
    }
    return c
  })
