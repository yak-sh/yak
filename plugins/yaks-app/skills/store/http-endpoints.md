## HTTP endpoints

`client.js` is a wrapper over ordinary same-origin HTTP. Call these endpoints
directly from `curl`, from another page, or from your own `worker.js` through
`env.STORE`.

    POST ./api/apply
    content-type: application/json
    {"entities": [ {"entity": {"eid": "$r"}, "doc": {"title": "Lemon cake"}} ]}
    → {"ok": true, "aliases": {"$r": "4f3c…"}, "bundles": [...]}

    POST ./api/apply
    content-type: application/json
    [ {"entity": {"eid": "4f3c…"}, "doc": {"title": "Lemon cake"}} ]
    → [ {"entity": {"eid": "4f3c…"}, "doc": {"title": "Lemon cake"},
         "created": {"at": "…", "by": "…"}} ]

    POST ./api/apply
    content-type: application/x-ndjson
    {"entity": {"eid": "$1"}, "doc": {"title": "Lemon cake"}}
    {"entity": {"eid": "$2"}, "doc": {"title": "Fig tart"}}
    → {"entity": {"eid": "4f3c…"}, "doc": {"title": "Lemon cake"}}
      {"entity": {"eid": "8b91…"}, "doc": {"title": "Fig tart"}}

    GET ./api/query?.doc
    → [ {"kind": "doc", "entity": {"eid": "4f3c…"},
         "doc": {"title": "Lemon cake"}} ]

    GET ./api/query?.doc&.count
    → {"count": 12}

    GET ./api/who
    → {"person": null, "name": null, "role": null, "roles": [],
       "reads": true, "writes": false, "writeOwner": true,
       "signIn": "https://<space>.yaks.app/<app>/_yaks/signin?return=…",
       "invited": false, "join": null, "visit": null}

    POST ./api/operator/send               ← the app's words, never the reader's
    content-type: application/json
    {"say": "Is this still true?", "context": {"selection": "Dues are paid in May."}}
    → 202 {"request": "7d1e…",
           "conversation": "https://yaks.app/ada/operator/7d1e…"}

    GET ./api/vocab.json
    → [ {"title": "spine", "$defs": {"entity": {…}, "created": {…}, …}}, …,
        {"$defs": {"recipe": {…}}} ]

    POST ./api/blob
    content-type: image/jpeg          ← the file's own type
    x-yak-name: cake.jpg              ← optional, percent-encoded
    <the bytes>
    → {"eid": "9f2a…", "url": "/photos/api/blob/9f2a…",
       "mime": "image/jpeg", "bytes": 51234, "w": 1600, "h": 1200}

    GET ./api/blob/<eid>
    → the bytes, with that mime and a revalidating cache header

`./api/vocab.json` returns the store's whole vocabulary, the platform's
components and the app's own, as the JSON Schema documents the store loaded. A
page that keeps a copy of its store in the browser (`@yaks/client`) loads them
with `loadVocab` before it opens, so its queries and writes match exactly what
the store accepts, `created.by` included. It writes a bare array of bundles, and
the response is the batch as the store applied it, including stamps. The live
socket (`./api/ws`) sends each row in that vocabulary, so `created.by` is the
person's eid there, with the names the store knows sent beside the rows;
`subscribe` puts the names in, the same way `query` returns them.

The blob endpoint accepts a 64-character lowercase hex address and nothing else;
anything else is `no_such_file`. Bytes come back with the mime type and the
filename from their `attachment` row, `nosniff`, and a sandbox CSP, so an
uploaded page or SVG stays inert when someone opens it in a tab.

**Bulk loading with NDJSON.** A file too big for one `apply` is sent to the same
endpoint as NDJSON (one bundle per line, blank lines skipped) and is applied 50
lines at a time, so neither the parse nor the transaction ever covers the whole
file:

    curl -X POST https://ada.yaks.app/cookbook/api/apply \
      -H 'content-type: application/x-ndjson' \
      -H "authorization: Bearer $TOKEN" \
      --data-binary @rows.ndjson

The response is NDJSON too, one saved row per line as each group of 50 commits,
and its status is 200 whatever happens, because the first rows are sent long
before a later line can be refused. So a refusal is sent as the last line
instead:
`{"error": "Refused", "message": "unknown property: recipe.serving", "line": 137,
"committed": 100}`.
It gives the line the bad bundle was on, and how many bundles were written
before it. Nothing after that line is read, and the group of 50 it was in is
rolled back whole. Note that an alias resolves only inside its own group of 50
lines, so write `$cake` and the row pointing at it close together.

From outside a page (a terminal, a script, an assistant's own sandbox) the
writer is whoever the token names. The `grant` tool mints one,
`grant(space: 'ada')`: it lasts an hour (`hours` asks for up to 24), reaches
that one space, and writes as the person with exactly their access, so the rows
carry their name. Use it to load a dataset from a machine into a store without
typing it into a tool call, and without opening the app to everyone while it
loads. Revoke it when the load is done: `grant(revoke: <id>)`, with the id its
response named.

Each endpoint is governed by the app's `access`: its read rule for `query`,
`vocab.json`, `blob/<eid>` and the live socket (`ws`), its write rule for
`apply`, `blob` and an upload in parts (`blob/<sha>`,
[Files and Uploads](../files/SKILL.md)), and `me` answers everyone. Every
request under `/api/` is handled by the platform, never by your worker, and a
path it does not serve answers 404 `not_found`. The endpoints that belong to
other features are documented on their own pages: `public` in
[Files and Uploads](../files/SKILL.md), `env`, `fetch` and
`connections/<integration>` in [Backend Code](../code/SKILL.md), `ai/run` in
[AI Models](../models/SKILL.md), `rtc/` in [Voice Calls](../voice/SKILL.md),
`pay/checkout` in [Payments](../selling/SKILL.md), `commands` and `command` in
[App Commands](../tools/SKILL.md), `stats` in
[Visitor Analytics](../stats/SKILL.md), and `report` in
[Errors and Rollback](../errors/SKILL.md). `PUT ./api/files/<path>` writes one
of the app's own files, as described under Read and write access above.
