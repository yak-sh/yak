// yak-model: the `model` worker of every space's Operator
// (@yaks/operator/operator-model-worker). It works in objects of its own
// (@yaks/durable-object/rung `Room`) and holds no key: the kernel's `SpaceSteps`
// entrypoint runs what it claims.
import { relayFor, type Relays } from '@yaks/directory/relay'
import type { Namespace } from '@yaks/durable-object/door'
import { modelWorker } from '@yaks/operator/operator-model-worker'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { stacksOf } from '@yaks/platform/hosted-children'

type Env = Bindings & {
  STORE: Namespace
  BUILDER: Namespace
  ROOMS: Namespace
  STEPS: Relays<{ space: string }>
  CF_VERSION_METADATA?: { id: string }
}

// The longest model step logged took over 12 minutes, and a room's alarm has
// 15, so a room takes runs for two and leaves each at least 13.
let STAYING = 2 * 60_000

let worker = modelWorker<Env>((env) => ({
  children: stacksOf(env),
  version: env.CF_VERSION_METADATA?.id,
  rooms: env.ROOMS,
  staying: STAYING,
  of: ({ name }) => {
    let relay = relayFor(env.STEPS, { space: name })
    return {
      headers: { 'x-yak-kernel': '1', 'x-space-eid': name },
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
    return observed(this.#env, 'model', () => super.alarm())
  }
}

export default {
  fetch: (
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response> =>
    observed(env, 'model', () => worker.fetch(request, env, ctx)),
}
