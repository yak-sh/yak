# @yaks/stripe

Stripe's API over `fetch`, with no SDK, and the plans, shops and signed webhook
doors it lends a host as a payment provider
([@yaks/host](../host/README.md#payment-providers)).

## Terms

- The host **lends** the secret key and the clock: they are options of each
  call. Nothing reads the environment.
- A **payer** is the Stripe customer that buys a plan.
- A **plan** is a tier a payer subscribes to, by the month or the year.
- A **seller** is a party selling on a Stripe connected account of its own,
  named `on` in a call.
- The **house** is the platform's own account selling, named `''` wherever an
  account is.
- A **door** is one webhook endpoint: a function from a `Request` to what it
  heard or why it refused.
- A **tag** is one entry of the `metadata` a checkout carries, which every event
  about it says back.

## One call

`ask({key, clock, observe, fetch}, path, fields?, on?)` makes one call: a GET
without `fields`, otherwise a form-encoded POST (`form` nests keys as
`a[b][c]`). `on` names a connected account, sent as the `Stripe-Account` header,
so the platform key acts on that merchant's books. A call that did not get
through (a lost connection, a 429 or a 5xx, or `Stripe-Should-Retry: true`) is
asked again, `TRIES` times in all, waiting on the lent clock, unless Stripe says
not to. A write is asked again under one `Idempotency-Key`; one to Connect's
OAuth endpoints, which take no key, goes once. `observe` hears each failure and
answer, as [@yaks/outside](../outside/README.md) tells them. A refusal throws
`StripeError`, whose message is Stripe's own sentence and whose `code` tells one
refusal from another. A connection lost on every try throws @yaks/outside's
`CallFailed`. The call leaves by the lent `fetch`, or else the runtime's own.

```ts
import { ask, form, found, StripeError } from '@yaks/stripe'
import { equal, ok } from '@yaks/testing'

equal(form({ metadata: { space: 's1' }, customer: null }), [
  ['metadata[space]', 's1'],
])

let fetch = () =>
  Promise.resolve(Response.json({
    error: { message: 'No such customer', code: 'resource_missing' },
  }, { status: 404 }))
let at = { key: 'sk_test_1', fetch }
let refused = await ask(at, '/v1/customers/cus_x').catch((e) => e)
ok(refused instanceof StripeError)
equal(refused.code, 'resource_missing')
equal(await found(at, '/v1/customers/cus_x'), null)
```

`list(at, path, fields, on?)` walks every page of a Stripe list.

## As a payment provider

`@yaks/stripe/graph` lends Stripe as a payment provider (`payments`, from
`@yaks/host/payments`) named `stripe`, with `name: 'Stripe'`, its `plans`, its
`shops` and its `doors`, built from the options a config gives it: `key`,
`clock`, `prices`, each tier's price ids by `month` and `year`, `kept`, each
tier's price ids it no longer sells but whose subscriptions are still on it, and
`doors`, each webhook door's signing secret by its name.

```json
{
  "use": "@yaks/stripe",
  "with": {
    "key": { "secret": "STRIPE_KEY" },
    "prices": {
      "plus": { "month": "price_plus" },
      "pro": { "month": "price_pro", "year": "price_pro_year" }
    },
    "kept": { "plus": ["price_plus_before_the_raise"] },
    "doors": {
      "webhook": { "secret": "STRIPE_WEBHOOK_SECRET" },
      "connect": { "secret": "STRIPE_CONNECT_WEBHOOK_SECRET" }
    }
  }
}
```

## Key permissions

Each key is a restricted key, and Stripe refuses a call its key has no
permission for (`more_permissions_required`). This is every resource the package
calls, so a key made from this list is refused nothing. A call added to the
package adds its resource here.

`key`, on the platform's own account:

| resource            | access | for                                                      |
| ------------------- | ------ | -------------------------------------------------------- |
| Customers           | Write  | a plan's payer (./plans.ts)                              |
| Subscriptions       | Write  | a plan's term, and a house sale's renewing term          |
| Invoices            | Read   | how far a term is paid (./shop-term.ts)                  |
| Prices              | Read   | the amount and tax treatment of a prepaid yearly plan    |
| Checkout Sessions   | Write  | buying a plan, and a house sale                          |
| Customer portal     | Write  | a payer's portal and its configuration                   |
| Charges and Refunds | Write  | a house sale's refund, and the charge a dispute is about |
| Application Fees    | Write  | refunding the fee in proportion (`refundFee`)            |
| Accounts            | Write  | a seller's connected account (./shops.ts)                |
| Account Links       | Write  | a seller's onboarding link                               |

`key`, on connected accounts (Stripe's Connect column):

| resource            | access | for                                                  |
| ------------------- | ------ | ---------------------------------------------------- |
| Checkout Sessions   | Write  | a seller's sale                                      |
| Customer portal     | Write  | a buyer's portal and its configuration               |
| Subscriptions       | Write  | a buyer's term, read and cancelled (./shop-term.ts)  |
| Invoices            | Read   | how far a buyer's term is paid                       |
| Charges and Refunds | Write  | a seller's refund, and the charge a dispute is about |

`walletKey` needs Payment Method Domains Write on connected accounts, and
`invoiceKey` needs Products, Invoices and Invoice Items Write on the platform's
own account (./invoices.ts).

## Plans

`plans(options)` (`@yaks/stripe/plans`) sells a party its plan. A payer is a
customer; a supplied payer key keeps retries on one customer. Checkout reuses
the payer's matching open session for the same reference, expiring a different
choice before creating its replacement. Concurrent requests share the creation
key derived from the preceding session. Other references and one-off purchases
are left alone. Checkout is a subscription session under Managed Payments, which
Stripe sells as merchant of record, so it sends none of the parameters Stripe
controls there; the tags ride the session's and the subscription's `metadata`,
and the reference its `client_reference_id`. Held time delays the first monthly
charge. A yearly checkout with held time charges the full yearly price as a
one-time line on the opening invoice, whose name and description say what it
buys and when the next charge falls, since Managed Payments refuses
`custom_text`; the recurring line starts charging one calendar year after the
held time ends (`prepaidYear`). Without held time, Checkout charges the
recurring line immediately. A plan paid by invoice is a subscription made
directly with `collection_method: send_invoice` and `days_until_due`, under the
caller's idempotency key, after the customer's email and name are set to where
the invoices go. Managed Payments covers no subscription made outside Checkout,
so on these the account is the seller, and the invoice offers the payment
methods the account's invoice settings allow. The portal is a billing portal
session. A subscription reads its tier off its item's price (the first tier
listing it, else the first tier keeping it, else the first tier), its period end
off the item or the subscription, whichever the API version sends, and its
standing off its status: `active` and `trialing` pay, `past_due` owes,
`incomplete` awaits its first payment, `canceled` and `incomplete_expired` have
ended, and the rest have lapsed. An invoiced subscription's status is read with
its latest invoice (`statusOf`), since Stripe calls it `active` before anything
is paid: its first billed period is `incomplete` until that period's invoice is
paid, and `past_due` is `unpaid`, since nothing retries a check. Postponing sets
the trial to end later, prorating nothing. `refunded` refunds a paid one-off
checkout's payment whole, its key carried as the idempotency key and in the
refund's metadata, so a request asked again refunds once.
`changed(options)(event)` reads a verified event as a subscription changed: a
`customer.subscription.*` event carries its subscription, save an invoiced one,
which is asked for with its latest invoice, and a checkout session or an invoice
names one, read on asking; one Stripe does not hold reads as `null`.

## Shops

`shops(options)` (`@yaks/stripe/shops`), lent beside the plans, sells on Connect
accounts under the "charge merchants directly" model. An account is opened with
its four controller properties written out (the account pays Stripe's fees,
Stripe carries lost disputes, a full dashboard, Stripe collects the
requirements) and the tags as metadata; `charges_enabled` reads as `ready`,
`details_submitted` as `submitted`, and the requirements past and currently due
as `due`, in plain words (`dueOf`). Onboarding is an `account_onboarding`
Account Link returning and refreshing to the same address. A checkout is a
payment-mode session on the account (`Stripe-Account`), its lines inline
`price_data`, the fee `payment_intent_data[application_fee_amount]` (none when
0), and the tags on both the session and its PaymentIntent, so a refund's charge
carries them; a tag carries 500 characters (`tag`), as a metadata value does.
Its return addresses get their braces back, which `URL` percent-encodes, so
Stripe still finds its `{CHECKOUT_SESSION_ID}` in them. A sale's `reference`
rides `client_reference_id`: the open session under it is answered again for the
same sale, or expired before another opens (`sole`). The house sells on the
platform's own account instead, named `''` wherever an account is: no
`Stripe-Account` header and no application fee. Managed Payments is turned off
(`managed_payments[enabled]=false`), since it is on by default for the
platform's plans and covers digital goods only. The sale's `descriptor` is the
card statement's suffix (`descriptor`, as in `YAKS.APP* PRINTBOUND`), and
`house: 'true'` rides the metadata. The house sells nothing that renews: those
events on the platform's own account would read as its plans.
`shopped(options)(event)` reads `account.updated`,
`account.application.deauthorized`, `checkout.session.completed`,
`checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `charge.refunded` and
`charge.dispute.created` or `.closed`; a dispute's charge is read back on the
account, since a dispute carries no metadata.

`session(sale)` is the form of a sale's checkout, and `cut(sale)` the platform's
fee on it:

```ts
import { cut, session } from '@yaks/stripe/shops'
import { equal } from '@yaks/testing'

let sale = {
  lines: [{ name: 'Tee', cents: 999, qty: 2 }],
  currency: 'usd',
  bps: 250,
  done: 'https://a.test/done?s=%7BCHECKOUT_SESSION_ID%7D',
  cancel: 'https://a.test/',
  tags: { order: 'o1' },
}
equal(cut(sale), 49)
let form = session(sale)
equal(form.mode, 'payment')
equal(form.success_url, 'https://a.test/done?s={CHECKOUT_SESSION_ID}')
equal(form.payment_intent_data, {
  application_fee_amount: 49,
  metadata: { order: 'o1' },
})
```

## Doors

`doors(options)` (`@yaks/stripe/doors`) are Stripe's two webhook endpoints,
which a host serves at `/stripe/<name>`: `webhook`, events from the platform's
own account, read by `changed` save the house's sales, refunds and disputes
(`housed`), read by `shopped` naming no account, and `connect`, events from
connected accounts, read by `shopped`. Stripe signs each endpoint's events with
its own `whsec_…`, so each door verifies the raw body with its own secret
(@yaks/hook's `refusal('stripe', …)`) and answers `{heard}` or
`{refused, ours}`, `ours` where a well-formed signature did not match, which is
what a wrong secret looks like. A door with no secret answers `undefined`.

`@yaks/stripe/testing` stands in for Stripe in a test: `signed(secret, raw, at)`
is the `Stripe-Signature` header Stripe puts on a webhook,
`delivered(post,
path, secret, type, object, on?, at?)` posts a signed event
through `post` and answers the door's body, and `fakeSub(metadata, over?)` is a
subscription shaped as `read` reads one.

A door answers a signed event without asking Stripe back when the event carries
its subscription whole:

```ts
import { doors } from '@yaks/stripe/doors'
import { delivered, fakeSub } from '@yaks/stripe/testing'
import { equal } from '@yaks/testing'
import type { Heard } from '@yaks/host/payments'

let { webhook } = doors({
  key: 'sk_test_1',
  prices: { plus: { month: 'price_plus' } },
  doors: { webhook: 'whsec_1' },
})

let heard: Heard | undefined
let post = async (path: string, init: RequestInit) => {
  let answer = await webhook(new Request(`https://a.test${path}`, init))
  if (answer && 'heard' in answer) heard = answer.heard
  return Response.json(answer ?? null)
}
await delivered(
  post,
  '/stripe/webhook',
  'whsec_1',
  'customer.subscription.updated',
  fakeSub({ space: 's1' }, {
    items: { data: [{ price: { id: 'price_plus' } }] },
  }),
)

if (heard?.about != 'subscription') throw new Error('no subscription heard')
let sub = await heard.subscription()
equal([sub?.tier, sub?.status, sub?.tags], ['plus', 'active', { space: 's1' }])

// a secret the event was not signed with hears nothing
let wrong = doors({ doors: { webhook: 'whsec_2' } }).webhook
let answer = await wrong(
  new Request('https://a.test/stripe/webhook', {
    method: 'POST',
    body: '{}',
    headers: { 'stripe-signature': 't=1,v1=00' },
  }),
)
equal(!!answer && 'refused' in answer, true)
```

## Exports

| export                 | what it holds                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `@yaks/stripe`         | `ask`, `found`, `list`, `form`, `operationOf`, `StripeError`, `TRIES`, `minimum`, `idOf` |
| `@yaks/stripe/plans`   | `plans`, `changed`, `standing`, `read`, and what else reads a subscription               |
| `@yaks/stripe/shops`   | `shops`, `shopped`, `housed`, `session`, `cut`, `descriptor`, `COSTS`, `TAG`             |
| `@yaks/stripe/doors`   | `doors`                                                                                  |
| `@yaks/stripe/graph`   | `payments`, the payment provider a config names                                          |
| `@yaks/stripe/testing` | `signed`, `delivered`, `fakeSub`                                                         |

## Limits

The package stores nothing: the host keeps the payer's and the seller's ids, its
own fee, cart and orders, and reads subscriptions back when it hears of them. It
serves no route itself.

[Stripe API reference](https://docs.stripe.com/api)
