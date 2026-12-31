---
name: selling
description: "Payments (yaks.app). Accepting payments with Stripe: which ways to pay work (cards, Apple Pay, Google Pay and what the seller turns on in Stripe; not PayPal or Venmo) and saying so to the person, how a seller connects their own Stripe account to a space (Stripe Connect), the product component, the ./api/pay/checkout endpoint for Stripe's checkout page and in-page payments, why a page never posts a price, the order row and the buyer's confirmation email written when the payment completes, refunds and disputes, who can read an order, monthly and yearly subscriptions, donations to a fund (one-time or monthly, cover-the-fee, receipts, year-end statements, cancelling), selling copies of a published app, test mode, and why a card number never reaches your app."
---

# Payments

Apps on a paid plan (the Plus plan or the Pro plan) can accept payments through
Stripe, the **payment provider** yaks.app uses. The seller connects their own
Stripe account to their space once. Any app in that space can then post a cart
to `./api/pay/checkout` and choose between Stripe's hosted checkout page and an
in-page payment form with Stripe's Payment Element. Both use the same seller
account. When Stripe confirms the payment by webhook, the platform writes an
`order` row to the app's store and emails the buyer from the app's own address.

The app sets no API key, receives no webhook and needs no `worker.js`. The
charge is made _on_ the seller's Stripe account, in the seller's name: the
platform creates the charge and takes a fee from it, the way an app store does;
the fee is listed on <https://yaks.app/pricing>. The rest settles into the
seller's own Stripe balance, on their own payout schedule, and the seller
handles refunds and disputes in their own Stripe dashboard.

Back to the map: <https://yaks.app/docs.md>

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Ways to pay](ways-to-pay.md)
- [Security guarantees](security-guarantees.md)
- [Connecting a Stripe account](connecting-a-stripe-account.md)
- [Products: the product component](products-the-product-component.md)
- [The checkout endpoint](the-checkout-endpoint.md): Stripe's hosted checkout
  page; In-page payments
- [Orders: the order component](orders-the-order-component.md): The back office
- [Customer privacy](customer-privacy.md): Private artifacts
- [Document quotes](document-quotes.md)
- [Merchant refunds](merchant-refunds.md)
- [Subscriptions](subscriptions.md)
- [Selling copies of an app](selling-copies-of-an-app.md)
- [Donations](donations.md)
- [Testing with Stripe test mode](testing-with-stripe-test-mode.md)
- [How it works: Stripe Connect direct charges](how-it-works-stripe-connect-direct-charges.md)
- [Not supported](not-supported.md)
