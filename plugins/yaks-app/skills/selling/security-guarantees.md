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
