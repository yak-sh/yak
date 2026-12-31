// What this Worker lends the platform owner's doors onto every store, account
// and space (@yaks/admin/sweep-doors).
import { sweepDoor, type SweepHost } from '@yaks/admin/sweep-doors'
import { fleetStores } from '@yaks/admin/sweep-stores'
import type { Swept } from '@yaks/admin/mover'
import { door as confirmationDoor } from '@yaks/identity/confirm'
import { visits } from '@yaks/visits/visits'
import { adminWho } from './asking.ts'
import { builderOf } from './build-door.ts'
import * as dirPart from './directory.ts'
import { appStore, directory, stamping } from './directory.ts'
import { bound, type Env } from './env.ts'
import { meta, storeOf } from './speaks.ts'
import { ledgerOf } from './visit.ts'

export * from '@yaks/admin/sweep-doors'
export { GIT_COLLECT, PATH } from '@yaks/admin/sweep-stores'

let hostOf = (env: Env): SweepHost => ({
  directory: () => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  visits: (only) => visits(ledgerOf(env), only),
  meta: () => meta(env),
  write: stamping(env),
  now: () => env.CLOCK?.now() ?? Date.now(),
  store: (child) => storeOf(env.STORE, child),
  who: (req, role) => adminWho(env, req, role),
  appStore: (space, app) => appStore(env.STORE, space, app, env),
  builder: (space) => builderOf(env, space),
  closing: async (...asked) =>
    (await import('./erase.ts')).closing(env, ...asked),
  closed: async (...asked) =>
    (await import('./erase.ts')).closed(env, ...asked),
  purge: (space, person) =>
    confirmationDoor(space, 'account', person, undefined, env),
  abandoned: async () => (await import('./erase.ts')).abandoned(env),
  icons: async (req, dir, who) =>
    (await import('./facets/app-icons.ts')).appIcons(req, env, dir, who),
  archives: async (id) =>
    (await import('@yaks/sandbox/held')).heldBy([env.WORKBENCH, env.CODER], id),
  blobs: env.BLOBS,
  posters: env.POSTERS,
})

export let stores = (env: Env): Promise<Swept[]> =>
  fleetStores(hostOf(env)).list()

export let storeNamed = (env: Env, name: string): Promise<Swept | null> =>
  fleetStores(hostOf(env)).named(name)

export let fetch = (req: Request, env: Env): Promise<Response> =>
  sweepDoor(req, hostOf(env))
