// The payment provider the platform takes money through: the one config.ts
// `payments` names, lent under its name (lent.ts) with the options its entry
// gives it, every secret among them read from the Worker's environment at
// its use. Nothing here names a provider: billing.ts sells a space its plan
// and reward.ts moves an invite's month through the plans it lends, and
// sell.ts connects a seller and opens their checkouts through its shops.
import type { Payments, Plans, Sale, Shops } from '@yaks/host/payments'
import { CallError } from '@yaks/tools/errors'
import {
  borrowedDonation,
  changeDonationLoan,
  donationBorrowers,
  donationSeller,
} from '@yaks/platform/donation-loans'
import { spaceHost } from '@yaks/platform/host'
import type { Fund } from '@yaks/platform/giving'
import { paid } from '@yaks/platform/plans'
import type { Provider } from '@yaks/platform/blockers'
import { payments as config, sandboxPayments as sandbox } from './config.ts'
import { sharing } from './lib/shared.ts'
import { type Directory, directory, fetch } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { bound, type Env } from './env.ts'
import { caught } from '@yaks/workerd/defects'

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

/** Resolve the fund's mode and account together for the page and checkout. */
export let fundPayment = async (env: Env, space: Space, fund: Fund) => {
  let mode = (await shops(env)).mode()
  if (fund.autoLive && mode == 'live' && paid(space.tier)) {
    let account = await donationAccount(env, space, false)
    if (account?.designation) return { test: false, account }
  }
  let test = !!(fund.autoLive || fund.test || mode == 'test')
  let account = test || paid(space.tier)
    ? await donationAccount(env, space, test)
    : null
  return { test, account }
}

let registerWallet = async (
  pay: NonNullable<Shops['embedded']>,
  account: string,
  domain: string,
) => {
  try {
    await pay.walletDomain(account, domain)
  } catch (error) {
    caught(error, { request: 'payment wallet domain', domain })
  }
}

let spaceWallets = async (
  env: Env,
  dir: Directory,
  spaces: Pick<Space, 'eid' | 'slug'>[],
  account: string,
) => {
  let pay = (await shops(env)).embedded
  if (!pay?.on()) return
  await Promise.all(spaces.map(async (space) => {
    let register = (domain: string) => registerWallet(pay, account, domain)
    let canonical = register(spaceHost(env, space.slug))
    let custom = await dir.hosts(space).catch((error) => {
      caught(error, {
        request: 'read payment wallet domains',
        space: space.slug,
      })
      return []
    })
    await Promise.all([
      canonical,
      ...custom.filter((host) =>
        host.serves && host.stage == 'active' && !host.trashed && !host.to
      ).map((host) => register(host.name)),
    ])
  }))
}

/** Register the seller's and its borrowers' payment domains on its account. */
export let sellerWallets = async (env: Env, dir: Directory, space: Space) => {
  let account = donationSeller(space, via)
  if (!account) return
  try {
    let borrowers = await donationBorrowers(dir, space, account)
    await spaceWallets(env, dir, [space, ...borrowers], account)
  } catch (error) {
    caught(error, {
      request: 'register seller wallet domains',
      space: space.slug,
    })
  }
}

/** Grant donation access and register the borrower's domains on that account. */
export let shareDonationAccount = async (
  env: Env,
  dir: Directory,
  lender: Space,
  owner: string,
  act: Parameters<typeof changeDonationLoan>[4],
  headers?: Record<string, string>,
) => {
  let loan = await changeDonationLoan(dir, lender, owner, via, act, headers)
  if (!loan) return
  try {
    await spaceWallets(env, dir, [loan.borrower], loan.account)
  } catch (error) {
    caught(error, {
      request: 'register borrower wallet domains',
      space: loan.borrower.slug,
    })
  }
}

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
    registerWallet(pay, account, domain),
  ])
  return { checkout }
}

/** The name a seller's row gives its provider (`seller{via}`). */
export let via = config.via

/** What people call the provider. */
export let providerTitle = config.title

/** What people call the provider and its bank debits, and where a seller
 * turns those on. */
export let provider: Provider = {
  title: config.title,
  ...config.bankDebit ? { bankDebit: config.bankDebit } : {},
  ...config.methods ? { methods: config.methods } : {},
}
