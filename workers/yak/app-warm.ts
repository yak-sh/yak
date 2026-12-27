// What this Worker lends the warm-up of an app (@yaks/serving/app-warm).
import { appWarming, type Warming } from '@yaks/serving/app-warm'
import { wake } from '@yaks/store/starting'
import { start } from './dispatch.ts'
import type { Env } from './env.ts'
import { lentStore } from '@yaks/platform/hosted-children'

export let { warmApp, warmApps }: Warming<Env> = appWarming<Env>({
  wake: (env, store) => wake(lentStore(env), store),
  runs: (env) => !!(env.DISPATCH || env.APP_RUNNER),
  start,
})
