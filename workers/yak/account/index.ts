// yak-account: the directory's `account` worker (@yaks/directory/account-worker).
// It works in objects of its own (@yaks/durable-object/rung `Room`) and holds no
// key: the kernel's `Account` entrypoint does what needs one.
import { accountWorker } from '@yaks/directory/account-worker'
import type { Connections } from '@yaks/directory/connections-effects'
import type { Relay } from '@yaks/directory/relay'
import type { Domains } from '@yaks/directory/domains-effects'
import type { Namespace } from '@yaks/durable-object/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { childrenOf } from '@yaks/platform/hosted-children'

type Env = Bindings & {
  STORE: Namespace
  ROOMS: Namespace
  ACCOUNT: Domains & Connections & Relay
  CF_VERSION_METADATA?: { id: string }
}

let worker = accountWorker<Env>((env) => ({
  children: childrenOf(env.STORE),
  headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  rooms: env.ROOMS,
  domains: env.ACCOUNT,
  connections: env.ACCOUNT,
  relay: env.ACCOUNT,
  report: (error, request) => caught(error, { request }),
}))

export class Room extends worker.Room {
  #env: Env
  constructor(ctx: ConstructorParameters<typeof worker.Room>[0], env: Env) {
    super(ctx, env)
    this.#env = env
  }
  override alarm(): Promise<void> {
    return observed(this.#env, 'account', () => super.alarm())
  }
}

export default {
  fetch: (
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response> =>
    observed(env, 'account', () => worker.fetch(request, env, ctx)),
}
