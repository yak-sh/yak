# @yaks/documents

An upload read as cited pages: conversion, extraction, search over the pages,
and the library tools.

A store indexes an upload as one
`document_page{document, blob, page, location, text}` per cited page and records
completion in `document_text{blob, pages}`. Extraction resumes after the pages
it already saved. An upload it can't read keeps its bytes and carries
`failed{reason}`. Which files are read as documents is `DOCUMENTS` and
`supported(name, mime)`.

```ts
import { supported } from '@yaks/documents/documents'
import { equal } from '@yaks/testing'

equal(supported('lease.pdf', ''), true)
equal(supported('photo.png', 'image/png'), false)
```

## Converters

The host lends a `converter` (`Lent`, `@yaks/documents/effects`), and a store
whose host lends none extracts nothing.

| converter                                                       | what it reads                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `converted(lending, file)` (`@yaks/documents/document-convert`) | what the host's rasterizer, vision model and file converter read, scans and pictures included |
| `local` (`@yaks/documents/document-local`)                      | text, CSV, web pages, Word, OpenDocument, spreadsheets and the text a PDF already holds       |
| `seeing(ask)` (`@yaks/documents/document-local`)                | what `local` reads, and scans and pictures through the vision model `ask` puts a request to   |

`yak release serve` lends `local`, or `seeing` where `--model` names a model.
`local` reads a file in this process with no model, a spreadsheet as a heading
to each sheet and a tab between cells, and refuses one that unpacks to more than
64 MiB. `seeing` halves a scanned page twice before reading it, since a small
model misses figures on a dense page read whole, and asks nothing about a part
with nothing drawn on it. A picture is read whole. Only a converter that says it
reads pictures is handed them (`Converter.pictures`).

## Store plugin

A store config lists `@yaks/documents`:

- `./graph` keeps a document's pages with it (`documentPages`), in a store whose
  words have `document_page`.
- `./effects` runs `metadata_extract`, which keeps the metadata embedded in an
  upload's bytes (`./metadata-effect`), and `document_extract`, which reads its
  text through the converter the host lends. A host may also lend `pdfMetadata`
  to read a PDF's metadata elsewhere, and `uploads` where the upload door's
  bytes are apart from its artifacts.

## Search and questions

`@yaks/documents/document-search` combines the store's text and semantic results
and cites each page from the current attachment. `@yaks/documents/search-routes`
is the route a store answers it at. `@yaks/documents/document-door` answers
`/documents/search`, `/documents/ask` and `/pdf` with the store, models and
rasterizer its host lends. `@yaks/documents/raster-pdf` is the rasterizer's
side: `pdf(req, library)` reads a PDF page's text and draws a scanned one, and
`split(req)` cuts a tall scan.

`@yaks/documents/routes` is the two search doors for a host that serves an app's
store itself and has no members, as `yak release serve` does: it searches with
the host's own `matches` and `meaning`, and puts a question to the `answer`
model the host lends. With none lent, `/documents/ask` answers 503 and search
still works. A host that lends a `raster` also answers `/api/pdf`.

## Library tools

The `library_*` tools (`./vocab`, `./tools`) add, list, read and remove an app's
documents. They skip what a site's robots.txt or `noarchive` forbids.
