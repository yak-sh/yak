// robots.txt and sitemap.xml, for whichever host the site answers on (the
// space's address, or the church's own domain once it has one). The
// pages are found by following the site's own links from the home page, so a
// page joins the sitemap once something links to it. And /sync-sermons, the
// weekly sermon sync.

import {
  arrivals,
  feeds,
  fromWatch,
  missing,
  pageChannel,
  pageIds,
  type Row,
  start,
  type Video,
  videoId,
  videos,
} from './sermons.ts'
import { channelHome, channelId } from './lib.js'

type Door = { fetch: (path: string, init?: RequestInit) => Promise<Response> }
type Env = { FILES: Door; APP: Door }

// A page's address under the site, as its links name it: '' for the home
// page, 'ministries/' for a folder's index, 'visit' for visit.html.
let file = (page: string) =>
  page == '' || page.endsWith('/') ? `${page}index.html` : `${page}.html`

// The pages a page links to, as addresses under the site. Links are relative
// to the page's own folder; anything elsewhere, or not a page, is left out.
let SITE = 'https://site/'
let links = (html: string, page: string) =>
  [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].flatMap(([, href]) => {
    let to = new URL(href, SITE + page)
    if (to.origin != new URL(SITE).origin) return []
    let path = to.pathname.slice(1).replace(/(^|\/)index\.html$/, '$1')
      .replace(/\.html$/, '')
    return /\.[a-z0-9]+$/i.test(path) ? [] : [path]
  })

let hidden = (html: string) =>
  /<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i.test(html)

// Every page reachable from the home page, a level of links at a time.
let pages = async (env: Env) => {
  let seen = new Set(['']), found: string[] = [], level = ['']
  while (level.length && seen.size < 45) {
    let read = await Promise.all(level.map(async (page) => {
      let r = await env.FILES.fetch('/' + file(page))
      return r.ok ? { page, html: await r.text() } : null
    }))
    level = []
    for (let got of read) {
      if (!got || hidden(got.html)) continue
      found.push(got.page)
      for (let to of links(got.html, got.page)) {
        if (seen.has(to) || seen.size >= 45) continue
        seen.add(to)
        level.push(to)
      }
    }
  }
  return found.sort()
}

let escaped = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

let robots = (base: string) =>
  `User-agent: *\nAllow: /\n\nSitemap: ${base}sitemap.xml\n`

let sitemap = (base: string, found: string[]) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  found.map((page) => `  <url><loc>${escaped(base + page)}</loc></url>\n`)
    .join('') +
  '</urlset>\n'

// The weekly sermon sync (sermons.ts). Its schedule's call runs it, and so
// may an editor through sync_sermons. The rows are public sermon data, written
// as the app itself, so no person is recorded as having added them.
let sync = async (req: Request, env: Env) => {
  let role = req.headers.get('x-yak-role')
  if (
    !req.headers.has('x-yak-command-call') && role != 'owner' &&
    role != 'editor'
  ) {
    return Response.json({ error: 'only an editor syncs sermons' }, {
      status: 403,
    })
  }
  let church = (await (await env.APP.fetch('/query?.church')).json())[0]
    ?.church ?? {}
  let channel = await resolve(church.youtube ?? '')
  if (!channel) {
    return Response.json({
      error: church.youtube
        ? `No YouTube channel was found at ${church.youtube}`
        : 'Set the church’s YouTube channel in the office first',
    }, { status: 400 })
  }
  let zone = church.zone || 'UTC'
  let feed = await reach(channel)
  let read = await env.APP.fetch('/query?.sermon')
  if (!read.ok) return new Response(await read.text(), { status: read.status })
  let rows: Row[] = await read.json()
  let fresh: Video[]
  if (feed.ok) {
    fresh = await started(missing(videos(await feed.text()), rows))
  } else {
    // No feed answered: read the channel's streams page and each new
    // stream's watch page instead.
    let found = await fromPages(channel, rows)
    if (!found) {
      return Response.json({
        error:
          `YouTube's feed answered ${feed.status}, and its streams page could not be read`,
      }, { status: 502 })
    }
    fresh = found
  }
  let added = arrivals(fresh, rows, zone)
  if (added.length) {
    let w = await env.APP.fetch('/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entities: added }),
    })
    if (!w.ok) return new Response(await w.text(), { status: w.status })
  }
  return Response.json({
    from: feed.ok ? 'feed' : 'streams page',
    seen: fresh.length,
    ...(feed.ok ? {} : { listed: listing }),
    known: rows.length,
    added: added.map((r) => `${r.sermon.preached} ${r.doc.title}`),
  })
}

// The channel id the office's YouTube address names, or the one its page
// names for a handle such as @ourchurch.
let resolve = async (youtube: string) => {
  let id = channelId(youtube)
  if (id) return id
  let home = channelHome(youtube)
  if (!home) return
  let page = await fetch(home, {
    headers: { 'accept-language': 'en', cookie: 'CONSENT=YES+1; SOCS=CAI' },
  }).catch(() => undefined)
  return page?.ok ? pageChannel(await page.text()) : undefined
}

// YouTube's channel feed answers 404 now and then, so the same uploads are
// also asked for from the channel's streams and uploads playlists, each in
// turn, until one answers. The last answer stands when none does.
let reach = async (channel: string) => {
  let last: Response | undefined
  for (let url of feeds(channel)) {
    let r = await fetch(url, {
      headers: {
        'accept': 'application/atom+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en',
      },
    }).catch(() => undefined)
    if (r?.ok) return r
    last = r ?? last
  }
  return last ?? new Response('', { status: 502 })
}

// The same uploads without the feed: the ids the channel's streams page
// lists, less those the site has, each read from its watch page (at most six
// a run, the newest first). Nothing when the streams page cannot be read.
let listing = 0
let fromPages = async (channel: string, rows: Row[]) => {
  let page = await fetch(`https://www.youtube.com/channel/${channel}/streams`, {
    headers: { 'accept-language': 'en', cookie: 'CONSENT=YES+1; SOCS=CAI' },
  }).catch(() => undefined)
  if (!page?.ok) return
  let have = new Set(rows.map((r) => videoId(r.sermon.video)))
  let listed = pageIds(await page.text())
  listing = listed.length
  let ids = listed.filter((id) => !have.has(id)).slice(0, 6)
  let got = await Promise.all(ids.map(async (id) => {
    let w = await fetch(`https://www.youtube.com/watch?v=${id}`, {
      headers: { 'accept-language': 'en' },
    }).catch(() => undefined)
    return w?.ok ? fromWatch(id, await w.text()) : undefined
  }))
  return got.flatMap((v) => v ?? [])
}

// Each new upload with its broadcast's start, read from its public watch
// page. A page that cannot be read leaves the feed's date to stand in.
let started = (fresh: Video[]) =>
  Promise.all(fresh.map(async (v) => {
    let page = await fetch(`https://www.youtube.com/watch?v=${v.id}`, {
      headers: { 'accept-language': 'en' },
    }).catch(() => undefined)
    let at = page?.ok ? start(await page.text()) : undefined
    return at ? { ...v, start: at } : v
  }))

let said = (body: string, type: string) =>
  new Response(body, {
    headers: { 'content-type': type, 'cache-control': 'public, max-age=3600' },
  })

export default {
  async fetch(req: Request, env: Env) {
    let url = new URL(req.headers.get('x-yak-address') ?? req.url)
    let base = url.origin + url.pathname.replace(/[^/]*$/, '')
    if (url.pathname.endsWith('/sync-sermons') && req.method == 'POST') {
      return await sync(req, env)
    }
    if (url.pathname.endsWith('/robots.txt')) {
      return said(robots(base), 'text/plain; charset=utf-8')
    }
    if (url.pathname.endsWith('/sitemap.xml')) {
      return said(sitemap(base, await pages(env)), 'application/xml')
    }
    return new Response('not found', { status: 404 })
  },
}
