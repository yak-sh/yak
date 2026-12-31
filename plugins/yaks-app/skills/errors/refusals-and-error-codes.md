## Refusals and error codes

Every endpoint under `./api/` refuses in the same shape: a `code` for the
program and a `message` for the person:

    {"error": {"code": "not_a_writer", "message": "sign in to change this app"}}

When signing in would allow the request, it carries a third field, `signIn`: the
app's
[sign-in page](../store/signing-in-your-apps-customers.md#signing-in-your-apps-customers),
with this page already set as its return address.

The codes an endpoint returns, and what each means:

- **`not_a_writer`** — 401 signed out, with `signIn`; 403 signed in. The app's
  `access` does not accept a write from this person. Signed out, send them to
  `signIn`. Signed in, only an owner can grant write access, and the message
  says so.
- **`not_a_reader`** — 401 signed out, with `signIn`; 403 signed in. A `private`
  app answering someone who is not a member.
- For an
  [agent token](../store/using-an-app-from-an-agent.md#using-an-app-from-an-agent),
  an invalid or expired token returns 401 `not_a_reader`. A request outside the
  approved scope returns 403 `not_a_reader` on GET or `not_a_writer` on POST.
  Ask the person for a fresh token covering the intended action.
- **`not_found`** — 404. No such endpoint under `/api/`. The endpoints are
  listed on [Frontend Data](../store/SKILL.md).
- **`method_not_allowed`** — 405. The right endpoint, the wrong HTTP method:
  `apply` and `blob` are POST, `blob/<eid>` is GET, `files/<path>` is PUT.
- **`expected_websocket`** — 426. `/api/ws` reached without an upgrade header.
  `subscribe()` in `client.js` does this correctly; a socket written by hand has
  usually left the upgrade header out.
- **`no_bytes`** — 400. An upload with an empty body.
- **`too_large`** — 413. An upload bigger than the app takes: the `maxLength`
  its `vocab.json` says under `"blob"`. Downscale the picture on the page before
  sending it (<https://yaks.app/docs/files.md>).
- **`unsupported_media_type`** — 415. An upload of a type the app does not take:
  its bytes are not one of the types `"blob"` lists in its `vocab.json`.
- **`upload_gone`** — 409. An upload in parts that is no longer in progress
  (seven days passed), or whose parts could not be assembled. POST `blob/<sha>`
  again to start it over; `upload()` in `client.js` does this on its own when a
  part is answered `upload_gone` (<https://yaks.app/docs/files.md>).
- **`no_such_file`** — 404. `blob/<eid>` where the eid is not a sha-256, or
  names bytes this app does not hold.
- **`blob_unavailable`** — 503. The app's store failed while `blob/<eid>` was
  read. Nothing is wrong with the request; ask again.
- **`space_full`** — 413. The space is at its app data ceiling (1 GB on the free
  plan, 10 GB on the Plus plan, 50 GB on the Pro plan) or photos-and-files
  ceiling (1 GB on the free plan, 50 GB on the Plus plan, 250 GB on the Pro
  plan). The message says which ceiling, how much the space holds and each app's
  share of it, and what to do; the app itself is not broken. File uploads check
  live storage and only charge growth; duplicates and smaller replacements still
  work. `app_list` says what each app holds as of the hourly reading, before a
  write is refused. Space-owned files in the trash still count until erased;
  shared version snapshots do not.
- **`too_many_reports`** — 429. One app's pages posted more than 30 times in a
  minute to `./api/report`, as counted by one running copy of the Worker. This
  usually means a page is reporting from a render loop; the endpoint is not
  broken.
- **`refused`** — the store’s status: 400 for invalid input, 403 for a forbidden
  write, 409 for a stale precondition, or 429 for a pace. The message is a
  complete sentence naming the cause: a component or property nobody declared, a
  `$was` that no longer matches, a row that is not theirs to change, a component
  whose `floor` they are below, or one written sooner than its `pace` lets them
  (<https://yaks.app/docs/components.md>). Show the message. A write refused for
  a pace stays in the `outbox` of `client.js`, which sends it again a second
  later until the pace has passed (<https://yaks.app/docs/store.md>), so don't
  send it again yourself.

A refusal is a deliberate answer, so **no refusal is filed as an error**, with
three exceptions for a page's own code. The first two are a query that the store
refuses after parsing it, and a write the app's own `vocab.json` does not allow
(a component or property it does not declare, a string where it declares a
number, a server-owned stamp written back). The page still receives those as
`refused` at 400, and each is also filed as an error in `app_errors`, once for
every place and message. Filing requires the release header that `client.js`
adds to page requests. A missing query or malformed query syntax returns 400
without filing an app error, even if the request carries that header.

The third is a request to one of the platform's endpoints that the page's code
got wrong: `not_found`, `method_not_allowed`, `expected_websocket` or
`bad_request`, or a 4xx whose body is empty or a missing-page HTML answer. The
error reporter files it when a page's `fetch` receives one. Any 4xx your own
worker returns, and any 4xx another service returns through `./api/fetch`, is a
deliberate refusal and is not filed. A 5xx or a thrown exception is an error.
