## Searching documents

Uploading a PDF, Word `.docx`, spreadsheet (`.xlsx`, `.xls`, `.xlsm`, `.xlsb`,
`.ods`, `.numbers`), `.odt`, `.csv`, web page (`.html`, `.htm`, or the type
`text/html`) or plain text (`.txt`, `.md`, or the types `text/plain` and
`text/markdown`) also extracts its text in the background. Use the same
`upload(file)` call above. The original stays downloadable; the app does not
need a conversion service or another search index.

Automatic extraction supports files up to 16 MiB. A larger file is kept and its
attachment gets `failed{reason}` explaining the extraction limit. A file that
still cannot be read once its retries are spent (the model timing out on a
scanned page, say) gets `failed{reason}` naming the error. Scanned pages render
at up to 144 dpi, with their longest edge capped at 2,400 pixels. Tiny or
unreadable print can still need a clearer original.

PDFs are read page by page. Pages containing images are rendered in full and
transcribed, so scanned pages, rotated scans and pages with text over a scan are
searchable too. The renderer preserves the PDF's page numbers. Office conversion
produces one searchable document section, labeled `Document`; it does not invent
printed page numbers for reflowable Word files, sheets or web pages. Plain text
is its own text, read without a conversion. A web article a worker fetched is
kept this way: Document Q&A (<https://yaks.app/docs/library.md>) has the worker
route, and the connector's `library_add` adds documents from web addresses, from
files attached in chat, or from bytes sent along.

Extraction writes `document_page{document, blob, page, location, text}` rows.
`text` is indexed by the app's existing full-text and meaning search. The
`document` reference names the upload's `attachment{blob, mime, name}` row, so
changing its name changes citations without extracting again.
`document_text{blob, pages}` on that attachment marks completed extraction.
Completed pages are reused after an interrupted extraction. The same upload is
extracted once; replacing or deleting it removes its old searchable pages. Pages
inherit the source entity's personal visibility.

An ordinary query finds pages:

    zoning .document_page&*

A page can request hits with citations directly:

```js ignore
let searchDocuments = async (words, semantic = false, scope) => {
  let response = await fetch('./api/documents/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ words, semantic, scope }),
  })
  if (!response.ok) throw await response.json()
  return response.json()
}
```

This search reaches everything an ordinary search does: the app's rows (a
meeting, a notice, a page of the site) and the text inside its documents. It
matches by words, the way a bare word in a query does, and with `semantic: true`
by meaning too, the two rankings merged into one. A hit on a document page is
`{eid, document: {eid, name, url}, page, location, text}`; `document.url` opens
the original PDF at `#page=N`. A hit on a row is
`{eid, title, components,
text}`, where `text` is its components written out. A
hit found by meaning also carries `score`. Each request returns up to ten hits.

`scope` narrows what it reaches. It is a filter line, as a query takes, and
everything is the default:

```js ignore
await searchDocuments('seconded', false, '.document_page') // documents only
await searchDocuments('board', false, '.meeting') // meetings only
```

Full-text search is available to anyone who may read the app. Semantic search
embeds the question and follows the same model permissions as `./api/ai/run`:
members who may write, or a writable app with `models: 'open'`. Search words and
questions are limited to 4,000 characters.

`POST ./api/documents/ask` with `{words: 'your question'}`, and an optional
`scope`, retrieves by words and meaning together and answers from those hits.
Its reply is `{answer, citations}`. Each citation is a hit as above, without its
`text`: a document page or a row. Only retrieved hits can be cited. If nothing
matches, the answer says so. The same model permissions apply.

Text extraction itself makes no model call on a text-only PDF; Office conversion
uses Workers AI's free `toMarkdown` conversion. A scanned page is transcribed,
and `./api/documents/ask` answered, by `@cf/google/gemma-4-26b-a4b-it`, which
OpenAI's GPT-6 Luna answers at its price ([AI Models](../models/SKILL.md)). Page
embeddings and semantic query embeddings use `@cf/qwen/qwen3-embedding-0.6b`
($0.0118 per million input tokens). Answers are separate model calls. All model
costs spend the space's one budget, alongside the app's other use. Costs vary
with page content and answer length; there is no separate document allowance.

Cloudflare's PDF conversion extracts existing text; it does not OCR scans. The
platform renders and transcribes scanned pages explicitly. See
[Cloudflare's conversion behavior](https://developers.cloudflare.com/workers-ai/features/markdown-conversion/how-it-works/).
