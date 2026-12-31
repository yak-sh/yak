## Error responses

Every error response from the endpoints on this page is JSON in one shape, with
the two exceptions at the end of this section:

    {"error": {"code": "not_a_writer", "message": "sign in to change this app"}}

`code` is a fixed word a program can test, and `message` is a sentence for the
person. When signing in would allow the request, the object also holds `signIn`:
the app's sign-in page, with this page already set as its return address.

`client.js` throws each error response as an `Error`. `e.message` is the
response's `message`, whole and without the status in front of it. `e.status` is
the HTTP status, and `e.signIn` is set when the response held `signIn`:

    try { await apply(bundle) }
    catch (e) { e.signIn ? location = e.signIn : show(e.message) }

A refusal from the app's store (an unknown component, a property that does not
exist, a value of the wrong type, a bundle that does not parse, a `$was` guard
on a property that has changed) has the code `refused`. Its `message` is the
store's own sentence, and its status is the store's: 400 for a request the store
cannot apply, 403 for a write the app's rules forbid this person, 409 for a
`$was` guard that no longer matches, and 429 for a component written again
sooner than its `pace` allows. So for an unknown property or component,
`e.message` is:

    unknown property: doc.name — doc has title (string), body (string)
    unknown component: recipy — the app's vocab.json does not declare it. Declare the component in vocab.json, like …

Both messages explain how to fix the request: a bad property names the
properties that do exist, and an undeclared component explains how to declare a
component.

The codes these endpoints answer, and their statuses:

- `refused`: the store's status, as above.
- `not_a_reader` and `not_a_writer`: 401 to a signed-out visitor, with `signIn`,
  and 403 to a signed-in person who may not read or change the app.
- `not_found`: 404, for a path under `./api/` that no endpoint serves, or an
  address where no app is.
- `method_not_allowed`: 405.
- `expected_websocket`: 426, for a request to `ws` that is not a WebSocket
  upgrade.
- `space_full`: 413.
- `no_bytes` (400), `too_large` (413), `unsupported_media_type` (415) and
  `upload_gone` (409), from an upload.
- `no_such_file`: 404.
- `blob_unavailable`: 503, when the app's store fails while `blob/<eid>` is
  read.

[Errors and Rollback](../errors/SKILL.md) says what each code means.

Two answers are not JSON. A visitor who is not signed in and passes the
per-minute rate for an app's data from one place gets a plain-text 429, and a
failure of yaks.app itself answers the platform's HTML error page with a 500.
For a body that is not a JSON error, `client.js` throws the status followed by
the first 120 characters of the body's text, with any HTML tags removed. A write
that gets either answer stays `pending` in the outbox, which sends it again.

A bulk load sent as NDJSON is the one write answered otherwise: once it reaches
the store its status is 200, and the store's refusal is its last line, as
described under Bulk loading with NDJSON above.

Errors are reported without any setup. The platform puts an error reporter in
every page it serves, so a throw, an unhandled rejection, or a failed request is
already sent to the app's store and the person's agent. Catch only the errors
you want to show.
