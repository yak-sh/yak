## Keeping web articles from the page

An editor keeps a web article from the app's page the way `library_add` keeps
one: the app's worker fetches the page and uploads its HTML, and the upload's
text is extracted, searched and cited like a Word file's. An app's `worker.js`
may fetch any public address.

The worker removes what is not the article (scripts, styles, menus, headers,
footers, sidebars and forms) with `HTMLRewriter` in the same pass that reads the
title, so the extracted text is the article's:

    // The page as the article alone, and its title.
    let read = async (res) => {
      let title = '', og = ''
      let html = await new HTMLRewriter()
        .on('script, style, noscript, nav, header, footer, aside, form, iframe',
          { element(e) { e.remove() } })
        .on('meta[property="og:title"]',
          { element(e) { og = e.getAttribute('content') ?? '' } })
        .on('title', { text(t) { title += t.text } })
        .transform(res)
        .arrayBuffer()
      return { html, title: (og || title).trim() }
    }

    export default {
      async fetch(req, env) {
        let url = new URL(req.url)
        if (!url.pathname.endsWith('/article') || req.method != 'POST') {
          return new Response('not found', { status: 404 })
        }
        let { url: from } = await req.json()
        if (!/^https?:\/\//.test(from ?? '')) {
          return Response.json({ error: 'that is not a web address' },
            { status: 400 })
        }
        let got = await fetch(from, {
          headers: { 'user-agent': 'yaks.app library', accept: 'text/html' },
        })
        if (!got.ok || !got.headers.get('content-type')?.includes('text/html')) {
          return Response.json({ error: 'that site would not let us read it' })
        }
        let page = await read(got)

        // The upload writes the document's rows as the person asking, so the
        // blob floor refuses a visitor here.
        let up = await env.STORE.fetch('/blob', {
          method: 'POST',
          headers: {
            'content-type': 'text/html',
            'x-yak-name': encodeURIComponent(page.title || from),
          },
          body: page.html,
        })
        if (!up.ok) return new Response(await up.text(), { status: up.status })
        let file = await up.json()

        let saved = await env.STORE.fetch('/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            entities: [{
              entity: { eid: file.attachment },
              attachment: { source: from },
            }],
          }),
        })
        if (!saved.ok) {
          return new Response(await saved.text(), { status: saved.status })
        }
        return Response.json({ eid: file.attachment, title: page.title })
      },
    }

The upload answers `attachment`, the eid of the row that names the file, and
`attachment.source` goes on that row, so the article's address travels with its
citations. The document's name is the article's title, which is what an answer
cites.

The editor's page sends the address:

    let keep = async (address) => {
      let r = await fetch('./article', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: address }),
      })
      let got = await r.json()
      return got.error?.message ?? got.error ?? 'Kept: ' + got.title
    }

Three things to know:

- **A site that refuses** answers the route with `error` and status 200, because
  a site blocking automated requests is not a fault in the app. Tell the editor
  the site would not let the app read it, and suggest saving the page from their
  browser as `.html` and uploading that file.
- **The same address kept twice** with different bytes (a page whose advertising
  changes) is a second document. Query `.attachment.source="<address>"` first if
  the page should skip an address it already holds.
- **A page drawn entirely by JavaScript** arrives empty, since a worker fetches
  HTML and runs none of it. Saving the page from the browser works here too.

Bookmarklets, metadata and clipping on a schedule are in Web Clipping
(<https://yaks.app/docs/clipping.md>).
