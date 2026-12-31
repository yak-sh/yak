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
