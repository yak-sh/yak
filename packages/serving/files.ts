// Which of an app's files answers a request, by the rules every host serves
// a release by: a static host's pages (`/about` is about.html, a folder is its
// index.html), Cloudflare's `assets` keys for the folder served and a path
// with no file behind it, and the app's inside (its server source, its
// manifest, its seed), which never answers at all. Pure: a host hands
// `resolve` the way it reads a file of the served folder (yaks.app's from R2,
// workers/yak files.ts; this machine's from the release directory,
// ./files-routes.ts).
import { parseUrl } from '@yaks/fp'
import type { Loaded } from '@yaks/blob'
import { cleanPageHref, cleanPagePath } from '@yaks/client/router'
import type { Config } from '@yaks/store/app-worker-config'
import { esc } from '@yaks/html/escape'
import {
  type Assets,
  decoded,
  type NotFound,
  page,
  pretty,
  rootOf,
  type Serving,
} from '@yaks/platform/file-rules'

/** The UTF-8 byte limit for an app's standing notes. */
export let NOTES_LIMIT = 4096

// A glob's own characters, as themselves: its `.` is a dot.
let literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A path glob as a pattern: `*` is any run of characters, slashes
 * included, the way Cloudflare's `run_worker_first` reads one. */
export let globbed = (glob: string): RegExp =>
  new RegExp(`^${glob.split('*').map(literal).join('.*')}$`)

/// covers('/recipes/*', '/recipes/lemon') -> true
/// covers('/recipes/*', '/garden') -> false
/// covers('/*/print', '/recipes/lemon/print') -> true
/// covers('/recipes', '/recipes/lemon') -> false
/** Does this glob answer that path? One wildcard, no second syntax. */
export let covers = (glob: string, path: string): boolean =>
  glob.includes('*') ? globbed(glob).test(path) : glob == path

/** Whether the app's worker is asked about a path (below the app's address)
 * before its files: every path, unless its config declares its routes
 * (`run_worker_first`), where only one a glob covers and no `!` glob does. */
/// workerFirst(undefined, '/x') -> true
/// workerFirst({ run_worker_first: ['/p/*', '!/p/a.css'] }, '/p/42') -> true
/// workerFirst({ run_worker_first: ['/p/*', '!/p/a.css'] }, '/p/a.css') -> false
/// workerFirst({ run_worker_first: ['/p/*'] }, '/data/index.json') -> false
export let workerFirst = (
  assets: Assets | undefined,
  path: string,
): boolean => {
  let globs = assets?.run_worker_first
  if (!Array.isArray(globs)) return true
  let no = (g: string) => g.startsWith('!')
  return globs.some((g) => !no(g) && covers(g, path)) &&
    !globs.some((g) => no(g) && covers(g.slice(1), path))
}

/** Whether a config declares the app's routes (`run_worker_first`). */
export let declared = (assets: Assets | undefined): boolean =>
  Array.isArray(assets?.run_worker_first)

export let cacheWorker = (assets: Assets | undefined, path: string): boolean =>
  assets?.cache_worker !== false &&
  (assets?.cache_worker?.some((glob) => covers(glob, path)) ?? true) &&
  workerFirst(assets, path)

/** What answers a page with no file (`resolve`): the config's own
 * `not_found_handling`, and where it says none but declares the app's routes,
 * the nearest 404.html, since a path no route names is no page of the app. */
/// missingOf({ run_worker_first: ['/p/*'] }) -> '404-page'
/// missingOf({ run_worker_first: ['/p/*'], not_found_handling: 'single-page-application' }) -> 'single-page-application'
/// missingOf({}) -> undefined
export let missingOf = (assets: Assets | undefined): NotFound | undefined =>
  assets?.not_found_handling ?? (declared(assets) ? '404-page' : undefined)

/** The front page's source path or, when it is absent, the top-level pages
 * the current file tree can serve. */
export let entryPages = (config: Serving, paths: string[]): string[] => {
  let index = rootOf('', config).slice(1)
  index = index ? `${index}/index.html` : 'index.html'
  if (paths.includes(index)) return [index]
  return paths.filter((path) => {
    let at = servedAt(config, path)
    return at != null && !at.includes('/') && /\.html$/i.test(path) &&
      at != '404.html'
  }).sort()
}

/**
 * The address under the app a file answers at, or null when it is source only
 * (outside the served folder). A folder's index.html answers at the folder.
 */
///
/// servedAt({ assets: { directory: 'dist' } }, 'dist/about/index.html') -> 'about/'
/// servedAt({ assets: { directory: 'dist' } }, 'dist/app.js') -> 'app.js'
/// servedAt({ assets: { directory: 'dist' } }, 'src/main.ts') -> null
/// servedAt({}, 'index.html') -> ''
export let servedAt = (config: Serving, path: string): string | null => {
  let root = rootOf('', config)
  let inside = `/${path}`
  if (!inside.startsWith(`${root}/`)) return null
  let relative = inside.slice(root.length + 1)
  return pageAlias(`/${relative}`, config.assets)?.slice(1) ?? relative
}

/** The clean path an ordinary page can use, before checking for a collision. */
export let pageAlias = (path: string, assets?: Assets): string | null => {
  if (
    !/\.html$/i.test(path) || /(?:^|\/)404\.html$/i.test(path) ||
    assets?.html_redirect_exclude?.includes(path)
  ) return null
  let clean = cleanPagePath(path)
  let leaf = clean.slice(clean.lastIndexOf('/') + 1)
  return clean != path && pretty(clean) && leaf != '.' && leaf != '..'
    ? clean
    : null
}

/** A relative redirect holds at the app's mount, including a domain or preview. */
export let aliasLocation = (clean: string): string =>
  encodeURIComponent(clean.slice(clean.lastIndexOf('/') + 1)) || './'

export type PageHref = (href: string, base?: string) => string

/** Normalize an app's page metadata using the same exceptions as its routes. */
export let pageHrefs = (
  address: string,
  mount: string,
  assets?: Assets,
  has: (path: string) => boolean = () => false,
): PageHref => {
  let here = new URL(address)
  let root = new URL(mount, here)
  return (href, base = here.href) => {
    let clean = cleanPageHref(href)
    if (clean == href) return href
    let to = parseUrl(href, base)
    if (
      !to || to.origin != root.origin ||
      !to.pathname.startsWith(root.pathname) ||
      to.pathname == here.pathname
    ) return href
    let path = decoded('/' + to.pathname.slice(root.pathname.length))
    let alias = path && pageAlias(path, assets)
    return alias && !has(alias.slice(1)) ? clean : href
  }
}

export let pageMove = (req: Request, to: string | null): string | null => {
  if (!to || !['GET', 'HEAD'].includes(req.method)) return null
  let { search, hash } = new URL(req.url)
  return to + search + hash
}

export let SITEMAP: string = '/sitemap.xml'

/** A sitemap for one origin. */
export let sitemap = (
  origin: string,
  urls: readonly string[],
  lastmod: string | null = null,
): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...[...new Set(urls)].filter((url) => parseUrl(url)?.origin == origin).map(
      (url) =>
        `  <url><loc>${esc(url)}</loc>${
          lastmod ? `<lastmod>${esc(lastmod)}</lastmod>` : ''
        }</url>`,
    ),
    '</urlset>',
    '',
  ].join('\n')

/** A sitemap or sitemap index supplied by the app. */
export let sitemapPath = (path: string): boolean =>
  /(?:^|\/)sitemap[^/]*\.xml$/i.test(path)

/** Keep the XML and its entity references intact while changing its URLs. */
export let cleanSitemap = (
  xml: string,
  link: (href: string) => string = cleanPageHref,
): string =>
  xml.replace(
    /(<loc>)([^<]*)(<\/loc>)/g,
    (_, open, href, close) =>
      open + href.replace(/\S+/g, (ref: string) => link(ref)) + close,
  ).replace(
    /(<xhtml:link\s[^>]*?\shref\s*=\s*)(["'])([^"']*)(\2)/g,
    (_, name, quote, href) => name + quote + link(href) + quote,
  )

export let sitemapResponse = (
  path: string,
  page: Response,
  link?: PageHref,
): Response => {
  if (
    !sitemapPath(path) || page.status != 200 ||
    !page.headers.get('content-type')?.includes('xml')
  ) return page
  let headers = new Headers(page.headers)
  headers.delete('content-length')
  headers.delete('etag')
  let pending = ''
  let xml = page.body?.pipeThrough(new TextDecoderStream()).pipeThrough(
    new TransformStream<string, string>({
      transform(chunk, out) {
        pending += chunk
        let end = pending.lastIndexOf('>') + 1
        let open = pending.lastIndexOf('<loc>')
        if (open > pending.lastIndexOf('</loc>')) end = open
        // A malformed tag cannot keep the rest of the response in memory.
        if (pending.length - end > 64 * 1024) end = pending.length
        if (end) out.enqueue(cleanSitemap(pending.slice(0, end), link))
        pending = pending.slice(end)
      },
      flush(out) {
        if (pending) out.enqueue(cleanSitemap(pending, link))
      },
    }),
  ).pipeThrough(new TextEncoderStream())
  return new Response(xml ?? null, {
    status: page.status,
    headers,
  })
}

/** A file that answered a path: its path in the served folder, its bytes,
 * and whether it answers as the page asked for or as the app's 404. */
export type Found = { path: string; file: Loaded; status: 200 | 404 }

/**
 * Which file answers a path of the served folder, as a static host answers a
 * build's pages: the file itself, a folder's index.html, and a page's address
 * without its extension (`/about` is about.html). A folder asked for without
 * its slash is sent to it (`{to}`), so about/index.html's relative URLs
 * resolve inside about/. A page that is not there follows the app's
 * `assets.not_found_handling`: `single-page-application` answers a route its
 * index.html, `404-page` the nearest 404.html answered 404, `none` a plain
 * 404. Unset, the root's 404.html answers 404, and without one a route
 * answers index.html. In every mode a path that repeats itself (`looped`) is
 * no route: the root's 404.html answers it 404, else a plain 404, so a
 * crawler following relative links from a route stops at its first loop.
 * `load` reads a path of the folder. An asset request uses its exact path.
 */
export let resolve = async (
  path: string,
  load: (path: string) => Promise<Loaded | null>,
  notFound?: NotFound,
  asset = false,
): Promise<Found | { to: string } | null> => {
  let first = async (paths: string[], status: 200 | 404 = 200) => {
    for (let p of paths) {
      let file = await load(p)
      if (file) return { path: p.slice(1), file, status }
    }
    return null
  }
  if (asset) return await first([path])
  let own = path.endsWith('/')
    ? [`${path}index.html`]
    : pretty(path)
    ? [path, `${path}.html`]
    : [path]
  let found = await first(own)
  if (found) return found
  if (pretty(path) && !path.endsWith('/') && await load(`${path}/index.html`)) {
    return { to: `${encodeURIComponent(path.split('/').pop()!)}/` }
  }
  if (notFound == 'none' || !page(path)) return null
  if (notFound == '404-page') return await first(nearest(path), 404)
  let route = async () => pretty(path) ? await first(['/index.html']) : null
  if (looped(path)) return await first(['/404.html'], 404)
  if (notFound == 'single-page-application') return await route()
  return await first(['/404.html'], 404) ?? await route()
}

// A route that repeats itself, a segment twice in a row or a pair of segments
// twice, is relative links followed from a page served below its own folder
// (`problems/admin/p/api/blob/…/submit/videos/submit/videos/`), never a place
// the app routes to. A value that recurs apart is fine: `/users/1/friends/1`.
///
/// looped('/problems/admin/admin/') -> true
/// looped('/p/api/blob/1/p/api/blob/2/') -> true
/// looped('/users/1/friends/1') -> false
/// looped('/recipes/42') -> false
export let looped = (path: string): boolean => {
  let segs = path.split('/').filter(Boolean)
  let pairs = new Set<string>()
  for (let i = 0; i + 1 < segs.length; i++) {
    let pair = `${segs[i]}/${segs[i + 1]}`
    if (segs[i] == segs[i + 1] || pairs.has(pair)) return true
    pairs.add(pair)
  }
  return false
}

/** A legacy root-relative page crawled as though its links were relative to
 * the request. A blob belongs at the mount's API, never inside a page path. */
export let loopedFromRoot = (path: string): boolean =>
  page(path) && !path.startsWith('/api/') &&
  (looped(path) || /^\/.+\/api\/blob\/[0-9a-f]{64}(?:\/|$)/i.test(path))

// Cloudflare's `404-page`: the 404.html nearest the path, walking up from
// its folder to the root.
///
/// nearest('/a/b/c') -> ['/a/b/404.html', '/a/404.html', '/404.html']
/// nearest('/a/') -> ['/a/404.html', '/404.html']
/// nearest('/x') -> ['/404.html']
export let nearest = (path: string): string[] => {
  let dirs = path.split('/').slice(0, -1)
  return dirs.map((_, i) =>
    `${dirs.slice(0, dirs.length - i).join('/')}/404.html`
  )
}

/** What a deploy says of the folder its app serves, if it serves one. */
export let servesSaid = (dir?: string): string =>
  dir
    ? `\nserves ${dir}/ — its front page is ${dir}/index.html; ` +
      'files outside it are source only, not on the web'
    : ''

/** The file, at the app's root. */
export let NOTES: string = 'NOTES.md'

let root = (path: string) => path.replace(/^\/+/, '')

/**
 * Why this write is refused, or '' when it is fine — the ceiling said with the
 * number, so an agent that wrote too much knows by how much.
 *
 * ```ts
 * tooLong('NOTES.md', 5000) // 'NOTES.md is 5000 bytes — 4096 at most (904 bytes over). …'
 * ```
 */
export let tooLong = (path: string, n: number): string =>
  root(path) == NOTES && n > NOTES_LIMIT
    ? `${root(path)} is ${n} bytes — ${NOTES_LIMIT} at most (${
      n - NOTES_LIMIT
    } byte${
      n == NOTES_LIMIT + 1 ? '' : 's'
    } over). To store the full file as an upload, call app_upload for a ` +
      'chat attachment or app_upload_link for local bytes, then PUT those ' +
      'bytes to the returned URL with its Authorization header. ' +
      "Keep the app's standing notes in NOTES.md."
    : ''

/** Where a file of an app answers, in a sentence: its address under `at`, or
 * that it is source only, when the app's wrangler config serves a folder
 * (T-124473). `dir` is that folder. */
export let whereIn = (
  at: string,
  config: Config,
): ((path: string) => string) & { dir?: string } => {
  let dir = config.assets?.directory
  let where = (path: string) => {
    let addr = servedAt(config, path)
    return addr == null
      ? `source only, not on the web (the app serves ${dir}/)`
      : `${at}${addr}`
  }
  return Object.assign(where, { dir })
}

/** The folder an app serves, if its config names one, and which of `paths`
 * are outside it: source only, never on the web (T-124474). */
export let sourceOnly = (
  config: Config,
  paths: string[],
): { dir?: string; source: string[] } => {
  let dir = config.assets?.directory
  return {
    dir,
    source: dir ? paths.filter((path) => servedAt(config, path) == null) : [],
  }
}
