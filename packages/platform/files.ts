// Which of an app's files answers a request, by the rules every host serves
// a release by: a static host's pages (`/about` is about.html, a folder is its
// index.html), Cloudflare's `assets` keys for the folder served and a path
// with no file behind it, and the app's inside (its server source, its
// manifest, its seed), which never answers at all. Pure: a host hands
// `resolve` the way it reads a file of the served folder (yaks.app's from R2,
// workers/yak files.ts; this machine's from the release directory,
// ./files-routes.ts).
import type { Loaded } from '@yaks/blob'
import { cleanPageHref, cleanPagePath } from '@yaks/client/router'
import type { Config } from './app-worker-config.ts'
import { esc } from './escape.ts'

/** Cloudflare's `assets.not_found_handling`, what answers a path with no
 * file. */
export let NOT_FOUND = ['single-page-application', '404-page', 'none'] as const
export type NotFound = typeof NOT_FOUND[number]

/** Cloudflare's `assets`: the folder of the app's files its addresses serve
 * (a build's `dist` beside the source that made it), and what answers a path
 * with no file. Absent, the app's root is served and a missing page infers
 * its handling. */
export type Assets = {
  directory?: string
  not_found_handling?: NotFound
  public?: string[]
  /** Cloudflare's `assets.run_worker_first`: the paths the app's worker is
   * asked about before its files (`workerFirst`). Unset or true, every path.
   * A list declares the app's routes: every other path is its files', and a
   * page with no file there is no route (`missingOf`). */
  run_worker_first?: true | string[]
  /** Worker routes eligible for signed-out edge caching. Unset allows every
   * worker route. `false` disables caching of worker responses. */
  cache_worker?: false | string[]
  /** Exact app paths whose HTML filename remains a public address. */
  html_redirect_exclude?: string[]
}

/** What serving reads of an app's wrangler config: its server source
 * (`main`, never served) and its `assets`. */
export type Serving = { main?: string; assets?: Assets }

/** The server source an app's config names when it names none. */
export let WORKER = 'worker.js'

/** The UTF-8 byte limit for an app's standing notes. */
export let NOTES_LIMIT = 4096

/** Extensions eligible for the browser compiler. */
export let script = /\.(?:js|mjs|ts|mts|tsx|jsx)$/

// A path whose last segment names no file type is a page's address, not a
// file's: `/about` may be about.html, and a path behind no page at all is a
// route (T-32769), `/recipes/42` asking the app's index.html to open at a
// place. Anything with an extension is a file, and a missing stylesheet must
// never answer HTML.
/// pretty('/about') -> true
/// pretty('/app.css') -> false
export let pretty = (path: string): boolean =>
  !path.split('/').pop()!.includes('.')

/// page('/about.html') -> true
/// page('/app.css') -> false
export let page = (path: string): boolean =>
  pretty(path) || /\.html?$/i.test(path)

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

/** The routes a config may declare (`run_worker_first`): true, or a list
 * of path globs, each led by `/`, or by `!/` for what the others match and
 * the worker is not asked; null for anything else. */
/// firsts(['/p/*', '!/p/static/*']) -> ['/p/*', '!/p/static/*']
/// firsts(true) -> true
/// firsts(['p/*']) -> null
/// firsts(false) -> null
export let firsts = (value: unknown): true | string[] | null =>
  value === true ? true : Array.isArray(value) && value.length <= 100 &&
      value.every((g) =>
        typeof g == 'string' && /^!?\/[^\s?#]*$/.test(g) && g.length <= 200
      )
    ? value
    : null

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

/** The optional scope of `cache_worker`. */
export let cacheWorkerPaths = (value: unknown): false | string[] | null => {
  if (value === false) return false
  let paths = firsts(value)
  return Array.isArray(paths) && paths.every((path) => path.startsWith('/'))
    ? paths
    : null
}

export let htmlRedirectPaths = (value: unknown): string[] | null =>
  Array.isArray(value) &&
    value.every((path) =>
      typeof path == 'string' && path.startsWith('/') &&
      !/[?#*]/.test(path) && /\.html$/i.test(path) && decoded(path) != null
    )
    ? value.map((path) => decoded(path)!)
    : null

/** What answers a page with no file (`resolve`): the config's own
 * `not_found_handling`, and where it says none but declares the app's routes,
 * the nearest 404.html, since a path no route names is no page of the app. */
/// missingOf({ run_worker_first: ['/p/*'] }) -> '404-page'
/// missingOf({ run_worker_first: ['/p/*'], not_found_handling: 'single-page-application' }) -> 'single-page-application'
/// missingOf({}) -> undefined
export let missingOf = (assets: Assets | undefined): NotFound | undefined =>
  assets?.not_found_handling ?? (declared(assets) ? '404-page' : undefined)

/** Where an app's served files live: its folder `assets.directory` names,
 * else its root. Nothing outside it answers a request. */
/// rootOf('apps/a', { assets: { directory: 'dist' } }) -> 'apps/a/dist'
/// rootOf('apps/a', {}) -> 'apps/a'
export let rootOf = (prefix: string, config: Serving): string =>
  config.assets?.directory ? `${prefix}/${config.assets.directory}` : prefix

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
    let to = URL.parse(href, base)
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
    ...[...new Set(urls)].filter((url) => URL.parse(url)?.origin == origin).map(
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
export let cleanSitemap = (xml: string, link = cleanPageHref): string =>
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

// An app's inside: what the platform reads of it, never what its addresses
// answer with. The test is on the decoded path, not the request's, because
// `/%77orker.js` names the same file.
let MANIFEST = new Set([
  '/worker.js',
  '/worker.ts',
  '/wrangler.jsonc',
  '/wrangler.json',
  // What app_deploy installs from and pins (app-compiler.ts).
  '/package.json',
  '/package-lock.json',
  // Either format of a declaration (./manifest.ts `VOCABS`): a `.yml` is the
  // app's inside exactly as much as the `.json` is.
  '/vocab.json',
  '/vocab.yml',
  // The notes file (workers/yak standing.ts `NOTES`).
  '/NOTES.md',
  // The app's redirects (workers/yak redirects.ts): rules for the gateway.
  '/_redirects',
])

/** The bundle formats, for the file beside index.html. A `.csv` is not one:
 * a spreadsheet needs to be told which component a row is, which only a load
 * that names it can say. */
let BUNDLES = ['.yml', '.json']

/** A file the app is seeded from: `seed.yml` or `seed.json` beside
 * index.html, or either of those in a `seed/` folder beside it. */
/// seedy('seed.yml') -> true
/// seedy('seed/people.json') -> true
/// seedy('seeds.json') -> false
export let seedy = (path: string): boolean =>
  BUNDLES.some((e) => path == `seed${e}`) ||
  (path.startsWith('seed/') && BUNDLES.some((e) => path.endsWith(e)))

/** Whether a decoded path is the app's inside, which no address answers. */
/// inside('/vocab.json') -> true
/// inside('/seed.yml') -> true
/// inside('/index.html') -> false
export let inside = (path: string): boolean =>
  MANIFEST.has(path) || seedy(path.slice(1))

/** A request's path decoded to the file it names, or null where it names
 * none: an incomplete escape, invalid UTF-8, a NUL, or a `.` or `..` segment,
 * which would name a file outside the folder it is read from. */
/// decoded('/a%20b.css') -> '/a b.css'
/// decoded('/%2e%2e/secret') -> null
/// decoded('/%E0%A4%A') -> null
export let decoded = (path: string): string | null => {
  let at: string
  try {
    at = decodeURIComponent(path)
  } catch {
    return null
  }
  if (at.includes('\0') || at.includes('\\')) return null
  return at.split('/').some((p) => p == '.' || p == '..') ? null : at
}

// Match strings before comments so URLs and quoted comment markers survive.
// Whitespace preserves token boundaries: `1/* comment */2` must stay invalid.
/// JSON.parse(jsonc('{"a": "//x", /* b */ "c": [1,],}')) -> { a: '//x', c: [1] }
export let jsonc = (source: string): string =>
  source.replace(
    /"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (s) => s.startsWith('"') ? s : s.replace(/[^\r\n]/g, ' '),
  ).replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (s) => s == ',' ? '' : s)

// A folder of the app as a config names it, without its `./` or its last
// slash, and '' for the app's root; null for anything that is not one.
///
/// folder('./dist/') -> 'dist'
/// folder('site/public') -> 'site/public'
/// folder('.') -> ''
/// folder('../elsewhere') -> null
/// folder('/dist') -> null
export let folder = (v: unknown): string | null => {
  if (typeof v != 'string') return null
  let path = v.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '')
  if (path == '' || path == '.') return ''
  let parts = path.split('/')
  return parts.every((p) =>
      /^[A-Za-z0-9_.-]+$/.test(p) && p != '.' && p != '..'
    )
    ? path
    : null
}

/** Public release assets are named by file or by directory ending in /.
 * Paths are relative to the served folder. */
export let publicAssets = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null
  return value.every((path) =>
      typeof path == 'string' &&
      path.replace(/\/$/, '').split('/').every((part) =>
        /^[\w@.-]+$/.test(part) && part != '.' && part != '..'
      )
    )
    ? value
    : null
}

/** What serving honors of a wrangler config's text, and nothing it would
 * refuse: a host that deploys checks the whole config (workers/yak
 * app-worker-config.ts `parse`), and one serving a release as it stands reads
 * only these, leaving out what is not one. */
/// serving('{"assets": {"directory": "./dist/"}}') -> { assets: { directory: 'dist' } }
/// serving('{"main": "src/w.js", "assets": {"not_found_handling": "none"}}') -> { main: 'src/w.js', assets: { not_found_handling: 'none' } }
/// serving('{"assets": {"run_worker_first": ["/p/*"]}}') -> { assets: { run_worker_first: ['/p/*'] } }
/// serving('{"assets": {"directory": "../up"}}') -> {}
/// serving('not json') -> {}
export let serving = (text: string): Serving => {
  let value: { main?: unknown; assets?: Record<string, unknown> }
  try {
    value = JSON.parse(jsonc(text)) ?? {}
  } catch {
    return {}
  }
  let config: Serving = {}
  if (typeof value.main == 'string') {
    config.main = value.main.replace(/^(?:\.\/)+/, '')
  }
  let {
    directory,
    not_found_handling,
    public: paths,
    run_worker_first,
    cache_worker,
    html_redirect_exclude,
  } = value.assets ?? {}
  let dir = folder(directory)
  let handling = NOT_FOUND.find((n) => n == not_found_handling)
  let open = publicAssets(paths)
  let first = firsts(run_worker_first)
  let shared = cacheWorkerPaths(cache_worker)
  let exact = htmlRedirectPaths(html_redirect_exclude)
  let assets: Assets = {
    ...(dir ? { directory: dir } : {}),
    ...(handling ? { not_found_handling: handling } : {}),
    ...(open?.length ? { public: open } : {}),
    ...(first ? { run_worker_first: first } : {}),
    ...(shared != null ? { cache_worker: shared } : {}),
    ...(exact?.length ? { html_redirect_exclude: exact } : {}),
  }
  if (Object.keys(assets).length) config.assets = assets
  return config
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
