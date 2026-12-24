// Draws every page on the server from the store's rows, so the site reads with
// no script at all. A 404 here falls through to the app's files, and for a
// private app to the platform's sign-in.
import { digest, route, searchResults } from './site.js'

const WORDS =
  '(.site|.page|.board|.meeting|.document|.posting|.official|.link|.event|.moved)'
const ROWS = `${WORDS}&!archived&?doc&?web&?unapproved&?cancelled&?created`
const DRAWN = new Set(['', 'calendar.ics'])
const drawnBy = (path) =>
  DRAWN.has(path) || !/\.[a-z0-9]+$/i.test(path) ||
  /\.(html?|pdf|doc)$/i.test(path)

// The store's rows, or null when the store refuses this visitor: a private
// app's worker runs before the platform asks a stranger to sign in.
const read = async (env, filter) => {
  let got = await env.STORE.fetch(`/query?q=${encodeURIComponent(filter)}`)
  if (got.status == 401 || got.status == 403) return null
  if (!got.ok) {
    throw new Error(`the store answered ${got.status}: ${await got.text()}`)
  }
  return got.json()
}

// What a person typed, as the store's search: whole words, the last by prefix.
const searchOf = (q) => {
  let words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  return words.length ? `${words.join(' ')}*&!archived&.limit=100` : null
}

export default {
  async fetch(req, env) {
    let none = new Response('not found', { status: 404 })
    if (req.method != 'GET' && req.method != 'HEAD') return none
    let url = new URL(req.url)
    let slug = req.headers.get('x-yak-app')
    let under = slug &&
      (url.pathname == `/${slug}` || url.pathname.startsWith(`/${slug}/`))
    let mount = req.headers.get('x-yak-mount')
    let base = mount && url.pathname.startsWith(mount)
      ? mount
      : under
      ? `/${slug}/`
      : '/'
    let path = decodeURIComponent(url.pathname.slice(base.length)).replace(
      /\/+$/,
      '',
    )
    if (!drawnBy(path)) return none
    let q = path == 'search'
      ? (url.searchParams.get('q') ?? '').trim().slice(0, 200)
      : ''
    let wanted = q ? searchOf(q) : null
    let [rows, hits] = await Promise.all([
      read(env, ROWS),
      wanted ? read(env, wanted) : [],
    ])
    if (!rows) return none
    let x = digest(rows, { base, path, now: new Date() })
    // A preview is for the space's members alone, whatever the app's access says.
    let preview = !!x.site.site.preview
    if (preview && !req.headers.get('x-yak-role')) return none
    x.search = url.search
    let answer = path == 'search'
      ? {
        status: 200,
        type: 'text/html; charset=utf-8',
        body: searchResults(x, q, hits ?? []),
      }
      : route(x, url.searchParams)
    if (!answer) return none
    let kept = preview
      ? {
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow, noarchive',
      }
      : { 'cache-control': 'public, max-age=60' }
    if (answer.location) {
      return new Response(null, {
        status: answer.status,
        headers: { location: answer.location, ...kept },
      })
    }
    return new Response(answer.body, {
      status: answer.status,
      headers: { 'content-type': answer.type, ...kept },
    })
  },
}
