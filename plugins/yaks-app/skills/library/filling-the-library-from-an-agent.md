## Filling the library from an agent

The connector's library tools (also the Operator's) add documents to an app's
store through the same upload a page makes, as the person asking, so the `blob`
floor holds: a visitor or viewer is refused, and nothing of theirs is kept.

- **`library_add`** adds up to 20 documents in one call. Each is one of `url`, a
  PDF, Word, OpenDocument or spreadsheet file, web page or plain text file
  fetched from the web; `attachment`, a file the person attached in their
  conversation with the Operator, which their message names as
  `attachment <id>`; or `base64` with `name`, the file's bytes. A fetched
  document keeps its address as `attachment.source`. A web page is kept as its
  article alone, without scripts, styles, menus, headers, footers, sidebars or
  forms, and is named by its title. `name` sets the name an answer cites, and
  `replaces` names a document this one takes the place of, which is removed once
  this one is added. The app's `maxLength` applies if it declares one.
- **`library_list`** lists every document with its eid, name, type, source and
  extraction: `reading`, `searchable` with its page count, or `failed` with the
  reason.
- **`library_read`** answers a document's extracted text, page by page, as
  search reads it.
- **`library_remove`** deletes documents by eid: the file, its row and its
  extracted text.

A site that answers with an error, whose `robots.txt` does not let `yaks.app`
read the address, or that asks not to be copied (`X-Robots-Tag` or
`<meta name="robots">` with `noarchive`, `noai` or `none`) is skipped, and the
answer says why for each one; the rest of the call goes on. A site's terms can
forbid copying where nothing machine-readable says so, so read them before
filling a library from a site. A page drawn by JavaScript has no text without
its scripts and is skipped; saving it from the browser as `.html` and sending
that works.
