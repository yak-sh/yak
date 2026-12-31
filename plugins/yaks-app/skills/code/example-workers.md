## Example workers

**One route that reads the store.** Every other request falls through to the
files:

    export default {
      async fetch(req, env) {
        let url = new URL(req.url)
        if (!url.pathname.endsWith('/titles')) {
          return new Response('not found', { status: 404 })
        }
        let r = await env.STORE.fetch('/query?.recipe&?doc')
        if (!r.ok) return new Response(await r.text(), { status: r.status })
        let rows = await r.json()
        return Response.json(rows.map((row) => row.doc.title))
      },
    }

**A paid API with a key.** The key is set on the worker; the page calls the
worker, never the service. The outside service's failure is returned as a
message with a 502, which is recorded as an error, while a bad request from the
page gets a 400, which is not:

    export default {
      async fetch(req, env) {
        let url = new URL(req.url)
        if (!url.pathname.endsWith('/weather')) {
          return new Response('not found', { status: 404 })
        }
        let city = url.searchParams.get('city')
        if (!city) {
          return Response.json({ error: 'name a city' }, { status: 400 })
        }

        let at = 'https://api.example.com/now?city=' + encodeURIComponent(city)
        let got = await fetch(at, {
          headers: { authorization: 'Bearer ' + env.WEATHER_KEY },
        })
        if (!got.ok) {
          return Response.json(
            { error: `the weather service said ${got.status}` },
            { status: 502 },
          )
        }
        let now = await got.json()
        // Return only what the page draws: the page does not need the
        // service's full response, and the key stays in the worker.
        return Response.json({ tempC: now.temp_c, sky: now.condition.text })
      },
    }

**A webhook receiver.** A machine posting to the app is not signed in: it has no
session, so `x-yak-person` is absent and the grant names no person. That limits
what it can write: `env.STORE` acts as the caller, and a caller with no role can
write only if the app's `access` is `open`. So a webhook that writes needs an
`open` app, which also means anyone with the link can write. Accept that
trade-off deliberately, and make the route usable only by the sender: require a
shared secret in a header, and compare it with a secret of yours.

    export default {
      async fetch(req, env) {
        let url = new URL(req.url)
        if (!url.pathname.endsWith('/hook')) {
          return new Response('not found', { status: 404 })
        }
        if (req.method != 'POST') {
          return new Response('post it', { status: 405 })
        }
        // A shared secret: the header must match the value the sender was
        // given, which is set on the worker and nowhere else.
        if (req.headers.get('x-hook-key') != env.HOOK_KEY) {
          return new Response('no', { status: 401 })
        }
        let sent = await req.json()
        let r = await env.STORE.fetch('/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            entities: [{
              doc: { title: String(sent.title ?? 'untitled') },
              ticket: { state: String(sent.state ?? 'open') },
            }],
          }),
        })
        if (!r.ok) return new Response(await r.text(), { status: r.status })
        return new Response(null, { status: 204 })
      },
    }

(`ticket` is the app's own component, declared in its `vocab.json` and installed
by `app_deploy`.)

A sender that can only authenticate with an `Authorization` header works too:
the worker receives the header as the sender wrote it, whether `Basic` (as
`curl -u` sends it) or a `Bearer` carrying your shared secret. Compare it with
your secret the same way. The one exception is a yaks.app credential: a grant
token (the one `yak auth yaks.app --key` takes), a session, a page's token or an
agent's sign-in. The platform removes an `Authorization` that carries one, or
that could be one, so app code never holds a credential that acts as a person
everywhere they belong. A token can be one when it starts with `yaks_`, contains
a `:`, or is letters, digits, `-` and `_` around a single `.`; for `Basic` the
user name and password are each read that way. Choose a secret that is none of
those, such as the hex string `openssl rand -hex 32` prints, and it always
arrives.
