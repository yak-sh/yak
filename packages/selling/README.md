# @yaks/selling

Selling through yaks.app: seller accounts, sales, purchases of priced apps,
giving and fundraising, quotes and refunds. It imports what it needs of
[@yaks/platform](../platform/README.md), which does not import it. Each name
below is `@yaks/selling/<name>`.

## Sales and giving

`sale-routes` serves customer receipts, subscriptions, private artifacts,
merchant quote and refund requests, and donation settings. The app host supplies
the authenticated caller, the seller's app store, payment and blob operations,
image resizing, and the page renderer. The routes check the caller's authority
before returning seller or buyer data.

`payments` chooses the account a gift goes to, keeps live and test money apart,
and opens a sale's checkout. `payment-doors` verifies webhooks through the
provider and applies them to billing and selling.

The arithmetic a checkout, a page and a letter share is pure, so no payment
provider is called here. `fee` is the platform's share of a sale and `giving` is
what a donor is charged:

```ts
import { kept, rate } from '@yaks/selling/fee'
import { charge } from '@yaks/selling/giving'
import { equal } from '@yaks/testing'

let card = { bps: 290, cents: 30 }
equal(rate(100), '1%')
equal(kept(2000, 100, card), { provider: 88, platform: 20, seller: 1892 })
equal(charge({ cents: 10000, cover: true }, card, 50), {
  asked: { cents: 10000, monthly: false, cover: true },
  charge: { cents: 10000, covered: 330, total: 10330 },
})
```

## Priced apps

- `purchases`: a space's purchase of a priced app,
  `purchase{of, space, buyer, checkout, subscription, until, version}`: which
  spaces still have to buy it (`owing`), the checkout on the maker's account
  (`buyCopy`), the row a paid one leaves (`boughtCopy`), kept to its
  subscription's paid term (`renew`), and what a buyer coming back is given
  (`returned`), the release they bought where the offer is withdrawn
  (`soldOffer`); what the maker is told of a second payment that bought nothing
  (`paidTwice`)
- `offer`: whether a published app is on offer: `offerBlock`, the one rule the
  offer listing and the gallery verbs' refusals read; and `offerRefusal`, the
  words a refusal gives for an app that is not on offer: the state it is off the
  offer by, and the calls that clear it, each with whose call it is

## Customers

- `customers`: the people an app serves who hold nothing in it: `isCustomer`,
  `remember`, which keeps one as `app_customer{app, person}` through a host's
  `Ledger`, and `customerCaller` with `offeredTo`, the commands the app opens to
  them

## Modules

- Selling: `sell`, `sales`, `sale-routes`, `sale-recovery`, `sale-request`,
  `sale-private`, `sale-artifacts`, `service-quotes`, `service-refunds`,
  `space-selling-tools`, `price`, `pricing`, `fee`.
- Payments and the Selling page: `payments`, `payment-doors`, `payment-rows`,
  `payment-view`, `payment-browser`, `payment-page` (the page as the server
  sends it), `embedded-payment`. `payment-reads` reads and writes what the
  Selling and Billing pages show, over the `PaymentHost` its host lends; a
  plan's own rows and page are @yaks/billing's.
- `space-reach`: what a host lends the space tools.
- Giving and fundraising: `donation-loans`, `fundraising`, `fundraising-orders`,
  `gift-savings`, `giving`, `giving-view`, `giving-pages`, `giving-routes`,
  `giving-browser`.
- Order photos: `reference-files`, and `reference-probe`, a seller binding over
  an in-process bucket for an app's tests.
- Support contracts: `support-contract`, `support-contract-service`,
  `support-contract-view`, and `support-contract-door`, which reads and sets
  them and answers their forms over what a host lends.
- App services, the operations one app offers another app's people:
  `service-call`, `service-authority`, `service-consent` (the page where a
  person allows them) and `service-api`, over what a host lends (`service-host`)
- `vocab`: the words fundraising adds to an app's store.
- `effects`: `refund_sale`, a merchant's payment refunded under its durable
  request identity, where the host lends the store's `shop`.
