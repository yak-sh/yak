## A generic clipping worker

Here is the generic worker in full. It fetches the page, reads the three levels
of metadata, and writes one bundle:

    export default {
      async fetch(req, env) {
        let url = new URL(req.url)
        if (!url.pathname.endsWith('/clip')) {
          return new Response('not found', { status: 404 })
        }
        let from = url.searchParams.get('url') ?? ''
        let told = url.searchParams.get('title') ?? ''
        if (!/^https?:\/\//.test(from)) {
          return Response.json({ error: 'that is not a web address' },
            { status: 400 })
        }

        let got = await fetch(from, {
          headers: { 'user-agent': 'yaks.app clipper', accept: 'text/html' },
        })
        // A site that blocks automated requests is not an error in this app,
        // so save the title the browser sent and report that. (Returning 5xx
        // would file an exception in the person's app every time.)
        let page = got.ok
          ? await read(got)
          : { ld: [], meta: {}, title: told }

        let ld = things(page.ld)[0] ?? {}
        let m = page.meta
        let title = str(ld.name ?? ld.headline) || m['og:title'] ||
          page.title || told || from
        let body = str(ld.description) || m['og:description'] ||
          m.description || ''

        let eid = await idOf('clip:' + from)
        let saved = await env.STORE.fetch('/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            entities: [{
              entity: { eid },
              doc: { title, body },
              source: { url: from, at: new Date().toISOString() },
            }],
          }),
        })
        if (!saved.ok) {
          return new Response(await saved.text(), { status: saved.status })
        }
        return Response.json({ eid, title, thin: !got.ok })
      },
    }

Note the status the route returns when the site refuses. A 5xx from a worker is
filed as an error in the person's app and reported to their agent, but a site
that blocks automated requests is common and is not an error in the app. So the
route returns 200 with `thin: true`, the clip page explains what happened, and
the person keeps the link.
