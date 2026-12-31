## env.STORE: the app's graph, with the visitor's permissions

    let r = await env.STORE.fetch('/query?.recipe&?doc')
    let rows = await r.json()

When the filter holds a value the worker was given, escape the whole filter with
`encodeURIComponent` and send it as `?q=`. A `&`, `#` or space in the value then
stays in the value:

    let filter = `.recipe.cuisine=${JSON.stringify(cuisine)}&?doc`
    let r = await env.STORE.fetch('/query?q=' + encodeURIComponent(filter))

`env.STORE.fetch(path, init)` calls the same HTTP endpoints that `client.js`
wraps, under the app's own `/api/`. Two things to know about it:

- **It takes a path, not a URL.** `'/query?...'` is the app's query endpoint,
  not one at the root of the hostname. A leading slash is optional and is
  stripped, so `'query?...'` is the same call. The query string is passed
  through.
- **It acts as the visitor.** The platform mints a grant naming this store, this
  visitor and their role, valid for one minute, and the binding adds it to every
  call the worker makes through `STORE` and `FILES`. So the app's `access`
  decides what your worker can do exactly as it decides what the visitor's page
  can do. Going past `access` takes `env.APP` (the next section), a deliberate
  exception with its own rules; `env.STORE` never does it. A grant minted for
  one app's store is refused by any other, and app code never sees the grant
  itself: the binding strips that header before your module is called.

On a preview link, both `env.STORE` and `env.APP` use the link's permissions.
Neither binding can read personal rows or write live rows through the link.

It returns a `Response`, not parsed rows, so check the status yourself:

    let r = await env.STORE.fetch('/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entities: [{ doc: { title: 'Lemon cake' } }] }),
    })
    if (!r.ok) return new Response(await r.text(), { status: r.status })

A refusal has the same form a page receives,
`{"error": {"code": "not_a_writer", "message": "sign in to change this app"}}`
with a 401 or 403, so passing it straight through gives the page an error it
already knows how to show.

The full query syntax works in a worker, because these are the same endpoints:
`.doc`, `.recipe.minutes<=30`, `id=<eid>`, `limit=`, `.count`, a bare word for
full text. Request only the components you will use.
