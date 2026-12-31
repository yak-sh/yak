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
