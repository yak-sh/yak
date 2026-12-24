// What an app's files and its wrangler config say, read by rules every
// package shares: its `assets`, which paths are pages, which files are its
// inside or its seed. Which file answers a request is @yaks/serving/files'.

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

/** Where an app's served files live: its folder `assets.directory` names,
 * else its root. Nothing outside it answers a request. */
/// rootOf('apps/a', { assets: { directory: 'dist' } }) -> 'apps/a/dist'
/// rootOf('apps/a', {}) -> 'apps/a'
export let rootOf = (prefix: string, config: Serving): string =>
  config.assets?.directory ? `${prefix}/${config.assets.directory}` : prefix

/** A file the app is seeded from: `seed.yml` or `seed.json` beside
 * index.html, or either of those in a `seed/` folder beside it. */
/// seedy('seed.yml') -> true
/// seedy('seed/people.json') -> true
/// seedy('seeds.json') -> false
export let seedy = (path: string): boolean =>
  BUNDLES.some((e) => path == `seed${e}`) ||
  (path.startsWith('seed/') && BUNDLES.some((e) => path.endsWith(e)))

/** The bundle formats, for the file beside index.html. A `.csv` is not one:
 * a spreadsheet needs to be told which component a row is, which only a load
 * that names it can say. */
let BUNDLES = ['.yml', '.json']

/** Whether a decoded path is the app's inside, which no address answers. */
/// inside('/vocab.json') -> true
/// inside('/seed.yml') -> true
/// inside('/index.html') -> false
export let inside = (path: string): boolean =>
  MANIFEST.has(path) || seedy(path.slice(1))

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
