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

The host lends a `converter` (`Reading`, `@yaks/documents/extracting`), and a
store whose host lends none extracts nothing.

| converter                                                       | what it reads                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `converted(lending, file)` (`@yaks/documents/document-convert`) | what the host's rasterizer, vision model and file converter read, scans and pictures included |
| `local` (`@yaks/documents/document-local`)                      | text, CSV, web pages, Word, OpenDocument, spreadsheets and the text a PDF already holds       |

`yak release serve` lends `local`. It reads a file in this process with no
model, a spreadsheet as a heading to each sheet and a tab between cells, and
refuses one that unpacks to more than 64 MiB.

## Store plugin

A store config names the plugin `yak/documents`, and @yaks/platform's facet
table resolves it here:

- `./graph` keeps a document's pages with it (`documentPages`), in a store whose
  words have `document_page`.
- `./effects` runs `metadata_extract`, which keeps the metadata embedded in an
  upload's bytes (`./metadata-effect`; a host may lend `pdfMetadata` to read a
  PDF's elsewhere), and `document_extract` with the converter the host lends, or
  with `local`. A host that lends its own composes `./extracting` instead, so it
  never bundles the local reader.

## Search and questions

`@yaks/documents/document-search` combines the store's text and semantic results
and cites each page from the current attachment. `@yaks/documents/document-door`
answers `/documents/search`, `/documents/ask` and `/pdf` with the store, models
and rasterizer its host lends. `@yaks/documents/raster-pdf` is the rasterizer's
side: `pdf(req, library)` reads a PDF page's text and draws a scanned one, and
`split(req)` cuts a tall scan.

## Library tools

The `library_*` tools (plugin `yak/library`) add, list, read and remove an app's
documents. They skip what a site's robots.txt or `noarchive` forbids.
