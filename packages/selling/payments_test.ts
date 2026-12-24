// Which provider and account a gift goes to: a space's own, one lent to it, or
// the sandbox's, and never live money for a test gift.
import { equal, test } from '@yaks/testing'
import type { Payments } from '@yaks/host/payments'
import type { Space } from '@yaks/platform/directory-types'
import type { Fund } from './giving.ts'
import { donationAccount, fundPayment, type Paying } from './payments.ts'

type Mode = 'live' | 'test'

let lends = (mode: Mode) =>
  ({
    name: mode,
    shops: { on: () => true, mode: () => mode },
  }) as unknown as Payments

let seller = (account: string) => ({ via: 'card', account, ready: true })

let space = (eid: string, over: Record<string, unknown> = {}) =>
  ({
    eid,
    slug: eid,
    title: eid,
    tier: 'plus',
    seller: null,
    ...over,
  }) as unknown as Space

let church = space('church', { seller: seller('acct_church') })
let youth = space('youth')

// A deployment where the church lends the youth group its account.
let host = (mode: Mode, over: Partial<Paying> = {}) =>
  ({
    via: 'card',
    sandboxAccount: 'acct_sandbox',
    payments: () => Promise.resolve(lends(mode)),
    sandboxPayments: () => Promise.resolve(lends('test')),
    directory: () => ({
      at: () => Promise.resolve(church),
      read: () =>
        Promise.resolve([{
          entity: { eid: 'loan' },
          donation_loan: {
            lender: 'church',
            borrower: 'youth',
            account: 'acct_church',
            designation: 'Youth trip',
          },
        }]),
    }),
    ...over,
  }) as unknown as Paying

let target = async (at: Paying, of: Space, tried: boolean) => {
  let found = await donationAccount(at, of, tried)
  return found && [found.shops.mode(), found.account, found.designation]
}

test('a live gift goes to the space its own account, else the one lent to it', async () => {
  equal(await target(host('live'), church, false), [
    'live',
    'acct_church',
    undefined,
  ])
  equal(await target(host('live'), youth, false), [
    'live',
    'acct_church',
    'Youth trip',
  ])
})

test('a test gift never reaches a live account', async () => {
  for (let one of [church, youth]) {
    let found = await target(host('live'), one, true)
    equal(found?.slice(0, 2), ['test', 'acct_sandbox'])
  }
  equal(
    await target(host('live', { sandboxAccount: undefined }), church, true),
    null,
  )
  // A sandbox lent with a live key takes no test gift.
  let mislent = { sandboxPayments: () => Promise.resolve(lends('live')) }
  equal(await target(host('live', mislent), church, true), null)
})

test('a deployment in test mode uses its own connected sellers', async () => {
  equal(await target(host('test'), church, true), [
    'test',
    'acct_church',
    undefined,
  ])
})

test('a fund goes live by itself only on a paid space with a lent account', async () => {
  let fund = { autoLive: true } as unknown as Fund
  let mode = async (of: Space) => {
    let { test, account } = await fundPayment(host('live'), of, fund)
    return [test, account?.shops.mode()]
  }
  equal(await mode(youth), [false, 'live'])
  equal(await mode(space('youth', { tier: 'free' })), [true, 'test'])
})
