// Browser sessions (@yaks/identity/browser-sessions) over this Worker's directory.
import { browserSessionsOf } from '@yaks/identity/browser-sessions'
import { directoryAt } from './directory.ts'
import type { Env } from './env.ts'

export let { unheld, held, keep, end, browsers, endAll } = browserSessionsOf<
  Env
>({
  directory: (env) => directoryAt(env),
  connected: async (env, person, req) =>
    await (await import('./whereabouts.ts')).connected(env, person, req),
})
