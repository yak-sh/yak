// yak.sh's server source: it answers the pages an agent or a crawler reads
// and the blog's pages (docs.ts), with a canonical link on one that another
// page stands for, and every other request with a 404, which yaks.app answers
// with the app's files: 404.html where none is there. The pages link each
// other at the address the visitor asked for: on a custom domain such as
// yak.sh that is `x-yak-address`, since the request itself names the app's
// address under its space.
import { pages, reading } from './docs.ts'

export default {
  fetch: (req: Request) => {
    let url = new URL(req.headers.get('x-yak-address') ?? req.url)
    let [dir, name] = url.pathname.split('/').slice(-2)
    let blog = dir == 'blog'
    if (blog && !name) return Response.redirect(new URL('../blog', url), 301)
    let base = new URL(blog ? '..' : '.', url).href
    let path = blog ? `blog/${name}` : name
    let docs = pages(base)
    if (!Object.hasOwn(docs, path)) {
      return new Response('not found', { status: 404 })
    }
    let doc = docs[path]
    let browser = doc.type != 'text/html' && !url.searchParams.has('raw') &&
      req.headers.get('sec-fetch-mode') == 'navigate' &&
      req.headers.get('accept')?.includes('text/html')
    let headers = new Headers({
      'content-type': `${browser ? 'text/html' : doc.type}; charset=utf-8`,
      'cache-control': 'no-store',
      vary: 'Accept, Sec-Fetch-Mode',
    })
    if (doc.canonical) {
      headers.set('link', `<${doc.canonical}>; rel="canonical"`)
    }
    return new Response(browser ? reading(path, doc, base) : doc.text, {
      headers,
    })
  },
}
