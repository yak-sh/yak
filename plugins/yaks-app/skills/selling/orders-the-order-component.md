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
