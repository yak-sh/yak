## Parsing the page with `HTMLRewriter`

`HTMLRewriter` is in the Workers runtime, so there is no parser to install. It
streams, which keeps parsing a page with a megabyte of advertising within the
worker's 50ms CPU limit; a regex over the whole body does not.

    // The page's JSON-LD blocks, meta tags and title, in one pass.
    let read = async (res) => {
      let ld = [], meta = {}, title = '', chunk = ''
      await new HTMLRewriter()
        .on('script[type="application/ld+json"]', {
          text(t) {
            chunk += t.text
            if (t.lastInTextNode) { ld.push(chunk); chunk = '' }
          },
        })
        .on('meta', {
          element(e) {
            let key = e.getAttribute('property') || e.getAttribute('name')
            let val = e.getAttribute('content')
            if (key && val && !meta[key]) meta[key] = val
          },
        })
        .on('title', { text(t) { title += t.text } })
        .transform(res)
        .arrayBuffer()
      return { ld, meta, title: title.trim() }
    }

A text node arrives in chunks, so `lastInTextNode` is what tells you a script
block has ended; without it, a long JSON-LD block comes out cut in half. And
`.arrayBuffer()` at the end is not there for the bytes: reading the body is what
streams it through the rewriter, so the handlers run.

The helpers below handle JSON-LD's two variable shapes. A document may be one
object, a list of them, or a `@graph` wrapping the list; and any value in it may
be a string, an object, or a list of either.

    // Every object the page's JSON-LD holds, flattened.
    let things = (blocks) => {
      let out = []
      for (let text of blocks) {
        let doc
        try { doc = JSON.parse(text) } catch { continue }
        for (let node of [].concat(doc)) {
          out.push(node, ...[].concat(node['@graph'] ?? []))
        }
      }
      return out.filter((n) => n && typeof n == 'object')
    }

    // The first text in a value.
    let str = (v) =>
      typeof v == 'string' ? v.trim()
      : Array.isArray(v) ? str(v[0])
      : v && typeof v == 'object' ? str(v.text ?? v.name ?? v.url)
      : ''

    // The first URL in a value.
    let src = (v) =>
      typeof v == 'string' ? v.trim()
      : Array.isArray(v) ? src(v[0])
      : v && typeof v == 'object' ? src(v.url ?? v.contentUrl)
      : ''

    let typed = (node, want) =>
      [].concat(node['@type'] ?? []).includes(want)

`try { } catch { continue }` is needed: many sites ship JSON-LD with a trailing
comma or a raw newline in a string, and one invalid block must not lose you the
page.
