## When an app needs a worker

Most apps do not need a worker. A page reads and writes the app's own graph
through `./api/client.js`, and that client already knows who the visitor is and
already enforces the app's `access`. A worker adds nothing there.

An API key does not need a worker either. A page calls an outside service with a
key the person connected through `./api/fetch`, which inserts the key into the
outgoing request, so the page never holds it (API keys and connections, below).

Write a worker when the app has to do something a page cannot be trusted with,
or cannot do at all:

- **A key that must be transformed before it is sent.** A request signature or
  AWS SigV4 is computed from the key itself, so the code that signs needs the
  key (`direct: true`), and only a worker can be given one.
- **Requests from other machines.** A webhook, a form post from another site, a
  cron job on another service: none of them runs your page, so none of them can
  use the client.
- **A response that is not the app's data.** A route that calls another service
  and returns a small result to the page, so the page does not have to speak a
  third party's protocol.
- **Responses a page cannot produce.** A CSV export of the store, a redirect, a
  `content-type` a page cannot set.

A worker is not needed for routing: a path under the app that names no file and
has no extension already serves `index.html`, so a page can read
`location.pathname` and render that route without a server. It is not needed for
templating either: the store is live, and `subscribe` redraws the page when the
data changes.
