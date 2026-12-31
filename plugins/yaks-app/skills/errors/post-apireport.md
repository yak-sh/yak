## POST ./api/report

The endpoint the error reporter posts to, for a page that wants to file an error
itself:

    POST ./api/report
    content-type: application/json
    {"message": "…", "stack": "…", "url": "…", "line": 12}
    → 204

It also accepts the browser's own Reporting API format — an array of
`{type, url, body}` — for CSP violations, crashes, deprecations and network
errors.

Anyone may post, signed in or not: requiring sign-in would lose the errors that
signed-out visitors hit, which nobody else sees. A malformed body gets a 204 and
writes nothing, because it is the sender's bug, not an error in this app. Past
30 posts in a minute, per app, it returns 429 `too_many_reports`. Each running
copy of the Worker counts on its own, so this is a brake on a looping page, not
an exact quota. Reports from crawlers and other automated visitors are neither
filed nor counted toward it. An error on a page `app_preview` opens is in that
preview's own answer and is not filed, unless the server failed (a 5xx).

A page rarely needs this; the error reporter already sends everything it would.
