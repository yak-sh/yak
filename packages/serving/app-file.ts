import { digest } from '@yaks/graph/sha256'
import { etagOf } from './asset-response.ts'
import * as fileRules from '@yaks/platform/file-rules'
import * as fence from './files.ts'
import { CLEAN_PAGE, FILE, VERSION } from './release-file.ts'
import { decodedPath } from '@yaks/platform/routes'
import { baseOf } from './woven.ts'
import { ADDRESS, MANIFEST, styleGuideRead } from '@yaks/platform/routes'
import { assetAtPage, staticCaching } from './kept.ts'
import { parse as parseRedirects, sentOn } from './file-redirects.ts'
import { copyHeaders, type PageCopy } from './page-copy.ts'
import type { ReadPartial } from './partials.ts'
import { type AppModule, queried } from '@yaks/esbuild/file'

type ReadFile = (
  path: string,
  range?: string | null,
  method?: string,
  asset?: boolean,
) => Promise<Response>

type PageFiles = {
  read: ReadFile
  cache: string
  shared: boolean
  rooted: boolean
  fromWorker: boolean
  missing(): Response
  unwritten(retry: boolean): Promise<Response | null>
  links(): Promise<fence.PageHref>
  manifest(got: Response): Promise<Response>
  iconCache(): Promise<string>
  refresh(): void
  weave(
    original: string,
    base: string,
    tags: string,
    copy: PageCopy | null,
  ): Promise<string>
  copy: Promise<PageCopy | null> | null
  guide?: { title: string; address: string; read: ReadPartial }
  sandbox?: () => Promise<string>
  openPage?: () => void
  /** A compiled module by its name and batch (@yaks/esbuild/file), for a
   * script asked for at its path with its query naming it. */
  module?: (module: AppModule) => Promise<Response>
}

/** The compiled module a request for a script names in its query
 * (@yaks/esbuild/file `moduleQuery`), or null where it names none. */
/// moduleNamed(new Request('https://a.invalid/x/main.tsx?v=' + 'a'.repeat(64)), '/main.tsx') -> { name: 'a'.repeat(64) }
/// moduleNamed(new Request('https://a.invalid/x/main.tsx?v=' + 'a'.repeat(64) + '&in=' + 'b'.repeat(64)), '/main.tsx') -> { name: 'a'.repeat(64), batch: 'b'.repeat(64) }
/// moduleNamed(new Request('https://a.invalid/x/main.tsx'), '/main.tsx') -> null
/// moduleNamed(new Request('https://a.invalid/x/a.css?v=' + 'a'.repeat(64)), '/a.css') -> null
export let moduleNamed = (req: Request, path: string): AppModule | null => {
  let decoded = decodedPath(path)
  return decoded != null && fileRules.script.test(decoded) &&
      (req.method == 'GET' || req.method == 'HEAD')
    ? queried(new URL(req.url).searchParams)
    : null
}

/** A compiled module as a browser loads it, from what Files answered for its
 * name (@yaks/serving/kept `moduleAt`): JavaScript, kept for good, privately
 * unless the app's files are `shared`, and readable by any origin, as Files
 * serves it (@yaks/esbuild/file `servedAppModule`). A module script is always
 * fetched with CORS, and a walled page (a sandboxed app, a draft's preview)
 * has an opaque origin, so a module at its own host's address is a
 * cross-origin load there: without the mark the browser refuses it. The name
 * is the bytes' digest, the same at every app's address and read without the
 * app's access, and `*` with no credentials is a read no cookie computed. Null
 * where Files holds none. */
export let moduleServed = async (
  req: Request,
  got: Response,
  shared: boolean,
): Promise<Response | null> => {
  if (got.status != 200) {
    await got.body?.cancel()
    return null
  }
  return new Response(req.method == 'HEAD' ? null : got.body, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': shared
        ? 'public, max-age=31536000, immutable'
        : 'private, max-age=31536000, immutable',
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
    },
  })
}

export let pageTag = async (page: string): Promise<string> =>
  `W/"${(await digest(page)).slice(0, 32)}"`

export let unchanged = (req: Request, etag: string): boolean =>
  (req.headers.get('if-none-match') ?? '').split(',')
    .some((t) => t.trim().replace(/^W\//, '') == etag.replace(/^W\//, ''))

export let fileCache = (app: { access: string }): string =>
  `${app.access == 'public' ? 'public' : 'private'}, no-cache`

/** The file handler's current timing. A cached body carries the clock of
 * its fill, while the binding marks dispatch on every answer. */
export let fileTiming = (
  got: Response,
  clock: { include(timing: string | null): void },
): void => {
  let binding = got.headers.get('x-yak-files-time')
  if (binding) clock.include(`files_split;dur=${binding}`)
  if (
    !['HIT', 'UPDATING', 'STALE'].includes(
      got.headers.get('cf-cache-status') ?? '',
    )
  ) {
    clock.include(got.headers.get('server-timing'))
  }
}

export let media = async (
  req: Request,
  got: Response,
  cache: string,
  whole: () => Promise<Response>,
): Promise<Response | null> => {
  let type = got.headers.get('content-type') ?? 'application/octet-stream'
  let etag = etagOf(got.headers.get(VERSION) ?? '')
  let headers = { 'content-type': type, 'cache-control': cache, etag }
  if (unchanged(req, etag)) {
    await got.body?.cancel()
    return new Response(null, { status: 304, headers })
  }
  let ifRange = req.headers.get('if-range')
  if (got.status != 200 && ifRange && ifRange != etag) {
    await got.body?.cancel()
    got = await whole()
    if (got.status != 200) return null
    type = got.headers.get('content-type') ?? type
    etag = etagOf(got.headers.get(VERSION) ?? '')
    headers = { 'content-type': type, 'cache-control': cache, etag }
  }
  let length = got.headers.get('content-length')
  return new Response(got.status == 416 ? null : got.body, {
    status: got.status,
    headers: {
      ...headers,
      'accept-ranges': 'bytes',
      ...(length ? { 'content-length': length } : {}),
      ...(got.headers.has('content-range')
        ? { 'content-range': got.headers.get('content-range')! }
        : {}),
    },
  })
}

export let folderMove = (to: string, search: string, cache: string): Response =>
  new Response(null, {
    status: 307,
    headers: { location: to + search, 'cache-control': cache },
  })

// An app's `_redirects` (redirects.ts) answering a page's address: the visitor
// is sent on, to a path of the app at whatever mount it has, or to an address
// elsewhere. Read as any file is, through the cache, so an app with none costs
// a cached miss; its file answers by its own name, or the app's 404 or index
// did, which is no rules.
let redirected = async (
  req: Request,
  read: ReadFile,
  cache: string,
  path: string,
  at: string,
) => {
  let got = await read('/_redirects')
  let rules = got.status == 200 && got.headers.get(FILE) == '_redirects'
    ? parseRedirects(await got.text())
    : (await got.body?.cancel(), [])
  let to = sentOn(rules, path, new URL(req.url).search)
  return to && new Response(null, {
    status: to.status,
    headers: {
      location: to.to.startsWith('/') ? at + to.to.slice(1) : to.to,
      'cache-control': cache,
    },
  })
}

export let appFile = async (
  req: Request,
  path: string,
  at: string,
  c: {
    time<T>(
      stage: string,
      run: () => Promise<T>,
      said?: (value: T) => string | null,
    ): Promise<T>
    include(timing: string | null): void
  },
  {
    read,
    cache,
    shared,
    rooted,
    fromWorker,
    missing,
    unwritten,
    links,
    manifest,
    iconCache,
    refresh,
    weave,
    copy,
    guide,
    sandbox,
    openPage,
    module,
  }: PageFiles,
): Promise<Response | null> => {
  let decoded = decodedPath(path)
  if (decoded == null || fileRules.inside(decoded)) return missing()
  let named = module && moduleNamed(req, path)
  if (named) {
    let got = await c.time('module', () => module!(named))
    return await moduleServed(req, got, shared) ?? missing()
  }
  // Asked beside the page's bytes, not before them: no page waits on it.
  let gone = fileRules.page(path)
    ? redirected(req, read, cache, decoded, at)
    : null
  gone?.catch(() => {})
  let range = req.method == 'GET' ? req.headers.get('range') : null
  let got = await c.time(
    'bytes',
    () => read(path, range, req.method, assetAtPage(req, path)),
    // Whether that trip stopped at the edge or went on to the bucket, in the
    // same Server-Timing entry as the time it took: a slow `bytes` stage and a
    // fast one are the same call, and this is the word for which happened.
    (r) => r.headers.get('cf-cache-status'),
  )
  fileTiming(got, c)
  let sent = await gone
  if (sent) {
    await got.body?.cancel()
    return sent
  }
  if (guide && !fromWorker && styleGuideRead(req.method, path)) {
    let { guidePage } = await import('./app-style-guide.ts')
    got = await guidePage(got, guide.read, guide.title, guide.address)
  }
  // A folder asked for without its slash is sent to it (files.ts `resolve`),
  // keeping the query: the location is relative, so it holds at any mount.
  let to = got.status == 307 ? got.headers.get('location') : null
  if (to) {
    await got.body?.cancel()
    return folderMove(to, new URL(req.url).search, cache)
  }
  let clean = got.status == 200 && !fromWorker && !assetAtPage(req, path) &&
    fence.pageMove(req, got.headers.get(CLEAN_PAGE))
  if (clean) {
    await got.body?.cancel()
    return new Response(null, {
      status: 308,
      headers: { location: clean, 'cache-control': cache },
    })
  }
  // The app's own 404.html answering a page that is not there. With none,
  // the files hold nothing here, and the answer is the caller's: null.
  let lost = got.status == 404 && got.headers.has(FILE)
  if (![200, 206, 416].includes(got.status) && !lost) {
    await got.body?.cancel()
    return await unwritten(got.status != 404) ??
      (got.status == 404 ? null : missing())
  }
  let type = got.headers.get('content-type') ?? 'application/octet-stream'
  if (fence.sitemapPath(path) && type.includes('xml')) {
    let page = fence.sitemapResponse(path, got, await links())
    page.headers.set('cache-control', cache)
    return page
  }
  if (!type.startsWith('text/html')) {
    if (path == `/${MANIFEST}` && req.method == 'GET') {
      got = await manifest(got)
    }
    // A worker can hand Files' answer out under its own access rules.
    let control = path == '/icon.png'
      ? await iconCache()
      : path == `/${MANIFEST}` || got.status == 416
      ? cache
      : staticCaching(shared && !fromWorker)
    let file = await media(req, got, control, () => read(path))
    // Files everyone may read are readable by any origin too: a walled page
    // (a sandboxed app, a draft's preview) has an opaque origin, so its own
    // host's script, font or picture is a cross-origin load under CORS. A
    // worker's answer keeps its own headers.
    if (file && shared && !fromWorker) {
      file.headers.set('access-control-allow-origin', '*')
    }
    return file ?? missing()
  }
  if (got.status == 200) openPage?.()
  // A sandboxed page is woven its person's saved keys (installed.ts
  // `stored`) and carries a token for them: it is sent whole every time, and
  // no cache on the way may keep it.
  //
  // A page an app's worker asked for (its own `env.FILES`, or the home app's
  // router passing a path on) reaches the browser inside the worker's answer,
  // which is woven the platform's scripts on its way out (`served`), so it
  // gets none here, or the browser would run each of them twice.
  let base = baseOf(at, got.headers.get(FILE) ?? '', rooted)
  refresh()
  let words = await copy
  let page = await c.time(
    'render',
    async () =>
      weave(await got.text(), base, sandbox ? await sandbox() : '', words),
  )
  if (sandbox) {
    return new Response(page, {
      status: got.status,
      headers: {
        'content-type': type,
        'cache-control': 'private, no-store',
        ...copyHeaders(words),
      },
    })
  }
  if (lost) {
    return new Response(req.method == 'HEAD' ? null : page, {
      status: 404,
      headers: {
        'content-type': type,
        'cache-control': cache,
        ...copyHeaders(words),
      },
    })
  }
  let headers = {
    'content-type': type,
    'cache-control': cache,
    etag: await pageTag(page),
    ...copyHeaders(words),
  }
  // The browser already has this page, so it is told so and sent none.
  if (unchanged(req, headers.etag)) {
    return new Response(null, { status: 304, headers })
  }
  return new Response(req.method == 'HEAD' ? null : page, { headers })
}

// Where the browser sends what it notices on its own: the app's own report
// door at the address the browser asked (a custom domain's, carried here),
// named as an endpoint group, with nel asking for the failures that never
// reached us at all.
// A site's preview (@yaks/directory/newcomer `previewing`) asks too that no search engine
// index or follow any of it.
export let reporting = (
  res: Response,
  req: Request,
  at: string,
  app: { preview?: unknown; access?: string } | null,
): Response => {
  // A socket is not a page: the 101 carries the runtime's own `webSocket`,
  // which no Response constructor here can copy, and nothing about it reports.
  if (res.status == 101) return res
  let headers = new Headers(res.headers)
  if (headers.get('content-type')?.startsWith('text/html')) {
    headers.append('vary', 'Accept')
  }
  if (app?.preview || app?.access == 'friends') {
    headers.set('x-robots-tag', 'noindex, nofollow')
  }
  if (app?.access == 'friends') {
    headers.set('cache-control', 'private, no-store')
  }
  // A service worker reads every page in its scope. An app's may not reach
  // past its mount, where the space's sign-in page and Dashboard are.
  let scope = headers.get('service-worker-allowed')
  if (scope != null) {
    let page = new URL(req.headers.get(ADDRESS) ?? req.url)
    let to = URL.parse(scope, page)
    if (to?.origin != page.origin || !to.pathname.startsWith(at)) {
      headers.delete('service-worker-allowed')
    }
  }
  headers.set(
    'reporting-endpoints',
    `yak="${
      new URL(`${at}api/report`, req.headers.get(ADDRESS) ?? req.url).href
    }"`,
  )
  headers.set(
    'nel',
    '{"report_to":"yak","max_age":86400,"success_fraction":0,' +
      '"failure_fraction":1}',
  )
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}
