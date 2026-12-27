// Erasing the directory's apps, spaces and accounts (@yaks/directory/erasing,
// trash-pass, account-trash) and trashing them (@yaks/directory/trashing), over
// this Worker's stores, releases, mail, numbers and sign-in.
import type { Kind } from '@yaks/dashboard/confirm-kind'
import * as accounts from '@yaks/directory/account-trash'
import { refused as blocked } from '@yaks/directory/erase'
import * as erasing from '@yaks/directory/erasing'
import type { ErasingHost } from '@yaks/directory/erasing-host'
import { trashingOf } from '@yaks/directory/trashing'
import * as pass from '@yaks/directory/trash-pass'
import type { Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { contentOf, holding, pruned } from '@yaks/release/written'
import { wiped } from './build-door.ts'
import { declarationOf, keepDeclaration, releasedDoc } from './declaration.ts'
import { reachChanged, viewsMoved } from '@yaks/connector/app-views'
import { toolsOf } from './declared.ts'
import { appStore, draftStore } from './directory.ts'
import { domainsAt } from './domains.ts'
import type { Env } from './env.ts'
import { childrenOf } from '@yaks/platform/hosted-children'
import { spaceMail } from './mail-domains.ts'
import { keeping } from './numbers.ts'
import { plans } from './payments.ts'
import { cleared } from './sample.ts'
import { purgedAll } from './sandbox.ts'
import { meta, storeOf } from './speaks.ts'
import { purgeTunnel } from './tunnel.ts'

/** The trash (@yaks/directory/trashing) over this Worker's stores. */
export let {
  rehoming,
  trash,
  untrash,
  sharedWords,
  trashSpace,
  untrashSpace,
} = trashingOf<Env>({
  store: (env, space, app) => appStore(env.STORE, space, app),
  draft: (env, space, app, release) =>
    draftStore(env.STORE, space, app, release),
  children: (env) => childrenOf(env.STORE),
  meta: (env) => meta(env),
  declarationOf: (...asked) => declarationOf(...asked),
  keepDeclaration: (...asked) => keepDeclaration(...asked),
  releasedDoc: (...asked) => releasedDoc(...asked),
  toolsOf: (...asked) => toolsOf(...asked),
  viewsMoved: (...asked) => viewsMoved(...asked),
  reachChanged: (...asked) => reachChanged(...asked),
})

// What this Worker lends beside its bindings and its domains' host.
let lent = (env: Env) => ({
  STORE: env.STORE && childrenOf(env.STORE),
  meta: () => meta(env),
  store: (name: string) => storeOf(env.STORE, name),
  releases: { holding, contentOf, pruned },
  cleared: (store: string) => cleared(env, store),
  numbers: () => keeping(env),
  spaceMail: (dir) => spaceMail(env, dir),
  purgeTunnel: (...asked) => purgeTunnel(env, ...asked),
  wiped: async (space) => {
    await wiped(env, space.eid)
    await purgedAll(env, space)
  },
  signedOut: async (person) => {
    await (await import('./identity.ts')).unheld(env, person)
    if (env.WIRE) {
      await (await import('@yaks/connector/person-wire'))
        .eraseActivity(env, person)
    }
  },
  reachChanged: (person) => reachChanged(env, person),
  trashSpace: (...asked) => trashSpace(env, ...asked),
  rehoming: (...asked) => rehoming(env, ...asked),
} satisfies Partial<ErasingHost>)

/** This Worker as the host its directory erases on. It inherits its bindings,
 * as `domainsAt` does and for the same reason. */
let erasingAt = (env: Env): ErasingHost =>
  Object.assign(Object.create(domainsAt(env)), lent(env))

let at =
  <A extends unknown[], R>(run: (host: ErasingHost, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(erasingAt(env), ...args)

let kindAt = <T>(kind: Kind<T, ErasingHost>): Kind<T, Env> => ({
  ...kind,
  find: (dir, space, target, env, person) =>
    kind.find(dir, space, target, erasingAt(env), person),
  act: (env, ...rest) => kind.act(erasingAt(env), ...rest),
})

export let emptied = at(erasing.emptied)
export let erase = at(erasing.erase)
export let erased = at(erasing.erased)
export let vacated = at(erasing.vacated)
export let trashDue = at(pass.trashDue)
export let trashed = at(pass.trashed)
export let abandoned = at(pass.abandoned)
export let closing = at(accounts.closing)
export let closed = at(accounts.closed)
/** Why a space may not be deleted now, or nothing. */
export let refused = (space: Space, env: Host): Promise<string> =>
  blocked(space, env, plans)

export let trashedApp = kindAt(erasing.trashedApp)
export let trashedCredential = kindAt(erasing.trashedCredential)
export let trashedAccount = kindAt(accounts.trashedAccount)
