// yak-upkeep: the directory's `upkeep` worker (@yaks/directory/upkeep-worker).
// It works in objects of its own (@yaks/durable-object/rung `Room`) and holds no
// key: the kernel's `Upkeep` entrypoint does what needs one.
import { upkeepWorker } from '@yaks/directory/upkeep-worker'
import type { Upkeep } from '@yaks/billing/effects'
import type { Kills, Trash } from '@yaks/directory/effects'
import type { Pages } from '@yaks/directory/pages-effects'
import type { Relay } from '@yaks/directory/relay'
import type { Seats } from '@yaks/directory/seats-effects'
import type { Namespace } from '@yaks/durable-object/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { childrenOf } from '../machine.ts'

type Env = Bindings & {
  STORE: Namespace
  ROOMS: Namespace
  UPKEEP: Upkeep & Trash & Kills & Pages & Seats & Relay
  CF_VERSION_METADATA?: { id: string }
}

let worker = upkeepWorker<Env>((env) => ({
  children: childrenOf(env.STORE),
  headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  rooms: env.ROOMS,
  billing: { upkeep: env.UPKEEP },
  directory: {
    trash: env.UPKEEP,
    kills: env.UPKEEP,
    pages: env.UPKEEP,
    seats: env.UPKEEP,
  },
  relay: env.UPKEEP,
  report: (error, request) => caught(error, { request }),
}))

export class Room extends worker.Room {
  #env: Env
  constructor(ctx: ConstructorParameters<typeof worker.Room>[0], env: Env) {
    super(ctx, env)
    this.#env = env
  }
  override alarm(): Promise<void> {
    return observed(this.#env, 'upkeep', () => super.alarm())
  }
}

export default {
  fetch: (
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response> =>
    observed(env, 'upkeep', () => worker.fetch(request, env, ctx)),
}
