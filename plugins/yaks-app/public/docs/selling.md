---
doc:
  title: Payments
guide:
  slug: selling
  asks:
    - say: 'Set the bakery up to take card payments in the shop we already built.'
      needs: ['tool:space_sell']
  brief: accepting payments by card, Apple Pay and Google Pay through Stripe, on its checkout page or a form in your app (a paid plan; no PayPal or Venmo)
  description: >-
    Accepting payments with Stripe: which ways to pay work (cards, Apple Pay,
    Google Pay and what the seller turns on in Stripe; not PayPal or Venmo)
    and saying so to the person, how a seller connects their own Stripe
    account to a space (Stripe Connect), the product component, the
    ./api/pay/checkout endpoint for Stripe's checkout page and in-page payments, why
    a page never posts a price, the order row and the buyer's confirmation
    email written when the payment completes, refunds and disputes, who can
    read an order, monthly and yearly subscriptions, donations to a fund
    (one-time or monthly, cover-the-fee, receipts, year-end statements,
    cancelling), selling copies of a published app, test mode, and why a card number never reaches your app.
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

## Ways to pay

The buyer pays on Stripe, so the ways to pay are the ones Stripe offers the
seller's account:

- **Cards**, always.
- **Apple Pay and Google Pay**, on devices that have them. Stripe's checkout
  page shows them with nothing to set up; an in-page form shows them once the
  payment account registers the app's domain.
- **What the seller turns on in their own Stripe Dashboard**, under payment
  methods, where Stripe offers it in the seller's country: Link, Cash App Pay or
  Klarna, for example. The platform names no list for an ordinary cart, so
  Stripe shows each buyer the methods the seller's account has turned on and
  that suit that buyer. A quote with shipping takes cards (and the wallets that
  pay by card) only.

**Not accepted: PayPal, Venmo**, Zelle, and Strike or any other cryptocurrency.
Stripe has no Venmo, and takes PayPal only for a business based in Europe that
sells on its own account, never through a platform like yaks.app whose sellers
each take their own payments.

Taking any payment needs a paid plan and a Stripe account connected to the space
([below](#connecting-a-stripe-account)).

**When someone asks for a way to pay that is not here, tell them.** Say which of
the methods they named work, which do not, and that taking payments needs a paid
plan and a connected Stripe account. Then build checkout with what works. Never
draw a button or a line for a method that cannot work ("PayPal (not connected)",
"Venmo, coming soon"), and never send buyers to the seller's own PayPal.me,
Venmo or Cash App handle in place of checkout: a payment made that way writes no
order, sends no receipt, and leaves the app unable to tell who paid or for what.

## Security guarantees

**A card number never reaches this platform or your app.** Buyers enter it on
Stripe's checkout page or in Stripe's secured frames inside your form. Use the
Payment Element for card details when building an in-page payment form.

Two more rules follow from the same design:

- **A page never posts a price.** It posts which product and how many; the
  endpoint reads `price_cents` from the `product` row itself. A price posted
  from a browser is a price the buyer can edit, so the price is never sent from
  the browser at all.
- **No order is written by the page**, and none by the success URL Stripe
  redirects the buyer to. A buyer who closes that tab has still paid. The order
  is written only when Stripe reports to the platform that the payment
  completed.

Both rules hold under every `access` mode. On an `open` app a visitor can add
rows of their own, but only owners and editors can write a `product`, and only
the platform can write an `order`'s properties.

## Connecting a Stripe account

Connecting an account and creating new checkout sessions require a paid plan:
the Plus plan or the Pro plan. On the free plan the checkout endpoint refuses
with `403` and the code `plus_required`. After a downgrade, existing orders,
refunds and disputes still update, and the Stripe account stays connected. See
<https://yaks.app/pricing> for plans.

The seller connects once per space, not per app: with the `space_sell` tool, or
the button on the space's Selling page. Either makes a new Stripe account and
opens Stripe's own onboarding, where the seller enters their business details
and bank account, and returns them to yaks.app when it is finished. Stripe
decides when the account may accept charges, and the space records that as
`seller.ready`.

A seller who already has a Stripe account connects it instead, from the link
under that button on the Selling page: Stripe asks them to sign in and allow
yaks.app, and hands them back. The space then sells through that account exactly
as through a new one, at the same fee. Its details are changed in the seller's
own Stripe Dashboard. An account sells for one space at a time.

Until then the checkout endpoint refuses with `409` and the code `not_selling`,
so a page can show "this shop is not open yet" instead of failing when somebody
tries to buy. The app does not need to change when onboarding finishes; the same
page starts accepting payments.

The seller keeps their account, their money, their customer relationship and
their refunds. The seller never pastes a secret key anywhere, and payments need
no `store_connection_need`.

## Products: the `product` component

A product is an ordinary entity: `doc` for its title and description, and
`product` for the rest. **`product` is one of the platform's own components**,
like `task` and `comment`, so every app already has it and no `vocab.json`
declares it. It is the platform's because the checkout endpoint reads
`price_cents` from this row, and the platform defines every component it charges
money against.

    product { price_cents, interval, sizes, stock, image }

`sizes` lists the variants you offer, comma separated; a page turns one of them
into the `options` of a cart line. `stock` is a count the app keeps itself:
nothing on the platform decrements it.

    { "entity": { "eid": "$tee" },
      "alias": { "name": "shirt:everyday-charcoal" },
      "doc": { "title": "Everyday Tee — Charcoal",
               "body": "Heavyweight cotton, boxy cut." },
      "product": { "price_cents": 2800, "sizes": "S, M, L, XL",
                   "stock": 24, "image": "tee-charcoal.svg" } }

`price_cents` is always a whole number of cents. `2800` is $28.00; a price
written as `28` sells the shirt for $0.28. The `alias` makes a seed file safe to
load twice (<https://yaks.app/docs/store.md>).

A page reads products from the store like any other rows:

    import { subscribe } from './api/client.js'

    subscribe('.product&?doc', draw)

## The checkout endpoint

### Stripe's hosted checkout page

    POST ./api/pay/checkout
    { "items": [ { "product": "<eid>", "qty": 2, "options": "M" } ],
      "email": "ana@example.com",
      "success": "?ordered={CHECKOUT_SESSION_ID}",
      "cancel": "" }

    → 200 { "url": "https://checkout.stripe.com/c/pay/cs_test_…" }

The endpoint is on the app's own origin, under its `/api/`, so a page calls it
with an ordinary `fetch` and an app's `worker.js` calls it through `env.STORE`.
A guest can call it: the buyer has no yaks.app account and never needs one. That
is why checkout is a platform endpoint and not code an app has to be trusted
with.

- **`items`** lists what to sell: the product's eid, the quantity, and `options`
  for a variant (a size, a colour), which is appended to the line the buyer
  reads on Stripe's page. The endpoint reads the title and the price from each
  row. A product it cannot find, or one priced at zero, is refused before Stripe
  is called. An order holds about ten different lines at most: the cart is sent
  to the webhook as one Stripe metadata value, and a metadata value holds 500
  characters. A larger cart is refused, with how many lines fit, rather than
  truncated.
- **`email`** is optional. It prefills Stripe's checkout page. An in-page
  payment form displays the Checkout Session's email when it is already set.
- **`success`** and **`cancel`** are relative to the app's own root, so nothing
  in your page hard-codes the app's name and an installed copy redirects its
  buyers back to itself. `{CHECKOUT_SESSION_ID}` is a literal that Stripe
  replaces with the session id when it redirects. If both are omitted, the app's
  root is used.

The complete call from a page:

    let r = await fetch('./api/pay/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: cart.map((l) => ({ product: l.product, qty: l.qty,
                                  options: l.options })),
        success: '?ordered={CHECKOUT_SESSION_ID}',
      }),
    })
    let out = await r.json()
    if (!r.ok) return say(out.error.message)
    location.href = out.url

A refusal has the same shape as every refusal on yaks.app,
`{"error": {"code": …, "message": …}}`. Show `out.error.message` to the buyer.
Use the `not_selling` code to handle a space that has yet to connect a ready
Stripe account.

### In-page payments

Add `embedded: true` to the same checkout request to receive
`{ checkout: { clientSecret, publishableKey, account? } }` in place of
`{ url }`. This works for carts, subscriptions and quotes. Use the same flag
with `POST ./api/pay/give` for donations. Import `mountPayment` from
`./api/embedded-payment.js` and pass the returned `checkout` to it.

```html
<form id="payment">
  <label>Name <input name="name" autocomplete="name" required></label>
  <label>Email <input name="email" type="email" autocomplete="email" required></label>
  <div data-wallets hidden></div>
  <div data-payment-element></div>
  <p data-payment-status role="status"></p>
  <output data-payment-total></output>
  <button type="submit" disabled>Pay</button>
</form>
```

After a successful checkout request, mount the form with:

    import { mountPayment } from './api/embedded-payment.js'

    await mountPayment(document.querySelector('#payment'), out.checkout, () => {
      location.href = '?payment=submitted'
    }, { appearance: { variables: { colorPrimary: '#153d2a' } } })

`success` is the return URL when Stripe needs to redirect the buyer for
authentication. Otherwise the callback runs on the app's page. Use the
server-written order or gift to confirm payment before fulfilling it. Apple Pay
and Google Pay appear on supported devices once the payment account registers
the app's domain.

## Orders: the `order` component

When the payment completes, Stripe notifies the platform, and the platform
writes one row into the app's own store:

    order { session, account, items, total_cents, fee_cents, email, status }

`order` is one of the platform's own components, so every app already has it and
no `vocab.json` declares it. Only the platform writes its properties: no page,
member or visitor can write one, and an owner may delete an order row. `status`
starts as `paid` and then follows the charge: `partially_refunded` or `refunded`
when the seller gives money back, `disputed` while a buyer's dispute is open,
then `paid` again if the seller wins the dispute or `lost` if the buyer's bank
reverses the charge. The buyer receives a confirmation email from the app's own
address, `<space>.<app>@yaks.app`, listing the items and the total
(<https://yaks.app/docs/mail.md>), and a reply to it is stored in the app's
store as mail the seller can read.

Subscribe to orders to keep the seller's list current as payments come in.

    import { me, subscribe } from './api/client.js'

    let mine = await me()
    if (mine.writes) subscribe('.order&?doc', draw)

See
[Live data and collaboration](https://yaks.app/docs/store.md#live-data-and-collaboration).

The whole query syntax works on orders (<https://yaks.app/docs/querying.md>):
`.order.status=paid`, `.order.total_cents>=5000`, or a bare word for full-text
search. An agent runs the same query through `graph_query`, so "what sold this
week" is one call with no page open.

### The back office

A seller who wants the orders, customers, products and refunds of a shop in one
place needs no page of their own for it. The back office is a published app
(`app_install(name: 'back-office')`) that runs any shop's store: install it,
then attach it to the app that sells with
`store_attach(app: 'back-office', store: '<shop>', binding: 'STORE')`
(<https://yaks.app/docs/sharing.md>). It lists the orders newest first with
every other component the shop's own app keeps on each one, groups the people on
orders as customers, edits products, and refunds through `/pay/refunds`. It is
an ordinary app, so a different back office is one more app attached the same
way.

## Customer privacy

Orders, quotes and receipt mail are private to the seller's editors and owners,
including when the app's catalog is public. A visitor's graph queries cannot
read those rows. The platform records the verified buyer or guest browser at
checkout; an email address or a payment session id grants no access.

`GET ./api/pay/orders/<order-eid>` returns the buyer's own receipt: its title,
items, total and payment status, with document quote details when applicable. It
also accepts the quote eid returned by checkout. A guest uses the browser that
started checkout; a signed-in buyer can use another signed-in browser. Another
customer or a visitor without that authority receives `404`. Provider account
and payment identifiers remain on the seller's graph.

### Private artifacts

A worker that has checked its customer's authority can store private print files
through `env.APP`:

    await env.APP.fetch('/pay/artifacts?buyer=' + person + '&via=' + via, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-yak-name': 'interior.pdf' },
      body: pdfBytes,
    })

The response includes `{eid, attachment, url, mime, bytes}`. `person` and `via`
come from the platform's authenticated request headers, never browser input. At
least one is required; omit `buyer` for a guest. The upload endpoint requires
seller editor authority, which `env.APP` supplies. It stores the artifact and
its customer entitlement together, without publishing an ordinary blob URL.
Identical files can belong to several customers independently.

`GET ./api/pay/artifacts/<eid>` reads the file for its customer or the seller.

Scheduled work handling a customer's supplied file restricts its seller
authority explicitly:

    let subject = new URLSearchParams({subject: 'customer'})
    if (customer.person) subject.set('buyer', customer.person)
    if (customer.via) subject.set('via', customer.via)
    await env.APP.fetch('/pay/artifacts/' + sha + '?' + subject)

The subject comes from the original verified customer, retained with the work.
This read uses the existing artifact entitlement check even though `env.APP`
holds seller authority. A person-bound file needs that person; a guest file
needs its browser instrument. At least `buyer` or `via` is required. Only the
seller app or a seller editor may select a restricted subject; ordinary clients
continue using their own inferred identity. The same restriction works on
`/link`. Trusted seller configuration, such as a licensed font, uses the
ordinary seller read without a subject.

`POST ./api/pay/artifacts/<eid>/link` returns `{url, expires}`: a signed URL
allowing a provider to fetch that exact artifact in that app for fifteen
minutes. Renewing a link checks the current customer entitlement again. Receipt
and artifact responses use `Cache-Control: private, no-store`.

`POST ./api/pay/artifacts/links` accepts `{artifacts: [eid, ...]}` and returns
`{links: [{artifact, url, expires}, ...], expires}`. It signs up to 800 selected
artifacts in one app request, removing duplicate ids while preserving their
order. Every artifact must be available to the caller or the whole request
returns 404. It supports the same restricted customer subject and fifteen-minute
expiry as `/link`; repeat the request to renew the links.

## Document quotes

A service worker issues a physical-service quote through
`env.APP.fetch('/pay/quotes', {method: 'POST', body: JSON.stringify(quote)})`.
The `Quote` type in `@yaks/host/payments` names the complete contract: buyer,
originating app (`source`), seller, document identity and revision,
specification, quantity, currency, destination, shipping choice, subtotal, tax,
total and expiry. All amounts are integers in the currency's smallest unit, such
as cents. The subtotal covers the complete quantity. Only the seller's worker or
an editor can issue a quote. Its identity cannot be reused for different facts.

The buyer posts `{quote: quote.id, success, cancel}` to `/api/pay/checkout`. The
platform reads the saved quote; prices in the request have no effect. Changing
the quantity or destination requires another quote. A quote needs at least
thirty minutes remaining to open checkout, and its expiry cannot exceed
twenty-four hours. Checkout fixes the delivery address, shipping and tax. In
either checkout mode, the response includes `quote`, `source` and `receipt`. The
buyer's authenticated identity must match the quote. A seller worker can open
the same unpaid checkout through its app binding. Opening a checkout does not
charge the customer.

The checkout request is saved before contacting the provider. Retrying it keeps
the same fee, address and return URLs. On payment, the order records
`order{quote, document, revision, specification, buyer, source, quantity,
currency, shipping_cents, tax_cents, ...}`.
The `receipt` URL accepts the order or quote identity and returns the verified
buyer's receipt without provider account or payment identifiers. Payment uses
the seller's merchant account and never moves a space's included usage budget.

The buyer's confirmation email for a quote is a receipt: the quote's name and
quantity, the subtotal, shipping, tax and total paid, the delivery address, the
delivery estimate as dates, and a link to the checkout's `success` page. It
never shows an id or hash. A quote's optional `receipt` adds what only the
seller knows, in its own words:

- `format`: what was made, such as `9×7 premium hardcover`.
- `image`: a picture of it, at an https address or one relative to the `success`
  page.
- `next`: what happens once it is paid.
- `contact`: the address the buyer writes to about the order. The email leaves
  from it when it is an address of the app's (<https://yaks.app/docs/mail.md>),
  and from the app's own address otherwise.

The email is from the app by name.

## Merchant refunds

The seller's worker posts to `/pay/refunds` through `env.APP`, and a page an
editor uses posts the same with the client's `pay`
(<https://yaks.app/docs/store.md>), on its own store or on one it is attached
to:

    {request: refundId, order: orderId, amount: cents, reason: explanation}

    await pay('refunds', { request: crypto.randomUUID(), order: order.entity.eid,
                           reason: 'Arrived damaged' })

Both identities are UUIDs. Keep `request` fixed when retrying the same refund.
Omit `amount` for the remaining payment, or supply a positive amount for a
partial refund. The platform records `refund_request{order, amount, reason}`
before an effect asks the provider. It returns HTTP 202 with
`{refund, status: 'requested'}`. `GET /pay/refunds/<refund>` returns the
merchant's request; its computed `refund_request.status` is `requested`,
`processing`, `refunded` or `failed`.

Recovery reuses the same provider request and checks for a previous refund even
if the provider's temporary retry key has expired. Partial and full refunds
reverse the platform's application fee in proportion where one was collected.
Refunds made in the seller's provider dashboard also update the order and
reconcile that fee. A provider failure remains recorded and is reported to the
platform tracker.

## Subscriptions

Set `product{price_cents, interval: "month"}` to sell a monthly plan. Use
`"year"` to bill yearly. Post the product eid to `./api/pay/checkout` just as
for a one-time product. Stripe Checkout takes the first payment on the maker's
connected account and charges the same price at each renewal. A subscription
cart may contain products with the same billing interval. Put one-time products
and other billing intervals in separate checkouts.

After payment, Stripe's webhook writes `order{subscription, until}` alongside
the ordinary order fields. `until` is the end of the paid period. A paid renewal
moves it forward. A failed renewal leaves access through the time the buyer had
already paid for.

Read `GET ./api/pay/subscription?product=<product-eid>` as the current buyer.
The response is `{active, until, order}`, where `order` is the order eid. The
app can use `active` in its page or worker to decide what the buyer may access.
After checkout, the webhook can arrive after the redirect, so check again if
payment has just completed. A seller app or editor can pass `buyer=<person-eid>`
to check a specific person. Sign-in lets a buyer use their subscription on
another device.

For a **Manage subscription** button, post to
`./api/pay/subscriptions/<order-eid>/portal` and send the buyer to the returned
`{url}`. Only the buyer can open the portal. Stripe lets them update their
payment method, view invoices and cancel at the end of the paid period.

## Selling copies of an app

`app_publish(app, price: 40)` puts a price on a published app, paid once or,
with `interval: 'month'` or `'year'`, each month or year. Setting one needs a
paid plan and a connected Stripe account that is ready. `app_published` lists
the price (<https://yaks.app/docs/sharing.md#publishing-and-installing>).

The app's page and its gallery card show the price, and their button reads **Buy
for $40**, or **Subscribe for $5 per month**. The buyer signs in, picks the
space the copy goes to and pays on Stripe's page, on the maker's own Stripe
account. Coming back installs the copy. An agent that calls `app_install` for a
space that has not bought the app gets a link for the person to buy it.

- One purchase covers one space. That space can install the app again without
  paying while the purchase is current: for good when paid once, and through the
  paid period for a subscription. The space that sells the app, and its owners,
  never pay.
- A buyer who has paid gets their copy when they come back, even if the maker
  has renamed or unpublished the app since: then it is the release they bought.
  If that release is gone, the buyer is told the maker owes them a refund, and
  the maker's Operator is told, so it can ask its owners to refund them.
- A copy keeps running, with its data, after a subscription ends.
- `app_update` does not check the purchase yet, so a copy whose subscription
  ended still takes updates.
- A buyer cannot cancel from yaks.app yet. The maker cancels the subscription in
  their Stripe dashboard.
- Refunds are the maker's to make, in Stripe. A refund does not yet end the
  purchase.
- A buyer has one open checkout per app and space. If a space is paid for twice
  anyway, such as by two of its people, the second payment buys nothing, and the
  maker's Operator is told which payment to refund, so it can tell its owners.

The checkout endpoint above does not sell copies. It pays the account of the
space the app runs in, and an installed copy runs in the installer's space, so
checkout in a copy pays the installer.

## Donations

A space that sells can also take gifts, through the same connected Stripe
account. yaks.app takes no fee on a gift: the donor's money goes to the space's
own Stripe balance less Stripe's processing fee, which the donor may choose to
cover.

In **Selling**, choose an app under **What you can sell** and select **Manage
funds**. Save the fund's name, legal recipient and suggested amounts, then open
its giving page. The **Donation funds** section shows test and live totals
separately and can send statements for a completed calendar year.

Choose **Test** to use a Stripe sandbox account for the fund. A live deployment
can use its configured sandbox account for test funds. The staging deployment
uses the space's connected test account. Choose **Live** to take payments
through the space's live Stripe account or its shared donation account.

An owner of a connected account can share it for donations from **Shared
donation accounts** on the Selling page, or with `space_donation_account`. The
borrowing space's name is the default designation. The grant applies to new
donations until an owner withdraws it or the borrowing space connects its own
ready account. Existing monthly gifts keep their account and designation. An
automatic fund starts in test mode and takes live gifts once its shared account
is ready and the borrowing space has a paid plan.

A connected account and a shared grant belong to the space, not to one app, so a
fund in any of the space's apps takes gifts through them. To move giving to
another app, write the fund's `doc`, `fund` and `fund_receipt` into that app on
the fund's own eid, naming the app with `"$app"` (an eid names one entity in
every app's store; see [Entities](/docs/entities)), and point the giving page at
it. The fund keeps its eid and its shared account, so nothing is set up again.
Gifts are written only by the platform and are never copied: those already
received stay in the app that took them. A monthly gift keeps recording each
month there, and its receipts' cancel link opens through that app. Keep that app
out of the trash until its monthly gifts have ended or been cancelled: a renewal
for a trashed app is not recorded, its donor gets no receipt, and the cancel
link stops working.

For a custom giving page, write the platform's `fund` and `fund_receipt`
components:

    fund { amounts_cents, test, auto_live }
    fund_receipt { holder, statement }

    { "entity": { "eid": "$roof" },
      "alias": { "name": "fund:roof" },
      "doc": { "title": "The Roof Fund" },
      "fund": { "amounts_cents": "2500, 5000, 10000, 25000", "test": true },
      "fund_receipt": { "holder": "Grace Hall Inc." } }

`doc.title` is the fund name. `amounts_cents` lists suggested amounts in cents.
Set `auto_live` to `true` for a fund that should use the shared account as soon
as it can take live gifts. Only editors and owners can read `fund_receipt`. Its
`holder` is the legal recipient named in the receipt. Its `statement` can
replace the default acknowledgement that no goods or services were provided.

A page posts the donor's choice:

    POST ./api/pay/give
    { "fund": "<fund eid>", "cents": 5000, "monthly": true, "cover": true,
      "email": "ana@example.com", "success": "?thanks=1", "cancel": "" }

    → 200 { "url": "https://checkout.stripe.com/c/pay/cs_test_…" }

`cents` is the gift itself. With `cover: true` Checkout adds an amount based on
the published domestic card fee, plus the published Billing rate for monthly
gifts. The page displays the exact amount it will add. For a one-time $50.00
gift, the addition is $1.80:

    GET ./api/pay/give?cents=5000  →  { "cents": 5000, "covered": 180, "total": 5180 }

Pass `monthly=true` in the quote request for a monthly gift.

`monthly: true` charges the same amount every month until the donor cancels.
`success`, `cancel` and `email` work as they do for a cart. A gift below
Stripe's minimum (50¢) or above $10,000 is refused. Stripe's page offers Apple
Pay and Google Pay on devices that have them.

To put the payment form on the giving page, follow
[In-page payments](#in-page-payments). `GET ./api/pay/give?status=1&fund=<eid>`
returns the fund's name, test mode, and whether in-page payments are available.
Omit `fund` to ask about the first fund.

Every payment writes one `gift` row into the app's store: a one-time gift when
its checkout completes, and a monthly gift once for each month's paid invoice.

    gift { fund, total_cents, covered_cents, email, name, per, at,
           session, invoice, subscription, payer, account }

Like orders, gifts are private to the app's editors and owners, and only the
platform writes them. `total_cents` is what was paid, of which `covered_cents`
the donor added for the fee. `per` is `month` for a monthly gift. Owners can
also read the records with `.gift`.

Each gift sends the donor a receipt from the app's address: the holder's name,
the amount, the date, and the statement. A monthly gift's receipt carries a link
to Stripe's customer portal on the space's account, where the donor can cancel
that subscription. The link stays good for as long as the gift does, and
afterwards says the gift has ended.

Year-end statements go out when the seller asks for them, from a page an editor
uses (`pay('statements', { year: 2026 })`) or the app's worker through
`env.APP`:

    POST /pay/statements  { "year": 2026 }  →  { "year": 2026, "letters": 12 }

Each donor gets one letter per fund listing that year's gifts and their total.
Asking again sends nobody a second letter.

## Testing with Stripe test mode

Stripe's test mode is separate from live mode: the seller onboards a test
account, and card `4242 4242 4242 4242` with any future expiry date pays with
it. Test each checkout mode your app offers on the sandbox deployment. Check
that the order row appears in the store and the confirmation email is sent. The
deployment's Stripe credentials determine the test or live mode.

A complete shop is in this repository at `workers/yak/examples/shop/`: a
storefront with sizes and a cart, seeded products, the seller's order list and
`NOTES.md`, with no `vocab.json` and no Stripe code. Copy it and replace the
products.

## How it works: Stripe Connect direct charges

Payments are direct charges on a Stripe Connect connected account. The
platform's own key creates the Checkout Session, addressed to the seller's
account, with an application fee on it. The charge is on the seller's account,
so the seller's name is on the buyer's statement, the seller pays Stripe's
processing fee, and the seller handles the refund and the dispute. An app does
not need to know any of this and cannot change it; it is documented here for
reference.

## Not supported

Discount codes and automatic shipping rate or tax calculation. Physical services
supply provider-confirmed shipping and tax in their immutable quote.
