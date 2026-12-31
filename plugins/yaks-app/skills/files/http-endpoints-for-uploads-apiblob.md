## HTTP endpoints for uploads: `./api/blob`

`upload` sends one POST, and the bytes are read back with one GET — ordinary
same-origin HTTP requests, which `curl` or a worker can also make.

    POST ./api/blob
    content-type: image/jpeg     ← the blob's own type, minus parameters
    x-yak-name: cake.jpg         ← optional, percent-encoded, then the bytes
    → {"eid": "9f2a…", "url": "/photos/api/blob/9f2a…",
       "mime": "image/jpeg", "bytes": 51234, "w": 1600, "h": 1200}

    GET ./api/blob/9f2a…    → the bytes
    Range: bytes=100-199    → 206, those 100 bytes

A header must be ASCII and a file's name may not be, so the name is sent
percent-encoded and the endpoint decodes it; the mime is kept to 120 characters
and the name to 200. GET and HEAD return the mime and name from the attachment
row. A single `Range: bytes=…` request gets `206` and `Content-Range`; a range
beyond the end gets `416`. Responses include a private cache header,
`content-security-policy: sandbox; script-src 'none'` and
`x-content-type-options: nosniff` — an uploaded HTML page or SVG opened in a tab
cannot run any script. A path that is not 64 hex characters, or bytes this app
never received, is `404 no_such_file`.
