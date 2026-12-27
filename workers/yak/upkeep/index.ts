// yak-upkeep: the `upkeep` worker of the directory and of every app's store
// (@yaks/directory/upkeep-worker).
// It works in objects of its own (@yaks/durable-object/rung `Room`) and holds no
// key: the kernel's `Upkeep` entrypoint does what needs one.
import { upkeepWorker } from '@yaks/directory/upkeep-worker'
import type { Upkeep } from '@yaks/billing/effects'
import type { Backup, Erasures, Kills, Trash } from '@yaks/directory/effects'
import type { Pages } from '@yaks/directory/pages-effects'
import { type Relay, relayFor, type Relays } from '@yaks/directory/relay'
import type { Seats } from '@yaks/directory/seats-effects'
import type { Namespace } from '@yaks/durable-object/door'
import type { AppAbout } from '@yaks/platform/app-letters'
import { type AppUpkeep, lent } from '@yaks/platform/app-upkeep'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { stacksOf } from '@yaks/platform/hosted-children'

type Env = Bindings & {
  STORE: Namespace
  BUILDER: Namespace
  ROOMS: Namespace
  UPKEEP:
    & Upkeep
    & Trash
    & Kills
    & Backup
    & Pick<Erasures, 'exclude'>
    & Pages
    & Seats
    & Relay
    & Relays<AppAbout>
    & AppUpkeep
  CF_VERSION_METADATA?: { id: string }
}

let worker = upkeepWorker<Env>((env) => ({
  children: stacksOf(env),
  headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  rooms: env.ROOMS,
  billing: { upkeep: env.UPKEEP },
  directory: {
    trash: env.UPKEEP,
    erasures: env.UPKEEP,
    backup: env.UPKEEP,
    kills: env.UPKEEP,
    pages: env.UPKEEP,
    seats: env.UPKEEP,
  },
  relay: env.UPKEEP,
  of: ({ kind, name, about }) => {
    if (kind != 'app') return
    let own = lent(env.UPKEEP, about as AppAbout)
    let relay = relayFor(env.UPKEEP, about as AppAbout)
    return {
      headers: { 'x-yak-kernel': '1', 'x-store': name },
      options: (plugin, said) => ({ ...said, ...own[plugin], relay }),
    }
  },
  report: (error, request, work) => caught(error, { request, ...work }),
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
