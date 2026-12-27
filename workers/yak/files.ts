// What this Worker lends the files door (@yaks/serving/upload-permission): its
// app stores, and the objects that collect asks about uploads.
import { children } from '@yaks/durable-object/children'
import { overlaid } from '@yaks/host/config'
import * as door from '@yaks/serving/upload-permission'
import type { Env, Fetcher } from './env.ts'
import { childrenOf, STORES_AT } from '@yaks/platform/hosted-children'

let lent = (env: Env): door.PermissionEnv =>
  overlaid(env, () => ({
    STORE: childrenOf(env.STORE),
    UPLOAD_PERMISSIONS: env.UPLOAD_PERMISSIONS &&
      children({ binding: env.UPLOAD_PERMISSIONS, at: STORES_AT }),
  })) as unknown as door.PermissionEnv

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest
  : never

export let fetch = (req: Request, env: Env): Promise<Response> =>
  door.fetch(req, lent(env))

export let permissions = (env: Env): Fetcher => door.permissions(lent(env))

export let servableOf = (
  env: Env,
  ...asked: Tail<Parameters<typeof door.servableOf>>
) => door.servableOf(lent(env), ...asked)
