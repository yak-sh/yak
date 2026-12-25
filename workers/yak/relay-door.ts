// The kernel's door to ./directory-relay.ts and ./app-relay.ts, whose code is
// loaded by the first effect relayed rather than by an entrypoint's every other
// method.
import type { Relay, Relays } from '@yaks/directory/relay'
import type { AppAbout } from '@yaks/platform/app-letters'
import { boundedEnv } from './bounded-env.ts'
import type { Env } from './env.ts'

export let relayDoor = (env: Env): Relay & Relays<AppAbout> => ({
  effect: async (...args) =>
    await (await import('./directory-relay.ts')).directoryRelay(boundedEnv(env))
      .effect(...args),
  effectFor: async (...args) =>
    await (await import('./app-relay.ts')).appRelay(boundedEnv(env)).effectFor(
      ...args,
    ),
})
