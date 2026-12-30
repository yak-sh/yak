/**
 * `@yaks/serving/ladder` — what an address under a space answers, decided
 * rung by rung (D-34197), the first rung that answers winning. Its host does
 * the reading: the directory's view of the address, the moves a rename left
 * behind, a cache that already keeps the page. The ladder only says which
 * answer that reading makes, and the host makes it.
 *
 * For a request to `<space>.yaks.app<path>`, which is also every request a
 * custom domain carries, whether it names the space or one app mounted at its
 * root (@yaks/platform/routes `aim`):
 *
 *  1. Platform paths are the kernel's and no app routes them: `/.well-known/`
 *     on a hostname of ours (./routes.ts `platform`, decided before this), an
 *     app's `/<app>/api/…` store doors, and the directory's own space, which
 *     nothing is served at to anyone.
 *  2. An app's slug owns the first path segment: `/<app>/…` is that app, its
 *     own worker first where it has one and its files behind it, whatever the
 *     home app has at the same address. A former slug is sent on, but a
 *     socket at one is the app's, since no browser follows its redirect.
 *  3. The home app answers every path no app claims, at the bare hostname,
 *     asked exactly the way rung 2 asks an app.
 *  4. The space's index is `/`'s last word, where the space has no home app
 *     or the home app has nothing there, so a space that exists is a door and
 *     not a 404. `/robots.txt`, `/sitemap.xml` and `/favicon.ico` fall back the same way,
 *     so a space's own files can describe what is discoverable on its host.
 *  5. Every other path is a missing page: a 404 where the space has no home
 *     app, and where it has one, the home app's own answer.
 *
 * Rungs 3 and 5 are one call. That is what makes the home app the space's
 * router: a worker that sees every path no other app claims, and answers 404
 * to pass, leaving the rest to its files.
 *
 * `rung` is where an address stops. Inside an app, `door` is which of its
 * doors a request goes to for whoever is asking, `behind` what answers its
 * page once its own worker was asked, and `indexes` whether that answer gives
 * way to rung 4.
 *
 * ```ts
 * import { rung } from '@yaks/serving/ladder'
 * import { assertEquals } from '@std/assert'
 * let menu = { slug: 'menu', home: false, trashed: null }
 * let space = { slug: 'ada', trashed: null }
 * let step = await rung(
 *   { host: 'ada.yaks.app', method: 'GET', pathname: '/menu/soup', search: '' },
 *   {
 *     kept: async () => null,
 *     page: async () => ({ space, app: menu, home: null }),
 *     formerly: async () => null,
 *     former: async () => null,
 *   },
 * )
 * assertEquals(step.to == 'app' && [step.path, step.bare], ['/soup', '/menu/'])
 * ```
 *
 * @module
 */
import { type Level, type Mode, mode, reads } from '@yaks/member'
import { appReads } from '@yaks/member/app-authority'
import { SITEMAP } from './files.ts'
import { decoded } from '@yaks/platform/file-rules'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { PLATFORM_STORE, RESERVED } from '@yaks/platform/names'
import { MEMBER } from '@yaks/tracker/refused'
import { SEEN } from '@yaks/visits/arrival'
import {
  MANAGE,
  movedFor,
  OURS,
  route,
  SIGNIN_PAGE,
  SPACE_MANIFEST,
  spaced,
} from '@yaks/platform/routes'

/** A space as the ladder reads it. */
export type Spaced = { slug: string; trashed?: unknown }
/** An app as the ladder reads it: whether it is its space's front page. */
export type Apped = {
  slug: string
  home: boolean
  store?: string | null
  trashed?: unknown
}

/** What the directory says of an address: the space its hostname names, the
 * app its first segment names, and the space's front page. */
export type Reading = {
  space: Spaced | null
  app: Apped | null
  home: Apped | null
}

/** What the ladder asks its host to read, each only on the rung that needs
 * it. */
export type Looks<R extends Reading> = {
  /** the page a cache already keeps for this address, for anyone */
  kept: () => Promise<Response | null>
  /** the directory's reading of the space and of the app, if a segment named
   * one */
  page: (space: string, app: string | null, path: string) => Promise<R>
  /** the same reading as nobody is given it, where a host keeps one apart
   * from who is asking, for a forward that is the same for everyone */
  anyone?: (space: string, app: string | null, path: string) => Promise<R>
  /** the space that answered at this name before a rename moved it */
  formerly: (space: string) => Promise<{ slug: string } | null>
  /** the app of `space` that answered at this slug before a rename moved it */
  former: (space: Space<R>, app: string) => Promise<{ slug: string } | null>
  transferred?: (
    space: Space<R>,
    app: string,
  ) => Promise<{ space: string; slug: string } | null>
}

/** A request as the ladder reads it. `mount` is the root a custom domain
 * mounts its app at (./routes.ts `MOUNT`); `socket` where it is a WebSocket
 * handshake, which no browser follows a redirect for. */
export type Asked = {
  host: string
  method: string
  pathname: string
  search: string
  mount?: string | null
  socket?: boolean
}

type Space<R extends Reading> = NonNullable<R['space']>
type App<R extends Reading> = NonNullable<R['app']>
// A rung reached once the space is read: the space answering, and the whole
// reading its host asked for.
type At<R extends Reading> = { space: Space<R>; read: R }

/** Where an address stops. */
export type Rung<R extends Reading> =
  /** a person's spaces and account, at the apex (./routes.ts `managed`,
   * `spaced`) */
  | { to: 'manage' }
  /** what the cache keeps for it */
  | { to: 'kept'; page: Response }
  /** nothing; `kept` where it is the same nothing for everyone until the
   * space routes anew */
  | ({ to: 'nothing'; kept?: true } & Partial<At<R>>)
  /** sent on, with `status` */
  | ({ to: 'sent'; href: string; status: number } & Partial<At<R>>)
  /** the space is in the trash: its owner is shown how to bring it back */
  | ({ to: 'closed' } & At<R>)
  /** the app is in the trash: its owner is told where it went */
  | ({ to: 'binned'; app: App<R> } & At<R>)
  /** the old builder door, forwarded to the Operator */
  | ({ to: 'build' } & At<R>)
  /** the space's own sign-in page, where no home app has one */
  | ({ to: 'signin' } & At<R>)
  /** what the space's Dashboard installs from, where it is the root */
  | ({ to: 'manifest' } & At<R>)
  /** the space's index, at `/` */
  | ({ to: 'index' } & At<R>)
  /** the platform's crawler files */
  | ({ to: 'robots' } & At<R>)
  | ({ to: 'sitemap' } & At<R>)
  /** the platform's icon, at `/favicon.ico` */
  | ({ to: 'favicon' } & At<R>)
  /** `/<app>` sent to its slash, kept as the app's own pages are */
  | ({ to: 'slash'; href: string; app: App<R> } & At<R>)
  /** the app answers `path` from its own root, mounted for the browser at
   * `bare`; `front` where it is the space's front page */
  | ({
    to: 'app'
    app: App<R>
    path: string
    front: boolean
    bare: string
  } & At<R>)

/** The old builder door: a space's own address, ahead of every app in it
 * (workers/yak router.ts PLATFORM_PATHS `/api/*`), which a page drawn before
 * the New app screen asked the Operator still posts its line to. */
export let BUILD = '/api/build'

/** What the space says, rather than an app of it, at the addresses where it
 * has the last word (rung 4). */
export type Last = 'index' | 'robots' | 'sitemap' | 'favicon'

/** The space's last word at `pathname`, if it has one there. */
/// last('/') -> 'index'
/// last('/robots.txt') -> 'robots'
/// last('/sitemap.xml') -> 'sitemap'
/// last('/favicon.ico') -> 'favicon'
/// last('/about') -> null
export let last = (pathname: string): Last | null =>
  pathname == '/'
    ? 'index'
    : pathname == '/robots.txt'
    ? 'robots'
    : pathname == SITEMAP
    ? 'sitemap'
    : pathname == '/favicon.ico'
    ? 'favicon'
    : null

/** Whether `path`, under an app's root, is the app's @yaks/web page. */
/// webPath('/_web') -> true
/// webPath('/_web/data') -> true
/// webPath('/_webby') -> false
export let webPath = (path: string): boolean =>
  path == '/_web' || path.startsWith('/_web/')

/** Whether `pathname` is a machine door of an app, even where it names no
 * app: what is missing there is answered in the refusals' JSON, never a page.
 * `/api/query` is read as an app called `api`, so the raw pathname is read. */
/// appApi('/api/query') -> true
/// appApi('/menu/api/query') -> true
/// appApi('/menu/_web') -> true
/// appApi('/menu/soup') -> false
export let appApi = (pathname: string): boolean =>
  /^(?:\/[^/]+)?\/(?:api\/|_web(?:\/|$))/.test(pathname)

/** The directory's store is private to the kernel and its graph tools. */
export let kernels = (app?: Pick<Apped, 'store'> | null): boolean =>
  app?.store == PLATFORM_STORE

let reading = (method: string) => method == 'GET' || method == 'HEAD'

// An app's `/api/` doors, at its own path or the front page's.
let dataDoor = (pathname: string) => /^(?:\/[^/]+)?\/api\//.test(pathname)

// An address something has left, answered as the move it was. Permanent, so a
// link someone holds heals itself: 301 for a read, 308 for everything else,
// because a 301 is retried as a GET and a page writing to its old
// `/api/apply` would land on the new one as a read.
let moving = (method: string, href: string) => ({
  to: 'sent' as const,
  href,
  status: reading(method) ? 301 : 308,
})

/** Where `asked` stops, by what `looks` reads. */
export let rung = async <R extends Reading>(
  asked: Asked,
  looks: Looks<R>,
  env: Host = {},
): Promise<Rung<R>> => {
  let { host, pathname } = asked
  let r = route(host, pathname, env)
  if (r.space == null) {
    return pathname == MANAGE || pathname.startsWith(`${MANAGE}/`) ||
        spaced(pathname)
      ? { to: 'manage' }
      : { to: 'nothing' }
  }
  let named = { ...r, space: r.space }
  // A page any visitor could be sent is answered from the cache, with no wait
  // on the directory.
  let kept = await looks.kept()
  if (kept) return { to: 'kept', page: kept }
  // `/<app>` is sent on the same for everyone, to its slash or wherever its
  // name moved, so a forward comes from nobody's reading where the host has
  // one, and waits on no read of who is asking.
  if (r.app && r.path == '' && looks.anyone) {
    let read = await looks.anyone(r.space, r.app, r.path)
    let step = await stop(asked, named, read, looks, env)
    if (step.to == 'slash' || step.to == 'sent') return step
  }
  return stop(
    asked,
    named,
    await looks.page(r.space, r.app, r.path),
    looks,
    env,
  )
}

// Where an address stops, once the directory's reading of it is in.
let stop = async <R extends Reading>(
  asked: Asked,
  r: { space: string; app: string | null; path: string },
  read: R,
  looks: Looks<R>,
  env: Host,
): Promise<Rung<R>> => {
  let { method, pathname, search, mount = null } = asked
  let space = read.space as Space<R> | null
  // Not a space here, but it may be where one used to be: a rename keeps the
  // old name pointing at it, whole path and query, as a renamed app's old
  // path does one level down.
  if (!space) {
    let was = await looks.formerly(r.space)
    if (!was) return { to: 'nothing', kept: true }
    // A page left open at the old name still saves and listens there. No
    // browser follows a socket's redirect, and one on another origin loses the
    // page its answer, so the space answers its data doors where they stand.
    if (asked.socket || dataDoor(pathname)) {
      let there = await looks.page(was.slug, r.app, r.path)
      if (there.space) {
        return stop(asked, { ...r, space: was.slug }, there, looks, env)
      }
    }
    return moving(
      method,
      `https://${spaceHost(env, was.slug)}${pathname}${search}`,
    )
  }
  if (kernels(read.app)) return { to: 'nothing' }
  let at = { space, read }
  // The whole space in the trash: every address of it answers nothing, and
  // its owner the page that brings it back.
  if (space.trashed) {
    return appApi(pathname) ? { to: 'nothing', ...at } : { to: 'closed', ...at }
  }
  // A space with no front page is its own root: its sign-in page and what a
  // phone installs its Dashboard from are the space's.
  if (!mount && (!read.home || kernels(read.home))) {
    if (pathname == SIGNIN_PAGE) return { to: 'signin', ...at }
    if (pathname == SPACE_MANIFEST) return { to: 'manifest', ...at }
  }
  // Where the dashboard was before it moved to the apex: letters still carry
  // these addresses, so each view is sent on to its new one, query and all. A
  // form posted from a page left open since has nothing to land on and is
  // sent to the page instead.
  // An app's own sign-in page is under its mount (./signin-page.ts), so the
  // front page's is here at the root.
  if (
    pathname != SIGNIN_PAGE &&
    (pathname == OURS || pathname.startsWith(`${OURS}/`))
  ) {
    let path = movedFor(MANAGE + pathname.slice(OURS.length), space.slug)
    if (!path) return { to: 'nothing', ...at }
    let to = new URL(path, url(env))
    for (let [k, v] of new URLSearchParams(search)) to.searchParams.append(k, v)
    return {
      to: 'sent',
      href: to.href,
      status: reading(method) ? 301 : 303,
      ...at,
    }
  }
  // The old builder door, before the home app is looked for, since a space
  // with none would be a 404 at every path but `/`.
  if (pathname == BUILD) return { to: 'build', ...at }
  let app = read.app as App<R> | null
  let home = read.home as App<R> | null
  // In the trash: the address is held for it and answers nothing while it
  // waits. Not a 410 and not a redirect: to the web this is an address with
  // nothing at it, which is what a delete has always meant.
  if (app?.trashed) {
    return appApi(pathname)
      ? { to: 'nothing', ...at }
      : { to: 'binned', app, ...at }
  }
  // No app may take a reserved slug (./names.ts `RESERVED`), so none left
  // one or was given away from one, and the directory is not asked where it
  // went. On a domain an app is mounted at, `/api/…` and `/checkout` are that
  // app's own paths, and every store read its worker makes would otherwise
  // wait on two reads that can only answer nothing.
  let moved = r.app != null && !app && !RESERVED.has(r.app)
  if (moved) {
    let was = await looks.former(space, r.app!)
    // A socket cannot follow the move: its browser drops the handshake, and
    // the page left open at the old slug asks again forever. The app answers
    // it where it stands; once, so a move that leads nowhere is still sent.
    if (was && asked.socket) {
      let app = was.slug
      return stop(
        { ...asked, pathname: `/${app}${r.path}`, socket: false },
        { ...r, app },
        await looks.page(r.space, app, r.path),
        looks,
        env,
      )
    }
    if (was) {
      return {
        ...moving(method, `/${was.slug}${r.path || '/'}${search}`),
        ...at,
      }
    }
  }
  if (moved && reading(method)) {
    let given = await looks.transferred?.(space, r.app!)
    if (given) {
      return {
        to: 'sent',
        href: `https://${spaceHost(env, given.space)}/${given.slug}${
          r.path || '/'
        }${search}`,
        status: 302,
        ...at,
      }
    }
  }
  if (!app) {
    // No front page at all, the ordinary state of a space: rung 4 at the bare
    // address and the crawler files, rung 5's 404 anywhere else.
    if (!home || kernels(home)) {
      let word = last(pathname)
      return word ? { to: word, ...at } : { to: 'nothing', kept: true, ...at }
    }
    // `/<x>/api/…` named an app that is not here. That is a wrong address,
    // not one of the front page's own paths: a page asking a store there has
    // to hear a 404, never a page of HTML it cannot parse.
    if (r.app && (r.path.startsWith('/api/') || webPath(r.path))) {
      return { to: 'nothing', ...at }
    }
    return {
      to: 'app',
      app: home,
      path: pathname,
      front: true,
      bare: mount ?? '/',
      ...at,
    }
  }
  // The home app's own `/<app>/` forwards to the bare hostname, so its address
  // is that and nothing else. Temporary, since which app is home is a word the
  // owner moves, and a 301 a browser cached would outlive the move. A custom
  // domain already mounts it at its own root, where the forward would land
  // back on the address that arrived.
  if (!mount && app.home && (r.path == '' || r.path == '/')) {
    return { to: 'sent', href: `/${search}`, status: 302, ...at }
  }
  // `/<app>` itself, sent to its slash, which is how a link is often shared.
  if (r.path == '') {
    return { to: 'slash', href: `${pathname}/${search}`, app, ...at }
  }
  return {
    to: 'app',
    app,
    path: r.path,
    front: app.home,
    bare: mount ?? (app.home ? '/' : `/${app.slug}/`),
    ...at,
  }
}

/** Who is asking, as an app's doors read them: a person or nobody, the level
 * they hold here, and whether that level is a guest's grant on this one app
 * rather than a seat in its space. */
export type Asking = {
  person: string | null
  role: Level | null
  guest?: boolean
  friend?: boolean
}

/** Whether a visitor may see an app's page: `page`, else `sign-in` for
 * nobody, else `nothing` for a person who is nobody here. */
export type Seen = 'page' | 'sign-in' | 'nothing'

// The app's data editor, a person's page, and its script and assets.
let DATA = '/_web/data'
let DATA_SCRIPT = '/_web/data.js'
let DATA_ASSETS = '/_web/assets/'
/** The platform's telemetry door beside each mounted editor. */
export let DATA_TIMING = 'interaction'
let INSPECT = ['/_web/inspect/app.js', '/_web/inspect/styles.css']

/** Which of an app's doors a request inside it goes to. */
export type Door =
  /** refused in the JSON every refusal speaks; `signIn` where signing in
   * would open it, and `says` where it is not the code's own sentence
   * (@yaks/tracker/refused `SAYS`) */
  | {
    to: 'refused'
    status: number
    code: string
    says?: string
    signIn?: true
  }
  /** the data editor, or its script or an asset of its skin by `name`, else
   * the sign-in or the nothing a page would meet */
  | {
    to: 'data'
    part: 'sign-in' | 'nothing' | 'script' | 'editor' | 'interaction'
  }
  | { to: 'data'; part: 'asset'; name: string }
  /** a page of the app saying it ran, from a visitor it may have been served
   * to */
  | { to: 'seen' }
  /** the app's @yaks/web page, or its `asset` */
  | { to: 'web'; asset?: string }
  /** one of the app's store doors, `door` from its `/api` */
  | { to: 'api'; door: string }
  /** the page, as the visitor may see it, once the store says it holds the
   * `form` the page shows */
  | { to: 'page'; seen: Seen; form?: string }

/**
 * Who may open an app's page. Its members, and anyone at all where the app is
 * public; the app's own worker coming back through its grant (`itself`) on any
 * app. A stranger to a private app is sent to sign in and handed back to the
 * page; someone signed in who is nobody there gets the same nothing-here a
 * wrong address gets, whether the app exists being its owner's to tell.
 */
export let seen = (access: Mode, who: Asking, itself = false): Seen =>
  itself || appReads(access, who) ? 'page' : who.person ? 'nothing' : 'sign-in'

/** Which door `path`, from an app's root, goes to for `who`, on an app of
 * `access`; `itself` where the app's own worker is asking, and `worker` where
 * the app runs one. A worker answers ahead of the page's gate (`behind`), so
 * on any app it may serve a page to anyone, and that page's note that it ran
 * is taken from anyone. */
export let door = (
  { path, method, who, access, itself = false, worker = false }: {
    path: string
    method: string
    who: Asking
    access: Mode
    itself?: boolean
    worker?: boolean
  },
): Door => {
  if (webPath(path)) {
    if (method == 'POST' && path == DATA_ASSETS + DATA_TIMING) {
      return { to: 'data', part: 'interaction' }
    }
    if (
      method == 'POST' && path == SEEN &&
      (worker || seen(access, who, itself) == 'page')
    ) {
      return { to: 'seen' }
    }
    if (!reading(method)) {
      return { to: 'refused', status: 405, code: 'method_not_allowed' }
    }
    // The data editor is a person's page, not a machine door: anyone who
    // holds a level on this app opens it, a guest included, and it writes
    // only what the store lets them. Everyone else meets what a page would
    // tell them.
    if (path == DATA || path == DATA_SCRIPT || path.startsWith(DATA_ASSETS)) {
      if (!who.person) return { to: 'data', part: 'sign-in' }
      if ((!who.role && !who.friend) || !appReads(access, who)) {
        return { to: 'data', part: 'nothing' }
      }
      if (path == DATA_SCRIPT) return { to: 'data', part: 'script' }
      return path == DATA
        ? { to: 'data', part: 'editor' }
        : { to: 'data', part: 'asset', name: path.slice(DATA_ASSETS.length) }
    }
    // The @yaks/web page is a member's: a guest of one app holds no seat in
    // the space its page reads.
    if (!who.person) {
      return { to: 'refused', status: 401, code: 'not_a_reader', signIn: true }
    }
    if (!who.role || who.guest || !reads(mode(access), who.role)) {
      return {
        to: 'refused',
        status: 403,
        code: 'not_a_reader',
        says: MEMBER.not_a_reader,
      }
    }
    if (path.startsWith('/_web/web/')) {
      return { to: 'web', asset: path.slice('/_web/web/'.length) }
    }
    if (INSPECT.includes(path)) {
      return { to: 'web', asset: path.slice('/_web/'.length) }
    }
    return { to: 'web' }
  }
  // The `/api/` doors stay the kernel's, always, and keep their own refusals,
  // which speak.
  if (path.startsWith('/api/')) return { to: 'api', door: path.slice(4) }
  let page = seen(access, who, itself)
  let form = /^\/form\/([^/]+)$/.exec(path)
  if (!form) return { to: 'page', seen: page }
  let name = decoded(form[1])
  return name
    ? { to: 'page', seen: page, form: name }
    : { to: 'refused', status: 404, code: 'not_found' }
}

/** What answers an app's page once its own worker was asked: the worker's
 * answer; else the `files`, which the visitor may see, and where they hold
 * nothing the worker's 404, else nothing; else the worker's 404 where the
 * files the visitor may not see hold nothing either (`pass`); else the
 * sign-in or the shut door the visitor meets. `worker` is what the worker
 * said: an `answer`, a 404 (its `pass`), or `none` where it was not asked.
 * `held` says whether the files hold the path, asked only where the worker
 * passed and the files are shut to this visitor.
 *
 * A private app hides its page too, not only its data: its files are part of
 * what its members see. Its own worker is the exception, both ways round. It
 * runs ahead of this gate, so on a private app the worker is the gatekeeper:
 * `access` is one word about the whole store, and a rule finer than that can
 * only live in the app's own code. And a request coming back from it passes
 * the gate (`seen`'s `itself`), so it reads the app's pages where a stranger
 * asking directly is refused. A stranger is sent to sign in for a page the
 * app has, never for one it does not. */
export let behind = async (
  { worker, seen, held }: {
    worker: 'answer' | 'pass' | 'none'
    seen: Seen
    held: () => Promise<boolean>
  },
): Promise<'worker' | 'files' | 'pass' | 'sign-in' | 'shut'> => {
  if (worker == 'answer') return 'worker'
  if (seen == 'page') return 'files'
  if (worker == 'pass' && !await held()) return 'pass'
  return seen == 'sign-in' ? 'sign-in' : 'shut'
}

/** Which of its space's last words a home app's 404 gives way to. */
/// indexes('/', 404) -> 'index'
/// indexes('/robots.txt', 404) -> 'robots'
/// indexes('/about', 404) -> null
/// indexes('/', 200) -> null
export let indexes = (pathname: string, status: number): Last | null =>
  status == 404 ? last(pathname) : null
