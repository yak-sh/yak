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
