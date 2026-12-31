## Attaching an app to another app's store

An app can show, edit or run another app's data without copying it: a back
office for a shop's orders (the published `back-office` app is one,
<https://yaks.app/docs/selling.md>), a browser for an app's uploads. The space's
owner attaches it with `store_attach(app, store)`, naming the other app's slug,
and the app reads that store's address from `./api/env` by its binding (the
store's slug in capitals unless `binding` names another) and passes it to
`store()`:

    import { store } from './api/client.js'

    let env = await (await fetch('./api/env')).json()
    let shop = store(env.SHOP)
    shop.subscribe('.order', drawOrders)

The app reads and writes to the source store as the signed-in person, with their
own role in that app, never more. A sandboxed app reaches the store it is
attached to, and nothing else of the space: its page token opens that store's
rows, uploads, socket, commands and payments, never its connections
(`./api/env`, `./api/fetch`), files or pages, and `store()` adds the token to
the address by itself. An app out of the sandbox already reaches its siblings,
so attaching only tells it which. `store_attach(app, store, detach: true)` takes
the store away again, and the app is refused there at its next request.
