// Bind the Worker directory, payment provider, and app store to platform selling.
import * as sell from '@yaks/platform/sell'
import type { App, Space } from '@yaks/platform/directory-types'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { adminWho } from './asking.ts'
import { hold, take } from './attempts.ts'
import { moved } from '@yaks/platform/billing'
import { recordEvent } from './build-door.ts'
import { appStore, directory, fetch, stamp, url } from './directory.ts'
import { bound, type Env } from './env.ts'
import { heard } from './owner-news.ts'
import {
  donationAccount,
  fundPayment,
  openCheckout,
  payments,
  sandboxPayments,
  sellerWallets,
  via,
} from './payments.ts'
import { whoIs } from './session.ts'

let directoryOf = (env: Env) => directory(bound(env.DIRECTORY, fetch, env))

export let storeOfSale = (env: Env, space: Space, app: App) =>
  metaOf(appStore(env.STORE, space, app, env), {
    ...KERNEL,
    'x-yak-person': app.eid,
    'x-yak-role': 'editor',
  })

export let sellingAt = (env: Env): sell.Selling => ({
  APEX: env.APEX,
  LOCAL_DEV: env.LOCAL_DEV,
  CLOCK: env.CLOCK,
  SESSION_SECRET: env.SESSION_SECRET,
  STRIPE_SANDBOX_ACCOUNT: env.STRIPE_SANDBOX_ACCOUNT,
  via,
  directory: () => directoryOf(env),
  store: (space, app) => storeOfSale(env, space, app),
  stamp: (patch, options) => stamp(env, patch, options),
  payments: () => payments(env),
  sandboxPayments: () => sandboxPayments(env),
  donationAccount: (space, test) => donationAccount(env, space, test),
  fundPayment: (space, fund) => fundPayment(env, space, fund),
  openCheckout,
  sellerWallets: (space) => sellerWallets(env, directoryOf(env), space),
  hold: (kind, state, value) => hold(env, kind, state, value),
  take: (kind, state) => take(env, kind, state),
  whoIs: (req, role, space) => whoIs(req, env, role, space),
  adminWho: (req, role) => adminWho(env, req, role),
  appUrl: (space, app) => url(space, app, env),
  copy: async (space, app) =>
    (await (await import('./apps.ts')).copyFor(env, space, app))?.copy,
  moved,
  recordEvent: (space, event) => recordEvent(env, space, event),
  told: (people, of, whom) => heard(env, people, of, whom),
})

export {
  backAt,
  backTo,
  CALLBACK,
  cameBy,
  cart,
  feeOf,
  giftEid,
  orderEid,
  orderOf,
  priceAt,
  quoted,
  receipt,
  refusedSell,
  sale,
  selling,
  stateOf,
} from '@yaks/platform/sell'
export let sellerOf = (shop: Parameters<typeof sell.sellerOf>[0]) =>
  sell.sellerOf(shop, via)
export let callback: import('@yaks/platform/routes').Door<Env> = (at) =>
  sell.callback({ ...at, env: sellingAt(at.env) })

// Other admin doors also use the owner check and need the Worker's directory.
export let platformOwner = async (req: Request, env: Env, what: string) => {
  let at = await sell.platformOwner(req, sellingAt(env), what)
  return at instanceof Response ? at : { ...at, dir: directoryOf(env) }
}

let at =
  <A extends unknown[], R>(run: (selling: sell.Selling, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(sellingAt(env), ...args)
let door = <A extends unknown[], R>(
  run: (req: Request, selling: sell.Selling, ...args: A) => R,
) =>
(req: Request, env: Env, ...args: A): R => run(req, sellingAt(env), ...args)
export let connect = at(sell.connect)
export let linkable = at(sell.linkable)
export let linking = at(sell.linking)
export let disconnect = at(sell.disconnect)
export let buying = at(sell.buying)
export let quoteDoor = door(sell.quoteDoor)
export let refundDoor = door(sell.refundDoor)
export let apply = at(sell.apply)
export let sandboxGift = at(sell.sandboxGift)
export let giving = at(sell.giving)
export let giftStatus = at(sell.giftStatus)
export let giftRates = at(sell.giftRates)
export let fundraising = at(sell.fundraising)
export let covered = at(sell.covered)
export let giftPortal = at(sell.giftPortal)
export let statements = at(sell.statements)
export let fees = door(sell.fees)
export let houses = door(sell.houses)
export let platformFee = at(sell.platformFee)
