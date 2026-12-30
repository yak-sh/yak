// How the platform takes money through the providers its host lends: which
// account a gift goes to, whether a fund runs live or in test, the domains a
// wallet button is registered for, and how a checkout opens. The provider's
// wire is its own (@yaks/host/payments `Shops`), and the host picks the
// provider (@yaks/host/lending `lent`).
//
// Live and test money never mix: a test checkout uses the sandbox provider
// and its own account, or the primary one only where that is itself in test.
import type { Payments, PaymentSession, Sale, Shops } from '@yaks/host/payments'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import type { SpaceDomain } from '@yaks/billing/billing-host'
import type { Space } from '@yaks/platform/directory-types'
import {
  borrowedDonation,
  changeDonationLoan,
  donationBorrowers,
  type DonationDirectory,
  donationSeller,
} from './donation-loans.ts'
import type { Fund } from './giving.ts'
import { type Host, spaceHost } from '@yaks/platform/host'
import { paid } from '@yaks/platform/plans'

export type PaymentDirectory = DonationDirectory & {
  hosts: (space: Pick<Space, 'eid'>) => Promise<SpaceDomain[]>
}

/** The payment providers a host lends, and where grants are read. */
export type Paying = Host & {
  /** the name a seller's row gives its provider */
  via: string
  /** the sandbox's connected account, for a gift tried in test */
  sandboxAccount?: string
  payments: () => Promise<Payments>
  sandboxPayments: () => Promise<Payments>
  directory: () => PaymentDirectory
}

/** The provider and account a gift is paid through, and what it is for where
 * the account is another space's. */
export type DonationTarget = {
  shops: Shops
  account: string
  designation?: string
}

/** The account and provider a fund can accept gifts through. A deployment
 * already running in test mode can use its own connected sellers. */
export let donationAccount = async (
  host: Paying,
  space: Space,
  test: boolean,
): Promise<DonationTarget | null> => {
  let primary = (await host.payments()).shops
  let borrowed = () => borrowedDonation(host.directory(), space, host.via)
  if (test && primary.mode() != 'test') {
    let sandbox = (await host.sandboxPayments()).shops
    return sandbox.mode() == 'test' && host.sandboxAccount
      ? {
        shops: sandbox,
        account: host.sandboxAccount,
        designation: (await borrowed())?.designation,
      }
      : null
  }
  if (!primary.on()) return null
  let own = donationSeller(space, host.via)
  if (own) return { shops: primary, account: own }
  let loan = await borrowed()
  return loan && {
    shops: primary,
    account: loan.account,
    designation: loan.designation,
  }
}

/** Resolve the fund's mode and account together for the page and checkout. */
export let fundPayment = async (
  host: Paying,
  space: Space,
  fund: Fund,
  /** asked from a draft, which takes test gifts alone */
  draft = false,
): Promise<{
  test: boolean
  account: DonationTarget | null
}> => {
  if (draft) {
    return { test: true, account: await donationAccount(host, space, true) }
  }
  let mode = (await host.payments()).shops.mode()
  if (fund.autoLive && mode == 'live' && paid(space.tier)) {
    let account = await donationAccount(host, space, false)
    if (account?.designation) return { test: false, account }
  }
  let test = !!(fund.autoLive || fund.test || mode == 'test')
  let account = test || paid(space.tier)
    ? await donationAccount(host, space, test)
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
  host: Paying,
  dir: PaymentDirectory,
  spaces: Pick<Space, 'eid' | 'slug'>[],
  account: string,
) => {
  let pay = (await host.payments()).shops.embedded
  if (!pay?.on()) return
  await Promise.all(spaces.map(async (space) => {
    let register = (domain: string) => registerWallet(pay, account, domain)
    let canonical = register(spaceHost(host, space.slug))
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
export let sellerWallets = async (
  host: Paying,
  space: Space,
) => {
  let account = donationSeller(space, host.via)
  if (!account) return
  let dir = host.directory()
  try {
    let borrowers = await donationBorrowers(dir, space, account)
    await spaceWallets(host, dir, [space, ...borrowers], account)
  } catch (error) {
    caught(error, {
      request: 'register seller wallet domains',
      space: space.slug,
    })
  }
}

/** Grant donation access and register the borrower's domains on that account. */
export let shareDonationAccount = async (
  host: Paying,
  dir: PaymentDirectory,
  lender: Space,
  owner: string,
  act: Parameters<typeof changeDonationLoan>[4],
  headers?: Record<string, string>,
) => {
  let loan = await changeDonationLoan(
    dir,
    lender,
    owner,
    host.via,
    act,
    headers,
  )
  if (!loan) return
  try {
    await spaceWallets(host, dir, [loan.borrower], loan.account)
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
): Promise<
  {
    url: string
    checkout?: undefined
  } | {
    url?: undefined
    checkout: PaymentSession
  }
> => {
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
