// An app's form door (@yaks/serving/app-forms), over this Worker's stores.
import { formsDoor } from '@yaks/serving/app-forms'
import { appStore } from './directory.ts'
import type { Env } from './env.ts'

export let forms = formsDoor<Env>({
  store: (env, space, app) => appStore(env.STORE, space, app, env),
})
