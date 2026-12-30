// yak-steps: the `steps` worker of every app's store
// (@yaks/directory/steps-worker). It works in objects of its own
// (@yaks/durable-object/rung `Room`) and holds no key: the kernel's `Steps`
// entrypoint runs what it claims.
import { relayFor, type Relays } from '@yaks/directory/relay'
import { stepsWorker } from '@yaks/directory/steps-worker'
import type { Namespace } from '@yaks/durable-object/door'
import type { AppAbout } from '@yaks/platform/app-letters'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { childrenOf } from '@yaks/platform/hosted-children'

type Env = Bindings & {
  STORE: Namespace
  ROOMS: Namespace
  STEPS: Relays<AppAbout>
  CF_VERSION_METADATA?: { id: string }
}

let worker = stepsWorker<Env>((env) => ({
  children: childrenOf(env.STORE),
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  rooms: env.ROOMS,
  of: ({ name, about }) => {
    let relay = relayFor(env.STEPS, about as AppAbout)
    return {
      headers: {
        'x-yak-kernel': '1',
        'x-store': name,
        ...about?.branch == null ? {} : { 'x-yak-branch': about.branch },
      },
      options: (_plugin, said) => ({ ...said, relay }),
    }
  },
  report: (error, request) => caught(error, { request }),
}))

export class Room extends worker.Room {
  #env: Env
  constructor(ctx: ConstructorParameters<typeof worker.Room>[0], env: Env) {
    super(ctx, env)
    this.#env = env
  }
  override alarm(): Promise<void> {
    return observed(this.#env, 'steps', () => super.alarm())
  }
}

export default {
  fetch: (
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response> =>
    observed(env, 'steps', () => worker.fetch(request, env, ctx)),
}
