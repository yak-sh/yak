// What this Worker lends an app's operations (@yaks/release/app-operations).
import type { OperationsHost } from '@yaks/release/app-operations'
import { bound, type Env } from './env.ts'
import { fromApp } from './outbound.ts'
import { storeWorkspace } from './sandbox.ts'
import { filed } from './uploads.ts'

export let operationsHost: OperationsHost<Env> = {
  fromApp,
  filed,
  workspace: storeWorkspace,
  serve: async (env, req) =>
    bound(env.APPS, (await import('./apps.ts')).fetch, env).fetch(req),
}
