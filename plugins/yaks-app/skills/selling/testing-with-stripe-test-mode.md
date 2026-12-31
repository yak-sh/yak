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
