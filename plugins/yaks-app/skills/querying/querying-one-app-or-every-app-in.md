## Querying one app or every app (`.in=`)

A page's `readOnce()` reads its own app's store, and so does a worker's
`env.STORE`. `graph_query` in an agent's tools reads more: signed in, it reads
every app the person can reach at once, one bundle per entity. To read one app,
add `.in=` to the filter with the app's name:

    .recipe&.in=recipes

Where two of the person's spaces have an app by that name, name the space too:
`.in=kitchen/recipes`. `.in=` belongs to the connector, not to the grammar, so a
page or a worker never writes it. Signed out, there is no set of reachable apps
to narrow: `graph_query` takes the space and the app as arguments instead, and
refuses `.in=`.
