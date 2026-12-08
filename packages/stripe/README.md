# @yaks/stripe

Stripe's v1 API over `fetch`, with no SDK.
`ask({key, clock}, path, fields?, on?)` makes one call: a GET without `fields`,
otherwise a form-encoded POST (`form` nests keys as `a[b][c]`). `on` names a
connected account, sent as the `Stripe-Account` header, so the platform key acts
on that merchant's books. A call that did not get through, or that Stripe says
to retry (`Stripe-Should-Retry`), is asked again under one `Idempotency-Key`,
`TRIES` times in all, waiting on the lent clock. A refusal throws `StripeError`,
whose message is Stripe's own sentence and whose `code` tells one refusal from
another.

The host lends the key and the clock. Nothing reads the environment.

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
the reference its `client_reference_id`, and time given free a `trial_end` no
sooner than two days away. A plan paid by invoice is a subscription made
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
Stripe still finds its `{CHECKOUT_SESSION_ID}` in them. The house sells on the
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

[Stripe API reference](https://docs.stripe.com/api)
