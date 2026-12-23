// The files are staged when a release arrives here. Config and account
// capabilities are checked before any upload, so a refused resource never
// publishes a worker with only half of its requested bindings.
import { line } from '@yaks/query'
import { deployWorker as deploy } from '@yaks/platform/app-worker-deploy'
import { scriptOf, storeName } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { answering } from './dispatch.ts'
import { NEEDS_TOKEN, upload } from '@yaks/platform/app-worker-upload'
import { drop, hasAppAccount, scriptName } from '@yaks/cloudflare/app-scripts'
import type { Env } from './env.ts'
import { bindings, provision } from '@yaks/platform/app-bindings'
import { discard } from '@yaks/cloudflare/app-resources'
import { type Parsed, type Read } from '@yaks/platform/app-worker-config'
import type { Compiled } from '@yaks/platform/app-compiler'
import { meta } from './speaks.ts'
import { connectedEnv } from './connections.ts'
import { retirementRequested } from './durable-retirement.ts'
import type { Clock } from '@yaks/workerd/timing'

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
