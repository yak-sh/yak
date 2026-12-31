---
name: library
description: "Document Q&A (yaks.app). Document Q&A, a public app where anyone with the link asks questions and gets answers with citations from a library of documents its owner and editors keep: open access with \"models\": \"open\", \"blob\": {\"floor\": \"editor\"} so only editors upload, uploading many PDF and Word files at once, watching their text extraction, adding documents from an agent with library_add, library_list, library_read and library_remove, keeping web articles with a worker route that fetches the page and uploads it as a document, full-text and semantic search, ./api/documents/ask with its citations, linking a cited article to its original address, and what limits a visitor's questions."
---

# Document Q&A

A **document Q&A app** answers questions from a library of documents: a church's
catechism and sermons, a club's rule book, a firm's policies. Its owner and
editors upload the documents and keep web articles; anyone with the link asks a
question and gets an answer that cites the document and page it came from.

Everything here is the platform's own: uploads extract their text, search reads
it, and `./api/documents/ask` answers from it. The app needs a `vocab.json` and
a page; an agent fills its library with the library tools, and a `worker.js`
lets its editors keep web articles from the page.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [The manifest: open, asking, editors upload](the-manifest-open-asking-editors-upload.md)
- [Filling the library from an agent](filling-the-library-from-an-agent.md)
- [Uploading many PDF and Word files](uploading-many-pdf-and-word-files.md)
- [Keeping web articles from the page](keeping-web-articles-from-the-page.md)
- [Search and answers with citations](search-and-answers-with-citations.md)
- [What limits a visitor's questions](what-limits-a-visitors-questions.md)
- [Limitations](limitations.md)
