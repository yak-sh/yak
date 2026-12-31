## Reading a sibling app from a page

`client.js` exports `store(base)`, which points its functions at an address you
name. Use it to read a sibling app's components that your app has not declared
as uses:

    import { store } from './api/client.js'

    let lending = store('/lending/api/')
    lending.subscribe('.loan&?doc', drawLoans)

Every app in a space shares one hostname, so the address is a path, not a URL:
`/lending/api/`. It resolves against the page's own origin, and the trailing
slash is optional (the endpoints are under it either way). Your own app is a
path like any other, so `store('/reading/api/')` uses the same store as the
functions imported directly from the reading app's client. Follow
[Live data and collaboration](https://yaks.app/docs/store.md#live-data-and-collaboration)
when drawing or saving rows from a page.

These are that app's own endpoints, so that app's `access` decides: a `private`
sibling answers its members only, whoever is asking, and a `public` one accepts
writes from a member and reads from anyone with the link. A page query naming a
borrowed component also checks access to its home. Being in the same space
grants no access.
