// What this Worker lends an app's worker (@yaks/release/app-worker-run and
// ./app-worker-answer): the dispatch namespace, its directory's ledger of
// browsers, its record of breaks and its page.
import { scriptName } from '@yaks/cloudflare/app-scripts'
import {
  answering as waitForWorker,
  type AppWorkers,
  commandWorker as command,
  start as warm,
} from '@yaks/release/app-worker-run'
import { answers } from '@yaks/release/app-worker-answer'
import type { App, Space } from '@yaks/platform/directory-types'
import { appRunner, nowhere } from '@yaks/workerd/app-runner'
import { browsersOf } from '@yaks/identity/attribution'
import { scriptOf } from './directory.ts'
import type { Env } from './env.ts'
import { oops } from '@yaks/site/status-pages'
import { ledgerOf } from './visit.ts'
import { noted } from './unseen.ts'

type Bindings =
  & Pick<Env, 'APEX' | 'DISPATCH' | 'SESSION_SECRET' | 'CLOCK'>
  & Partial<Pick<Env, 'STORE' | 'APP_RUNNER'>>

let workers = (env: Bindings): AppWorkers => ({
  runner: env.APP_RUNNER ?? (env.DISPATCH && appRunner(env.DISPATCH)),
  host: env,
  secret: env.SESSION_SECRET,
  clock: env.CLOCK,
  browsers: env.STORE
    ? (who) => browsersOf(ledgerOf({ STORE: env.STORE! }), who)
    : undefined,
  name: (space, app) => scriptName(scriptOf(space, app)),
  absent: nowhere,
})

export let start = (
  env: Bindings,
  space: Space,
  app: App,
): Promise<Response> | undefined => warm(workers(env), space, app)

export let answering = (env: Bindings, space: Space, app: App): Promise<void> =>
  waitForWorker(workers(env), space, app)

export let commandWorker = (
  env: Bindings,
  ...args: Parameters<typeof command> extends [AppWorkers, ...infer Args] ? Args
    : never
): Promise<Response> => command(workers(env), ...args)

export let { workerBreak, ran, ahead } = answers<Env>({ workers, noted, oops })
