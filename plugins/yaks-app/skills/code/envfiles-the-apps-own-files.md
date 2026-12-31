## env.FILES: the app's own files

    let page = await env.FILES.fetch('/index.html')
    let html = await page.text()

It returns the same files the web gets, under the app's root, served the same
way. Use it to read a template, or to return a page yourself with your own
headers. Because the files are served the same way:

- An HTML page comes back **already transformed**: the `<base href>` is in it
  and the error reporter script is injected. You are reading what a visitor
  would have received, not the bytes in storage.
- `worker.js` and `vocab.json` answer 404 to the worker too: it cannot read its
  own manifest this way.
- A path with no extension that names no file gets `index.html`, the same
  pretty-path fallback the browser gets.

A request from your worker never re-enters your worker, so
`env.FILES.fetch('/index.html')` is not a loop.
