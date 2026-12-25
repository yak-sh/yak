// The kernel's door to ./directory-relay.ts, whose code is loaded by the first
// effect relayed rather than by an entrypoint's every other method.
import type { Relay } from '@yaks/directory/relay'
import type { Env } from './env.ts'

export let relayDoor = (env: Env): Relay => ({
  effect: async (...args) =>
    await (await import('./directory-relay.ts')).directoryRelay(env)
      .effect(...args),
})
