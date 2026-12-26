// Joining an app (@yaks/serving/join) over this Worker's stores and Operators.
import { joiningOf } from '@yaks/serving/join'
import { declarationOf } from './declaration.ts'
import { appStore } from './directory.ts'
import type { Env } from './env.ts'

export let { joinable, join } = joiningOf<Env>({
  store: (env, space, app) => appStore(env.STORE, space, app, env),
  declarationOf: (...asked) => declarationOf(...asked),
  tell: async (...told) =>
    await (await import('./build-door.ts')).tell(...told),
})
