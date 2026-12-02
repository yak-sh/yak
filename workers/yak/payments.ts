// The payment provider the platform takes money through: the one config.ts
// `payments` names, lent under its name (lent.ts) with the options its entry
// gives it, every secret among them read from the Worker's environment at
// its use. Nothing here names a provider: billing.ts sells a space its plan
// and reward.ts moves an invite's month through the plans it lends, and
// sell.ts connects a seller and opens their checkouts through its shops.
import type { Payments, Plans, Sale, Shops } from '@yaks/host/payments'
import { CallError } from '@yaks/tools/errors'
import { borrowedDonation, donationSeller } from '@yaks/platform/donation-loans'
import { payments as config, sandboxPayments as sandbox } from './config.ts'
import { sharing } from './lib/shared.ts'
import { directory, fetch, type Space } from './directory.ts'
import { bound, type Env } from './env.ts'
import { caught } from './defects.ts'

// One lending per environment. Its options read the environment as they are
// used, so a key put after the first call is used by the next.
let held = new WeakMap<object, Payments>()

let lend = async (env: object, settings: typeof config) => {
  let all = await (await import('./lent.ts')).lent(env, 'payments', settings)
  if (!Object.hasOwn(all, settings.via)) {
    throw new Error(`no payment provider ${settings.via} is lent`)
  }
  return all[settings.via]
}

/** The payment provider config.ts `payments` lends as its `via`. */
export let payments = (env: object): Promise<Payments> =>
  sharing(held, env, () => lend(env, config))

let heldSandbox = new WeakMap<object, Payments>()

export let sandboxPayments = (env: object): Promise<Payments> =>
  sharing(heldSandbox, env, () => lend(env, sandbox))

/** The account and provider a fund can accept gifts through. A deployment
 * already running in test mode can use its own connected sellers. */
export let donationAccount = async (
  env: Env,
  space: Space,
  test: boolean,
): Promise<{ shops: Shops; account: string; designation?: string } | null> => {
  let primary = await shops(env)
  let borrowed = () =>
    borrowedDonation(directory(bound(env.DIRECTORY, fetch, env)), space, via)
  if (test && primary.mode() != 'test') {
    let sandbox = (await sandboxPayments(env)).shops
    return sandbox.mode() == 'test' && env.STRIPE_SANDBOX_ACCOUNT
      ? {
        shops: sandbox,
        account: env.STRIPE_SANDBOX_ACCOUNT,
        designation: (await borrowed())?.designation,
      }
      : null
  }
  if (!primary.on()) return null
  let own = donationSeller(space, via)
  if (own) return { shops: primary, account: own }
  let loan = await borrowed()
  return loan && {
    shops: primary,
    account: loan.account,
    designation: loan.designation,
  }
}

/** The plans it sells a space. */
export let plans = async (env: object): Promise<Plans> =>
  (await payments(env)).plans

/** The shops a space sells through on an account of its own. */
export let shops = async (env: object): Promise<Shops> =>
  (await payments(env)).shops

/** Open one checkout either on the provider's page or for its secured fields
 * on the app. Wallet registration and the checkout can start together. */
export let openCheckout = async (
  shops: Shops,
  account: string,
  sale: Sale,
  inPage: boolean,
  domain: string,
) => {
  if (!inPage) return { url: await shops.checkout(account, sale) }
  let pay = shops.embedded
  if (!pay?.on()) {
    throw new CallError('unavailable', 'In-page payments are unavailable.')
  }
  let [checkout] = await Promise.all([
    pay.checkout(account, sale),
    pay.walletDomain(account, domain).catch((error) => {
      caught(error, { request: 'payment wallet domain', domain })
    }),
  ])
  return { checkout }
}

/** The name a seller's row gives its provider (`seller{via}`). */
export let via = config.via
