// yak-build: the directory's `build` worker (@yaks/release/build-worker). It
// compiles the toolkit, has releases made again and puts each release's wrapper
// on app workers, in objects of its own (@yaks/durable-object/rung `Room`). It
// holds no key: the kernel's `AppDispatch` entrypoint calls the app account for
// it, and its `Remakes` makes a release.
import { buildWorker } from '@yaks/release/build-worker'
import type { Lent } from '@yaks/release/effects'
import type { Namespace } from '@yaks/durable-object/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { childrenOf } from '@yaks/platform/hosted-children'

type Env =
  & Bindings
  & NonNullable<Lent['scripts']>
  & NonNullable<Lent['compiler']>
  & {
    STORE: Namespace
    ROOMS: Namespace
    REMAKES: NonNullable<Lent['remakes']>
    CF_VERSION_METADATA?: { id: string }
  }

let worker = buildWorker<Env>((env) => ({
  children: childrenOf(env.STORE),
  headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  rooms: env.ROOMS,
  // What one isolate holds: the toolkit's catalog, or a script's modules on
  // their way back.
  max: 2,
  release: { scripts: env, compiler: env, remakes: env.REMAKES },
  report: (error, request) => caught(error, { request }),
}))

export class Room extends worker.Room {
  #env: Env
  constructor(ctx: ConstructorParameters<typeof worker.Room>[0], env: Env) {
    super(ctx, env)
    this.#env = env
  }
  override alarm(): Promise<void> {
    return observed(this.#env, 'build', () => super.alarm())
  }
}

export default {
  fetch: (
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response> =>
    observed(env, 'build', () => worker.fetch(request, env, ctx)),
}
