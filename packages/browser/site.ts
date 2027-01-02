import { BrowserActionError } from './mod.ts'

/** How a site's sign-in form is filled from the vault. */
export type Login = {
  path: string
  form: string
  submit: string
  username: string
  password: string
  button: string
  /** Exact HTTPS endpoint a scripted form posts to. Native forms stay on
   * the page's origin and POST to submit. */
  endpoint?: string
  /** An enrolled follow-up request made only during a scripted sign-in. */
  follow?: { method: 'POST' | 'PATCH'; url: string }
}

/** An enrolled site. Only its top-level pages are interactive. The driver
 * does not expose credentialed pages as observations or accept agent actions
 * on them. A site without `login` has nothing to sign in to: a run opens on
 * its first page. A page may hold `*` for one path segment of its own:
 * `/orders/*` is each order's page. One ending in `?*` opens with any query. */
export type Site = {
  origin: string
  dependencies?: readonly string[]
  pages: readonly string[]
  /** The requests that change something, `METHOD https://host/path` with `*`
   * for one path segment, sent with any query. A site with none is only read,
   * but for its sign-in. */
  writes?: readonly string[]
  /** The origins a page may show in a frame, such as a captcha's. */
  frames?: readonly string[]
  /** Addresses the site sends a person back to, such as an OAuth client's
   * callback. The browser never opens one: the run answers its full address. */
  returns?: readonly string[]
  login?: Login
  challenge?: {
    path: string
    submit: string
    /** A visible prompt when verification shares another step’s address. */
    marker?: string
    /** The field an emailed or texted code is typed in, and the button that
     * sends it; a one-time-code input and Enter where none is named. */
    field?: string
    button?: string
  }
  signedIn: {
    path: string
    marker: string
    /** The session cookies a sign-in keeps; `*` keeps every secure one the
     * site set for its own host or a parent domain of it. */
    cookies: readonly string[]
    storage?: readonly string[]
  }
}

/** A site with a sign-in form to fill. */
export type SignInSite = Site & { login: Login }

export type Credential = { username: string; password: string }

export type Cookie = {
  name: string
  value: string
  path: string
  expires: number
  secure: true
  httpOnly: boolean
  sameSite?: 'Strict' | 'Lax' | 'None'
}

/** Whether a site keeps a cookie of this name across a sign-in. */
export let keeps = (
  site: Site,
  cookie: { name: string; httpOnly: boolean },
): boolean =>
  site.signedIn.cookies.includes('*') ||
  cookie.httpOnly && site.signedIn.cookies.includes(cookie.name)

/** Whether a cookie set for `domain` belongs to the site: its own host, or
 * for a site keeping every cookie, a parent domain of it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let site = { origin: 'https://www.shop.example', pages: ['/'],
 *   signedIn: { path: '/', marker: 'nav', cookies: ['*'] } }
 * assertEquals(
 *   ['www.shop.example', '.shop.example', '.example', 'evil.example']
 *     .map((d) => hostCookie(site, d)),
 *   [true, true, false, false],
 * )
 * ``` */
export let hostCookie = (site: Site, domain: string): boolean => {
  let host = new URL(site.origin).hostname
  if (domain == host) return true
  if (!site.signedIn.cookies.includes('*') || !domain.startsWith('.')) {
    return false
  }
  let parent = domain.slice(1)
  return parent.includes('.') && host.endsWith('.' + parent)
}

/** Whether a path is one of the site's pages, `*` standing for one segment.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let site = { origin: 'https://shop.example', pages: ['/orders', '/orders/*'],
 *   signedIn: { path: '/', marker: 'nav', cookies: [] } }
 * assertEquals(
 *   ['/orders', '/orders/7', '/orders/7/pdf', '/orders/'].map((p) =>
 *     listed(site, p)
 *   ),
 *   [true, true, false, false],
 * )
 * let consent = { ...site, pages: ['/authorize?*'] }
 * assertEquals(listed(consent, '/authorize?client_id=7'), true)
 * assertEquals(listed(site, '/orders?client_id=7'), false)
 * ``` */
export let listed = (site: Site, path: string): boolean => {
  let query = path.indexOf('?')
  let bare = query < 0 ? path : path.slice(0, query)
  return site.pages.some((page) => {
    let any = page.endsWith(QUERY)
    return (any || query < 0) &&
      segments(any ? page.slice(0, -QUERY.length) : page, bare)
  })
}

/** The path a navigate action may open, or the enrolled paths it can use. */
export let navigationPath = (site: Site, path: string): string => {
  if (listed(site, path) || path == site.signedIn.path) return path
  let pages = [...new Set([...site.pages, site.signedIn.path])]
  throw new BrowserActionError(
    `Navigation refused. This path is outside the site’s enrolled pages. Accepted paths and patterns: ${
      pages.join(', ')
    }.`,
  )
}

let QUERY = '?*'

let segments = (page: string, path: string) => {
  let want = page.split('/'), got = path.split('/')
  return want.length == got.length &&
    want.every((part, i) =>
      part == '*' ? /^[^/]+$/.test(got[i]) : part == got[i]
    )
}

export type SignInState = {
  cookies: Cookie[]
  storage?: Record<string, string>
}

export let allowedHosts = (site: Site): string[] => [
  new URL(site.origin).hostname,
  ...new Set(
    (site.dependencies ?? []).map((origin) => new URL(origin).hostname),
  ),
]

/** Whether a request is one of the site's writes, or the preflight a browser
 * sends before one.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let site = { origin: 'https://shop.example', pages: ['/'],
 *   writes: ['POST https://shop.example/api/orders/*'],
 *   signedIn: { path: '/', marker: 'nav', cookies: [] } }
 * let asks = (method: string, path: string) =>
 *   written(site, 'https://shop.example' + path, method)
 * assertEquals(asks('POST', '/api/orders/7?draft=1'), true)
 * assertEquals(asks('DELETE', '/api/orders/7'), false)
 * assertEquals(asks('POST', '/api/account'), false)
 * ``` */
export let written = (site: Site, url: string, method: string): boolean => {
  let to = URL.parse(url)
  return !!to && !to.username && !to.password &&
    (site.writes ?? []).some((write) => {
      let [verb, address] = write.split(' ')
      let want = new URL(address)
      return (method == verb || method == 'OPTIONS') &&
        to.origin == want.origin && segments(want.pathname, to.pathname)
    })
}

/** Whether an address is one the site returns a person to, whatever its
 * query. */
export let returning = (site: Site, url: string): boolean => {
  let to = URL.parse(url)
  return !!to && !to.username && !to.password &&
    (site.returns ?? []).includes(to.origin + to.pathname)
}

/** The path and query of an address on the site's own origin. The exact HTTPS
 * origin and path matter even with a hostname guardrail. */
export let destination = (site: Site, url: string): string | undefined => {
  try {
    let to = new URL(url)
    if (
      to.protocol == 'https:' && to.origin == site.origin &&
      !to.username && !to.password && !to.hash
    ) return to.pathname + to.search
  } catch {
    return
  }
}

export let requestAllowed = (
  site: Site,
  url: string,
  method: string,
  top: boolean,
  navigation: boolean,
  submitting = false,
): boolean => {
  let path = destination(site, url)
  if (top) {
    if (method == 'POST') {
      return path != null &&
        ((!!site.login && !site.login.endpoint &&
          path == site.login.submit) ||
          path == site.challenge?.submit || written(site, url, method))
    }
    return method == 'GET' && path != null &&
      (listed(site, path) || path == site.login?.path ||
        path == site.challenge?.path || path == site.signedIn.path)
  }
  if (navigation) {
    return method == 'GET' &&
      (site.frames ?? []).includes(URL.parse(url)?.origin ?? '')
  }
  if (written(site, url, method)) return true
  if (submitting) {
    let { endpoint, follow } = site.login ?? {}
    if (url == endpoint && (method == 'POST' || method == 'OPTIONS')) {
      return true
    }
    if (
      url == follow?.url && (method == follow.method || method == 'OPTIONS')
    ) {
      return true
    }
  }
  if (method != 'GET' && method != 'HEAD') return false
  try {
    let target = new URL(url)
    return target.protocol == 'https:' && !target.username &&
      !target.password &&
      (target.origin == site.origin ||
        (site.dependencies ?? []).includes(target.origin))
  } catch {
    return false
  }
}

export let readable = (site: Site, url: string): boolean => {
  let path = destination(site, url)
  // A sign-in page stays private whatever its query.
  let bare = path?.split('?')[0]
  return path != null &&
    (listed(site, path) || path == site.signedIn.path) &&
    bare != site.login?.path && bare != site.challenge?.path
}

/** Why a site given as data cannot be enrolled. */
export class SiteRefused extends Error {}

let record = (v: unknown, at: string): Record<string, unknown> => {
  if (!v || typeof v != 'object' || Array.isArray(v)) {
    throw new SiteRefused(`${at} is an object`)
  }
  return v as Record<string, unknown>
}
let said = (v: unknown, at: string, most = 512): string => {
  if (typeof v != 'string' || !v.trim() || v.length > most) {
    throw new SiteRefused(`${at} is a string of up to ${most} characters`)
  }
  return v
}
let maybe = <T>(v: unknown, read: (v: unknown) => T): T | undefined =>
  v == null ? undefined : read(v)
let path = (v: unknown, at: string): string => {
  let p = said(v, at, 256)
  if (!/^\/[^?#\s]*$/.test(p)) {
    throw new SiteRefused(`${at} is a path beginning with /, not ${p}`)
  }
  return p
}
let page = (v: unknown, at: string): string => {
  let p = said(v, at, 256)
  return p.endsWith(QUERY)
    ? path(p.slice(0, -QUERY.length), at) + QUERY
    : path(p, at)
}
let address = (v: unknown, at: string): string => {
  let u = endpoint(v, at), to = new URL(u)
  if (to.username || to.password || /[?#]/.test(u)) {
    throw new SiteRefused(`${at} has no sign-in, query or fragment`)
  }
  return to.origin + to.pathname
}
let write = (v: unknown, at: string): string => {
  let [method, to, ...more] = said(v, at).trim().split(/\s+/)
  if (!/^(POST|PUT|PATCH|DELETE)$/.test(method) || !to || more.length) {
    throw new SiteRefused(
      `${at} is POST, PUT, PATCH or DELETE and an https address, such as ` +
        'POST https://www.example.com/api/orders/*',
    )
  }
  return `${method} ${address(to, at)}`
}
let origin = (v: unknown, at: string): string => {
  let o = said(v, at, 256)
  if (!URL.canParse(o) || new URL(o).origin != o || !o.startsWith('https:')) {
    throw new SiteRefused(
      `${at} is an https origin such as https://www.example.com, not ${o}`,
    )
  }
  return o
}
let list = <T>(
  v: unknown,
  at: string,
  read: (v: unknown, at: string) => T,
  most = 50,
) => {
  if (!Array.isArray(v) || v.length > most) {
    throw new SiteRefused(`${at} is a list of up to ${most}`)
  }
  return v.map((item, i) => read(item, `${at}[${i}]`))
}

/** A site given as data, such as a person enrolls for a site they sign in to,
 * read into the shape the driver follows: every path a path, every origin an
 * https origin, every selector a string. Its own policy is what this checks;
 * the hosts a credential may go to are the caller's to compare. A site without
 * `login` may leave out `signedIn` too.
 *
 * ```ts
 * import { assertEquals, assertThrows } from '@std/assert'
 * let shop = {
 *   origin: 'https://shop.example',
 *   pages: ['/orders', '/orders/*'],
 *   login: { path: '/login', form: 'form', submit: '/login',
 *     username: '#email', password: '#password', button: 'button' },
 *   signedIn: { path: '/orders', marker: 'nav', cookies: ['*'] },
 * }
 * assertEquals(siteOf(shop).pages, ['/orders', '/orders/*'])
 * assertThrows(() => siteOf({ ...shop, origin: 'http://shop.example' }))
 * let { origin, pages } = shop
 * assertEquals(siteOf({ origin, pages }).signedIn.path, '/orders')
 * assertThrows(() => siteOf({ ...shop, signedIn: undefined }))
 * ``` */
export let siteOf = (data: unknown): Site => {
  let d = record(data, 'site')
  let login = maybe(d.login, (v) => {
    let l = record(v, 'login')
    let follow = maybe(l.follow, (v) => {
      let f = record(v, 'login.follow')
      let method = f.method == 'POST' || f.method == 'PATCH'
        ? f.method as 'POST' | 'PATCH'
        : undefined
      if (!method) {
        throw new SiteRefused('login.follow.method is POST or PATCH')
      }
      return { method, url: endpoint(f.url, 'login.follow.url') }
    })
    return {
      path: path(l.path, 'login.path'),
      form: said(l.form, 'login.form'),
      submit: path(l.submit, 'login.submit'),
      username: said(l.username, 'login.username'),
      password: said(l.password, 'login.password'),
      button: said(l.button, 'login.button'),
      ...l.endpoint == null
        ? {}
        : { endpoint: endpoint(l.endpoint, 'login.endpoint') },
      ...follow ? { follow } : {},
    } satisfies Login
  })
  let challenge = maybe(d.challenge, (v) => {
    let c = record(v, 'challenge')
    let optional = (k: 'marker' | 'field' | 'button') =>
      c[k] == null ? {} : { [k]: said(c[k], `challenge.${k}`) }
    return {
      path: path(c.path, 'challenge.path'),
      submit: path(c.submit, 'challenge.submit'),
      ...optional('marker'),
      ...optional('field'),
      ...optional('button'),
    }
  })
  let pages = list(d.pages, 'pages', page)
  if (!pages.length) throw new SiteRefused('pages names at least one page')
  // With nothing to sign in to, a run is ready wherever it opens.
  let s = d.signedIn == null && !login
    ? { path: pages[0].replace(/\?\*$/, ''), marker: 'body', cookies: [] }
    : record(d.signedIn, 'signedIn')
  let own = origin(d.origin, 'origin')
  let dependencies = maybe(
    d.dependencies,
    (v) => list(v, 'dependencies', origin, 20),
  )
  let writes = maybe(d.writes, (v) => list(v, 'writes', write))
  let frames = maybe(d.frames, (v) => list(v, 'frames', origin, 10))
  let returns = maybe(d.returns, (v) => list(v, 'returns', address, 10))
  let reached = [own, ...dependencies ?? []]
  let beyond = [
    ...(writes ?? []).map((w) => new URL(w.split(' ')[1]).origin),
    ...frames ?? [],
  ].find((o) => !reached.includes(o))
  if (beyond) {
    throw new SiteRefused(
      `writes and frames stay on the site's origin and dependencies, and ${beyond} is neither`,
    )
  }
  return {
    origin: own,
    ...dependencies ? { dependencies } : {},
    pages,
    ...writes ? { writes } : {},
    ...frames ? { frames } : {},
    ...returns ? { returns } : {},
    ...login ? { login } : {},
    ...challenge ? { challenge } : {},
    signedIn: {
      path: path(s.path, 'signedIn.path'),
      marker: said(s.marker, 'signedIn.marker'),
      cookies: list(s.cookies, 'signedIn.cookies', (v, at) => said(v, at, 128)),
      ...s.storage == null ? {} : {
        storage: list(
          s.storage,
          'signedIn.storage',
          (v, at) => said(v, at, 128),
        ),
      },
    },
  }
}

let endpoint = (v: unknown, at: string): string => {
  let u = said(v, at, 512)
  if (!URL.canParse(u) || new URL(u).protocol != 'https:') {
    throw new SiteRefused(`${at} is an https address`)
  }
  return u
}

/** The hosts a site's sign-in sends the credential to: its own and its
 * sign-in endpoints'. The other hosts its pages load from are its
 * dependencies, which the driver never types a credential into. */
export let credentialHosts = (site: Site): string[] => [
  ...new Set([
    new URL(site.origin).hostname,
    ...[site.login?.endpoint, site.login?.follow?.url].flatMap((u) =>
      u ? [new URL(u).hostname] : []
    ),
  ]),
]
