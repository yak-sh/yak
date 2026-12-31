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
