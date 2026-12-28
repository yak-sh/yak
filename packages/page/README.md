# @yaks/page

Store web page URLs and archived HTML in a [@yaks/graph](../graph/README.md), so
recorded sources can still be read after the original page changes or
disappears. Use it to save HTML captured in a browser or to archive URLs with an
external command.

## Terms

- A **page** is an [entity](../graph/README.md#data-model) carrying `web{url}`,
  one per canonical URL.
- A **capture** is the page's HTML, scrubbed and stored under its SHA-256.
- An **archiver** is what fetches that HTML for a URL (`Archive`), such as an
  external command.
- The **host** is the process that opened the graph, represented by an object
  holding what a function uses.

## Stored data

The graph's storage adapter stores the `web` component:

| Property    | Meaning                                                               |
| ----------- | --------------------------------------------------------------------- |
| `url`       | Canonical page URL, used to derive the entity id.                     |
| `frozen_at` | When the archive was stored; absent until a capture is saved.         |
| `bytes`     | SHA-256 key for the HTML in an [@yaks/blob](../blob/README.md) store. |

`frozen_at` and `bytes` are server-owned properties. Ordinary client writes
cannot set them. Page titles and prose use the separate `doc` component from
[@yaks/doc](../doc/README.md). This package stores the latest archive reference
on each page entity; it does not maintain a list of snapshots.

## Install

```sh
deno add jsr:@yaks/page
# or: npx jsr add @yaks/page
```

## Use

For a graph that records URLs without fetching them:

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { pageDoc, pageEid, pages } from '@yaks/page'

let vocab = loadVocab([docDoc, pageDoc])
let g = graph({
  storage: ram(vocab),
  vocab,
  provenance: false,
  plugins: [pages()],
})
let url = 'https://example.com/article'
let eid = pageEid(url)

await g.apply([{
  entity: { eid },
  web: { url },
  doc: { title: 'An article' },
}])
let [saved] = await g.get([eid])
equal(saved.web, { url })
equal(saved.doc, { title: 'An article' })
```

The example uses memory storage; replace it with a persistent graph storage
adapter to keep records across restarts.

## The address is the identity

`web.url` is declared `identity`, so the graph can derive a page's entity id
from its canonical URL when creating it under an alias. `pageEid()` computes
that same id directly:

```ts
import { canon, pageEid } from '@yaks/page'

canon('HTTPS://Example.com/a/?utm_source=n#top') // 'https://example.com/a'
pageEid('https://example.com/a/') == pageEid('https://example.com/a') // true
```

`pages()` normalizes URLs before the graph assigns ids. Use an alias or
`pageEid(url)` when creating a page so repeated records of the same URL update
one entity. Normalization removes fragments, credentials, recognized tracking
parameters, and trailing slashes from non-root paths. Other query parameters
retain their order. These are this package's identity rules; URLs that differ
only in these ways are treated as one page.

All inputs are trimmed. Invalid and non-HTTP(S) URLs are otherwise left alone by
`canon()`. Automatic fetching accepts only HTTP(S) addresses.

## HTML processing

Before saving HTML, `scrub()` parses it with `linkedom` and removes scripts,
`base`, embedded documents (`iframe`, `frame`, `embed`, `object`), meta refresh,
and inline event handlers. It removes `link` elements unless their `href` starts
with `data:`. It also removes external values from the URL attributes listed in
[scrub.ts](./scrub.ts), including `src`, `href`, `srcset`, and form actions;
`data:`, fragment, and `about:` values are retained.

CSS `url()` references are emptied except for embedded `data:` values. This is a
specific set of HTML and CSS transformations, not a complete CSS sanitizer: for
example, quoted CSS `@import` rules are not removed. Served archives also
receive a restrictive Content-Security-Policy from `@yaks/blob`; that header is
not present when someone opens a copied HTML file directly.

`froze(page, html, { blobs, now? })` scrubs and stores the HTML, then returns
the bundles to apply with `{ trusted: true }`. It derives the blob key from the
stored HTML's SHA-256, so identical stored documents use the same key. It adds
the HTML title only if the page has no `doc` component.

This captures a document, stores it and serves it back:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { memoryBlobs } from '@yaks/blob'
import { froze, pageDoc, pageEid, pages, scrub } from '@yaks/page'
import { routes } from '@yaks/page/routes'
import { equal, ok } from '@yaks/testing'

let raw = '<title>Weather</title><p onclick="x()">rain</p>' +
  '<script>track()</script>'
equal(scrub(raw).title, 'Weather')
ok(!/<script|onclick/.test(scrub(raw).html))

let vocab = loadVocab([docDoc, pageDoc])
let storage = ram(vocab)
let g = graph({ vocab, storage, provenance: false, plugins: [pages()] })
let blobs = memoryBlobs()
let url = 'https://example.com/weather'
let eid = pageEid(url)
await g.apply([{ entity: { eid }, web: { url } }])
await g.apply(await froze({ entity: { eid } }, raw, { blobs }), {
  trusted: true,
})

let [route] = routes({ storage, blobs })
let got = await route.handle(new Request(`https://host.example/page/${eid}`))
equal(got.status, 200)
equal(got.headers.get('link'), `<${url}>; rel="original"`)
ok((await got.text()).includes('rain'))
```

## How the bytes arrive

A host that already holds a document stores it with `froze()` and applies the
result. For URL-only records, the optional `created('web')` effect calls the
configured archiver after the transaction commits. It skips entities that
already have `web.bytes` and non-HTTP(S) URLs. A failed capture is reported by
the effects registry without rolling back the URL record. The effect is awaited,
so a slow capture can delay the caller even though the transaction has already
committed.

Both paths use the same HTML processing and blob storage. No archiver is
configured by default, so URL-only records remain unarchived until an
application supplies HTML or arranges a capture.

## Reading news sources

The `feed_read` tool reads many sources in one call and answers what each
published since a time: RSS and Atom feeds, and changelogs in Markdown or HTML
whose headings are dates. Name the entity whose body lists the addresses (`of`)
or give them (`urls`). `since` is two days ago by default.

Every source asked for is in the answer, with its entries, a line saying it
published nothing, or `FAILED` and the reason. A failure is also reported
through the host's `report`. A page in which no date is found fails, because
nothing in it can be called new. Nothing is stored.

`@yaks/page/feed` exports the reader alone, `read(body, url, since)`, which
takes a document already fetched:

```ts
import { read } from '@yaks/page/feed'
import { equal } from '@yaks/testing'

let log = '## December 22, 2026\nFaster\n## December 1, 2026\nOlder'
let since = Date.UTC(2026, 11, 20)
let { entries } = read(log, 'https://example.com/log', since)
equal(entries.map((e) => e.text), ['Faster'])
```

## What each entry point exports

The root import `@yaks/page` provides `pageDoc`, `WEB`, `pages()`, `canon()`,
`pageEid()`, `fetchable()`, `scrub()`, `froze()`, `freezing()`, `archiver()`,
and `blobsOf()`, plus the types `Scrubbed`, `Archive`, `Keep`, `Capture`,
`Options`, and `Run`.

`effects()` and `blobsOf()` need a SQLite `sql` driver; `routes()` also needs
`storage`.

The server loader uses these separate sub-module exports:

| Import               | Exports                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------- |
| `@yaks/page/vocab`   | `pageDoc` and `docs`, the `web` vocabulary document and its one-item array.             |
| `@yaks/page/graph`   | `plugins()`, returning the graph plugin and its normalization hook.                     |
| `@yaks/page/effects` | `effects(host, options)`, returning an archive handler when configured; also `Options`. |
| `@yaks/page/routes`  | `routes(host, options)` and `PREFIX` for `GET /page/<eid>`.                             |
| `@yaks/page/tools`   | `runs(host)`, the implementation of `feed_read`.                                        |

A plugin entry in a `yak serve` configuration can be:

```json
{
  "use": "@yaks/page",
  "with": {
    "archive": {
      "run": ["monolith", "-j", "-f", "-I", "-q", "{url}"],
      "timeout": 60000
    },
    "bytes": "/var/lib/yak/frozen"
  }
}
```

`archive.run` names the command and arguments. Each `{url}` in an argument is
replaced with the URL; if no argument contains it, the URL is appended. The
command must write HTML to stdout. Nonzero exit status, empty output, or timeout
fails the capture. The default timeout is 60,000 milliseconds. Install the
command separately; this package does not include it.

`bytes` selects a directory for archived HTML. Omit it to use the host's SQLite
blob table, which `blobsOf()` creates if needed. A directory can keep large HTML
documents outside the graph database. `GET /page/<eid>` reads from the
configured store in either case. A separately configured `GET /blob/<sha>` route
can serve the same bytes only if it uses the same store.

`GET /page/<eid>` returns HTML with a sandbox Content-Security-Policy that
blocks scripts, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-cache`
because a later capture can replace the page's archive reference. It adds
`Memento-Datetime` from `frozen_at` and `Link: <url>; rel="original"` from
`url`, using the archive metadata headers defined by RFC 7089. Missing pages,
missing archives, and invalid entity ids return 404.

## What this package does not own

Load [@yaks/doc](../doc/README.md) alongside this package for
`doc{title, body}`; it is not redeclared here. [@yaks/blob](../blob/README.md)
supplies byte storage. A reference to a place in source code is a `cites` edge
from [@yaks/git](../git/README.md).

## Compatibility

`@yaks/page/vocab` exports a vocabulary document and has no runtime calls. The
configured archiver uses `Deno.Command`; the configured stores use SQLite or the
filesystem. The root import includes these server helpers and is not covered by
the package's browser type check, which checks only `./vocab`. URL
normalization, HTML processing, and capture composition do not themselves start
processes; `freezing()` accepts an application-supplied `Archive` function and
blob store.
