// The files are staged when a release arrives here. Config and account
// capabilities are checked before any upload, so a refused resource never
// publishes a worker with only half of its requested bindings.
import { line } from '@yaks/query'
import { deployWorker as deploy } from '@yaks/platform/app-worker-deploy'
import { scriptOf, storeName } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { answering } from './dispatch.ts'
import { preparedWorker, type Uploaded } from '@yaks/platform/app-worker-upload'
import {
  type AppAccount,
  details,
  drop,
  hasAppAccount,
  type Module,
  namespace,
  scriptName,
  uploadScript,
} from '@yaks/cloudflare/app-scripts'
import type { Env } from './env.ts'
import { bindings, provision } from '@yaks/platform/app-bindings'
import { discard } from '@yaks/cloudflare/app-resources'
import {
  type Bound,
  type Config,
  type Parsed,
  type Read,
  WRAPPER,
} from '@yaks/platform/app-worker-config'
import type { Compiled } from '@yaks/platform/app-compiler'
import { meta } from './speaks.ts'
import { connectedEnv } from './connections.ts'
import { retirementRequested } from './durable-retirement.ts'
import type { Clock } from '@yaks/workerd/timing'

// The account's Workers API, and what the platform is allowed to say to it.
// The token is the owner's (T-32781): Workers Scripts Edit for this account,
// set with `wrangler secret put CF_WORKERS_TOKEN`. Until it is set, an app
// with a worker deploys its files and is told what is missing — never a 400
// and never a half-deploy.
let NEEDS_TOKEN =
  'this app has a worker.js, and the platform has no token to ' +
  'upload it with (CF_WORKERS_TOKEN) — the files are deployed and serving; ' +
  'the worker is not'

export let upload = async (
  env: AppAccount,
  store: string,
  modules: Module[],
  config: Config = {},
  bound: Bound[] = [],
  durableOwner?: string,
  secrets: Record<string, string> = {},
): Promise<Uploaded> => {
  let { worker, result } = await uploadScript(
    env,
    store,
    modules,
    WRAPPER,
    async (typed) =>
      preparedWorker(
        config,
        bound,
        secrets,
        typed,
        durableOwner ? undefined : await details(env, store),
        durableOwner
          ? { script_name: durableOwner, dispatch_namespace: namespace(env) }
          : undefined,
      ),
  )
  return { worker, ...result }
}

/** Install a release using the account bound to this kernel. */
export let deployWorker = (
  env: Env,
  space: Space,
  app: App,
  read: Read,
  parsed: Parsed,
  compiled?: Compiled['worker'],
  clock?: Clock,
  asked?: ReturnType<typeof bindings>,
) =>
  deploy(
    {
      store: storeName(space, app),
      target: scriptOf(space, app),
      unavailable: hasAppAccount(env) ? undefined : NEEDS_TOKEN,
      exists: async () =>
        !!(await meta(env).query(line`.entity.eid=${app.eid}&.app`)).length,
      bindings: () => bindings(meta(env), app),
      provision: (config, held) =>
        provision(env, meta(env), app, storeName(space, app), config, held),
      secrets: () => connectedEnv(env, app),
      name: scriptName,
      upload: (store, modules, config, bound, owner, secrets) =>
        upload(env, store, modules, config, bound, owner, secrets),
      answering: () => answering(env, space, app),
      retirement: (owner, uploaded) =>
        retirementRequested(env, app, owner, uploaded),
      drop: (store) => drop(env, store, true),
      discard: (binding) => discard(env, binding),
    },
    space,
    app,
    read,
    parsed,
    compiled,
    clock,
    asked,
  )
