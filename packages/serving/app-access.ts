// Which app an address opens, and who may open it: the directory's route, the
// session, grant or page token a request carries, and the standing it gives.
import * as fileRules from '@yaks/platform/file-rules'
import * as fence from './files.ts'
import { agentPage } from './agent-page.ts'
import {
  apiAllowed,
  apiAsk,
  formPath,
  redirect,
  waiting,
} from './api-answers.ts'
import { reporting } from './app-file.ts'
import {
  dataAtEdge,
  fixed,
  recordsUse,
  uploaded,
  versionedIcon,
} from './kept.ts'
import { appApi, type Rung, rung } from './ladder.ts'
import { type PageCache } from './page-cache.ts'
import { appSignIn } from './page-corner.ts'
import { lasting, type Paged, paging, type Reaches } from './page-token.ts'
import { type Region } from './regional-route.ts'
import { type StoreApi } from './store-api.ts'
import { browsersOf } from '@yaks/identity/attribution'
import {
  anonymousPage,
  anonymousRead,
  possiblePerson,
  sessionCookie,
} from '@yaks/identity/browser-cookie'
import { edits, mode, reads } from '@yaks/member'
import { appReads, appStanding } from '@yaks/member/app-authority'
import {
  passCookie,
  passesAfter,
  passesHeld,
  passesIn,
  passOpening,
  passRows,
  passToken,
  working,
} from '@yaks/member/pass-links'
import { passesWrite } from '@yaks/member/passes'
import { nobody, type ServiceAuthority, type Who } from '@yaks/platform/caller'
import { type Directory } from '@yaks/platform/directory-client'
import { type App, type Role, type Space } from '@yaks/platform/directory-types'
import { type Host } from '@yaks/platform/host'
import { bearerOf, sandboxed, tokenOf, walled } from '@yaks/platform/installs'
import { storeName } from '@yaks/platform/names'
import { bearing, hostOf, MOUNT } from '@yaks/platform/routes'
import { opens } from '@yaks/store/attached'
import { writeOwnerRefusal } from '@yaks/store/write-owner'
import { json } from '@yaks/tracker/refused'
import { ownOf, releaseFor } from '@yaks/visits/visit-serving'
import {
  due,
  onSample,
  revisited,
  used,
  visitable,
  type Visiting,
  visiting,
  visitOf,
} from '@yaks/visits/visits'
import { background, invocationKey } from '@yaks/workerd/defects'
import { type Limiter, tooMany } from '@yaks/workerd/rate'
import { type Clock } from '@yaks/workerd/timing'

/** What the directory says of an address, as routing reads it. */
export type Page = Awaited<ReturnType<Directory['page']>>

/** An address that stops at an app. */
export type AppRoute = Extract<Rung<Page>, { to: 'app' }>

/** Whoever a machine's bearer names. */
export type Asker = {
  person: string
  space?: string | null
  spaceEid?: string | null
  until?: number
  instrument?: string
}

/** The person a request's cookie names, and its bearer's at an `/api/` door. */
export type Identity = {
  cookied: string | null
  authenticated: { who: Asker | null } | null
  person: string | null
}

/** Where a request stops, and the directory it was routed by. */
export type Route = {
  step: Promise<Rung<Page>>
  identity: () => Promise<Identity>
  url: URL
  dir: Directory
}

/** The stranger a worker's grant carries, on an app's sample. */
export type Visitor = { via: string; person: string | null; arrived?: string }

/** Who is let at an app, and the app, path and address they are served. */
export type Access = {
  req: Request
  url: URL
  path: string
  app: App
  who: Who
  itself: Who | null
  opened: Paged | null
  at: string
  visit: Visiting | null
  minted: string
  appHandle: string
  sampleVisitor: Visitor | null
}

/** The deployment an app is opened in. */
export type AccessEnv = Host & {
  SESSION_SECRET?: string
  API_RATE?: Limiter
}

type Seat = (person: string) => Promise<Role | null>
type Ledger = Parameters<typeof ownOf>[0]

/** What only the host opening an app can read: its directory, its sessions,
 * the grants its workers and agents hold, and its pages of refusal. */
export type AccessHost<E> = {
  /** The directory: `region` where a copy near the reader may answer,
   * `copyFirst` where the serving copy is asked before the directory. */
  directory: (env: E, read: {
    public: boolean
    copyFirst: boolean
    used?: () => void
    region?: Region
  }) => Directory
  sessionPerson: (req: Request, env: E) => Promise<string | null>
  sessionReading: (req: Request, env: E, dir: Directory) => Promise<unknown>
  whoIs: (
    req: Request,
    env: E,
    roleOf: Seat,
    space: string,
    dir?: Directory,
  ) => Promise<Who>
  /** Whether this request is the browser's first, its seal just made. */
  newcomer: (req: Request, via: string) => boolean
  asking: (env: E, req: Request) => Promise<{ who: Asker | null }>
  paged: (
    sealed: string,
    env: E,
    store: string,
    reaches?: Reaches,
  ) => Promise<Paged | null>
  /** Whether an app is attached to this one's store. */
  reaches: (env: E, app: App) => Reaches
  agentBearer: (req: Request) => string | null
  agentCaller: (
    env: E,
    req: Request,
    path: string,
    app: App,
    dir: Directory,
    seat: Seat,
  ) => Promise<Who | Response | null>
  agentDenied: (
    env: E,
    app: App,
    who: Who,
    format: NonNullable<ReturnType<typeof agentPage>>,
  ) => Response
  itsApp: (who: Who | null, app: App) => boolean
  granted: (
    req: Request,
    secret: string | undefined,
    store: string,
    policy?: number,
    seat?: Seat,
  ) => Promise<Who | null>
  grantedStore: (
    req: Request,
    secret: string | undefined,
  ) => Promise<{ store: string; visitor: Visitor | null } | null>
  verifyService: (
    env: E,
    dir: Directory,
    service: ServiceAuthority,
  ) => Promise<boolean>
  appRoleStanding: (
    env: E,
    space: Space,
    app: App,
    seat: Role | null | undefined,
    names: string[] | undefined,
  ) => Promise<ReturnType<typeof appStanding>>
  joinable: (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    who: Who,
  ) => Promise<Role | null>
  /** The visits every store of the host is told of. */
  ledgerOf: (env: E) => Ledger
  urlOf: (space: Space, app: App, env: E) => string
  /** Notes that somebody used an app. */
  used: (env: E, who: Who, app: string) => void
  nothingHere: (env: E) => Response
  passEnded: (env: E) => Response
} & Pick<StoreApi<E>, 'appRows' | 'queryStore'>

/** Routing and access, as {@link appAccesses} answers them. */
export type AppAccess<E> = {
  routeApp: (
    req: Request,
    env: E,
    c: Clock,
    edge: boolean,
    copied: () => void,
    visitor: Request,
    view?: Directory,
    kept?: PageCache<E>['asked'],
    region?: Region,
  ) => Route
  appAccess: (
    req: Request,
    env: E,
    c: Clock,
    dir: Directory,
    visitor: Request,
    step: AppRoute,
    identity: Identity,
    beforeGuest?: (
      req: Request,
      path: string,
      who: Who,
      paper: ReturnType<typeof tokenOf>,
    ) => Promise<Response | null>,
  ) => Promise<Access | Response>
  queryAnswer: (
    env: E,
    dir: Directory,
    c: Clock,
    step: AppRoute,
    access: Access,
    visitor: Request,
  ) => Promise<Response>
}

export let visitReads: Parameters<typeof releaseFor>[2] = {
  scope: invocationKey,
  hold: background,
}

// A release check (public/release.js, `/api/release`) reads which release is
// out and uses no instrument, so it hands none out: the home app's is asked
// at the apex (apex.ts), where a cookie would make every visitor one Site no
// longer treats as a stranger (@yaks/serving/kept `stranger`).
export let checking = (path: string): boolean =>
  /^(?:\/[^/]+)?\/api\/release$/.test(path)

// Site reads the same public projection as the query Worker. No visitor's
// instrument, credentials or personal copy reaches the fill. Site's key
// preserves the page version used for a query's vocabulary.
export let publicData = (app: App, req: Request, path: string): boolean =>
  mode(app.access) == 'public' && !sandboxed(app) && !!app.version &&
  dataAtEdge(req, path)

export let seatOn = (
  dir: Pick<Directory, 'role'>,
  { space, read }: { space: Space; read: AppRoute['read'] },
  person: string | null,
): (p: string) => Promise<Role | null> =>
(p: string) =>
  p == person && read.role !== undefined
    ? Promise.resolve(read.role)
    : dir.role(space, p)

export let browserClaims = (
  route: AppRoute['read'],
  person: string | null,
  who: Who,
): string[] | undefined =>
  who.person && who.person == person ? route.browsers : undefined

/** Routing to an app and who may open it, by what `host` reads. */
export let appAccesses = <E extends AccessEnv>(
  host: AccessHost<E>,
): AppAccess<E> => {
  let routeApp = (
    req: Request,
    env: E,
    c: Clock,
    edge: boolean,
    copied: () => void,
    visitor: Request,
    view?: Directory,
    kept?: PageCache<E>['asked'],
    region?: Region,
  ): Route => {
    let url = new URL(req.url)
    let upload = uploaded(url.pathname)
    let publicDataRead = dataAtEdge(req, url.pathname)
    let nearby = region && edge && anonymousPage(req) &&
        !req.headers.has(MOUNT) && !fixed(url.pathname) && !upload
      ? region
      : undefined
    let dir = view ?? host.directory(env, {
      public: edge,
      // A versioned icon is read as a release asset is: a roster draws one per
      // app, and each read the space from the platform store, which queued
      // every space's reads behind it (T-8340, bug 52444713).
      copyFirst: edge &&
        (fixed(url.pathname) || upload || publicDataRead || versionedIcon(url)),
      used: copied,
      region: nearby,
    })
    // The person the cookie names, and a machine's bearer at an `/api/` door,
    // read once, when a hostname names a space. Site's request carries a cookie
    // only at a session's own key (@yaks/serving/kept `visitor`), where it
    // serves the person their own copy of a stranger's page.
    let ids: ReturnType<typeof identify> | undefined
    let identify = () =>
      Promise.all([
        host.sessionPerson(req, env),
        !edge && req.headers.has('authorization') && !bearing(req) &&
          !host.agentBearer(req) &&
          url.pathname.includes('/api/')
          ? host.asking(env, req)
          : null,
      ]).then(([cookied, authenticated]) => ({
        cookied,
        authenticated,
        person: authenticated?.who?.person ?? cookied,
      }))
    let identity = () => ids ??= identify()
    let reading = req.method == 'GET' || req.method == 'HEAD'
    // The directory as a read that names nobody asks it: the serving copy
    // first, the directory only where the copy cannot answer. One that names
    // nobody at all stands on the copy's kept row through a directory pause.
    let strangers = (anonymous: boolean) =>
      host.directory(env, { copyFirst: true, public: anonymous })
    let step = rung({
      host: hostOf(req, env),
      method: req.method,
      pathname: url.pathname,
      search: url.search,
      mount: req.headers.get(MOUNT),
      socket: req.headers.get('upgrade') == 'websocket',
    }, {
      kept: async () => {
        if (edge || !kept) return null
        let { cookied } = await identity()
        let session = cookied && sessionCookie(req, env)
        return await kept(visitor, env, c, session || null)
      },
      // The space, the app at the address, the front page and the seat of the
      // person the cookie names, in one read of the directory: every rung asks
      // one of them, and asking each in turn was a round trip apiece.
      // A gateway read that names nobody, an upload, or a recursive address
      // seen at Site asks the serving copy first. A crawler can request many
      // distinct URLs that need the same routing line just to return a 404.
      // The copy answers only while it holds its
      // revision current and no write's fence is up (directory-copy.ts
      // `signedDirectory`), so the directory is asked once for them all. Site's
      // fill keeps its own reading, which says what it kept from a copy.
      page: async (space, app, path) => {
        let { person } = await identity()
        let recursive = edge && anonymousRead(req) && fence.loopedFromRoot(path)
        let route = reading && (upload || !person && (!edge || recursive))
          ? strangers(!person)
          : dir
        // Public data and addressed uploads use the same directory question at
        // Site and the gateway. Only a page render needs its release view.
        let views = edge && !upload && !publicDataRead &&
          fileRules.page(url.pathname)
        let data = !edge && appApi(url.pathname) &&
          (path.startsWith('/api/') || url.pathname.startsWith('/api/'))
        let remember = data && !checking(url.pathname) &&
          !url.pathname.endsWith('/api/ws') && !bearing(req) &&
          !req.headers.has('authorization') && !req.headers.has('upgrade')
        let candidate = (page: Awaited<ReturnType<Directory['page']>>) =>
          path.startsWith('/api/') ? page.app : !page.app ? page.home : null
        let read = c.time(
          'route',
          () =>
            route.page(
              space,
              app,
              person,
              false,
              app && !req.headers.has(MOUNT) &&
                (url.pathname == '/robots.txt' ||
                  url.pathname == '/sitemap.xml')
                ? 'live'
                : undefined,
              views,
              remember
                ? (page) => {
                  let app = candidate(page)
                  if (
                    !page.space || page.space.trashed || !app || app.trashed ||
                    app.access == 'friends' || sandboxed(app)
                  ) return false
                  let { role } = appStanding(
                    page.role,
                    page.grants?.get(app.eid),
                  )
                  return (reading ? reads : edits)(mode(app.access), role)
                }
                : undefined,
            ),
          (page) =>
            data && (path.startsWith('/api/') || !page.app)
              ? page.remembered
                ? '"memory"'
                : remember
                ? '"directory"'
                : '"fresh"'
              : null,
        )
        let credential = host.sessionReading(req, env, dir)
        return (await Promise.all([read, credential]))[0]
      },
      // A signed-in person's own reading waits on the directory itself; what
      // anyone is sent on by is read as a stranger's is, copy first.
      anyone: !edge && reading && possiblePerson(req)
        ? (space, app) =>
          c.time('forward', () => strangers(false).page(space, app))
        : undefined,
      formerly: (space) => c.time('moved', () => dir.formerly(space)),
      former: (space, app) => dir.former(space, app),
      transferred: async (space, slug) => {
        let at = await dir.transferredApp(space, slug)
        return at ? { space: at.space.slug, slug: at.app.slug } : null
      },
    }, env)
    return { step, identity, url, dir }
  }

  // Who a sandboxed app's request is (installed.ts). Its page token, from the
  // path or a bearer, names the person, and their role is read live — the token
  // carries none. Without one, the app's `/api/` hears nobody, whatever cookie
  // came: only its page load reads the cookie, and that is what mints the token.
  let presented = async (
    req: Request,
    env: E,
    roleOf: (person: string) => Promise<Role | null>,
    space: Space,
    store: string,
    token: string | undefined,
    path: string,
    dir?: Directory,
    reaches?: Reaches,
  ): Promise<Who> => {
    let sent = token ?? bearerOf(req)
    if (!sent) {
      return path.startsWith('/api/')
        ? nobody
        : host.whoIs(req, env, roleOf, space.eid, dir)
    }
    let p = env.SESSION_SECRET
      ? await host.paged(sent, env, store, reaches)
      : null
    if (p?.attached && !opens(path)) return nobody
    if (!p) return host.whoIs(req, env, roleOf, space.eid, dir)
    if (!p.person) {
      return {
        ...nobody,
        until: p.exp,
        ...(p.via ? { via: p.via } : {}),
      }
    }
    return {
      person: p.person,
      role: await roleOf(p.person),
      until: p.exp,
      ...(p.session ? { session: p.session } : {}),
      ...(p.render ? { render: p.render } : {}),
      ...(p.via ? { via: p.via } : {}),
    }
  }

  let appAccess = async (
    req: Request,
    env: E,
    c: Clock,
    dir: Directory,
    visitor: Request,
    step: AppRoute,
    { person, authenticated }: Identity,
    beforeGuest?: (
      req: Request,
      path: string,
      who: Who,
      paper: ReturnType<typeof tokenOf>,
    ) => Promise<Response | null>,
  ): Promise<Access | Response> => {
    let { app, path, space, bare, read: routing } = step
    let url = new URL(req.url)
    let walls = sandboxed(app)
    let seatOf = seatOn(dir, step, person)
    // A pass's link (@yaks/member/pass-links): the browser keeps the pass for
    // this app beside any it holds, and lands on the page the link names,
    // while the pass works.
    let opening = !walls && env.SESSION_SECRET ? passOpening(path) : null
    if (opening) {
      let secret = env.SESSION_SECRET!
      let [pass] = await passesIn(secret, app.eid, opening.token)
      let rows = pass
        ? await passRows(host.appRows(env, space, app), [pass])
        : []
      if (!working(rows, [pass], Date.now()).length) return host.passEnded(env)
      let held = await passesHeld(req, secret, app.eid)
      let res = redirect(`${bare}${opening.page}${url.search}`, 303)
      res.headers.append(
        'set-cookie',
        passCookie(
          await passToken(secret, app.eid, passesAfter(held, pass)),
          bare,
        ),
      )
      return res
    }
    let paper = tokenOf(path)
    if (paper) {
      let reads = req.method == 'GET' || req.method == 'HEAD'
      if (reads && req.headers.get('sec-fetch-mode') == 'navigate') {
        return redirect(`${bare}${paper.rest.slice(1)}${url.search}`)
      }
      let clean = new URL(url)
      clean.pathname = url.pathname.slice(0, -path.length) + paper.rest
      req = new Request(clean, req)
      url = clean
      path = paper.rest
    }
    let appHandle = storeName(space, app)
    let store = appHandle
    // A page token opens its own sandboxed app, and the API of any app its app
    // is attached to (@yaks/store/attached), sandboxed or not. On an app out of the
    // sandbox, any other token names nothing.
    let reaches = paper || walls ? host.reaches(env, app) : undefined
    let opened = paper && env.SESSION_SECRET
      ? await host.paged(paper.token, env, store, reaches)
      : null
    if (paper && !walls && !opened?.attached) return host.nothingHere(env)
    if (paper && (!opened || (opened.attached && !opens(path)))) {
      return json(401, 'not_a_reader', 'This page token does not open this app')
    }
    // A stranger's visit is served from the sample or from a store of their
    // own, so the worker it ran comes back holding grants for that store and
    // not the app's: it is served as the visit was (visit.ts `revisited`).
    //
    // The sample is every stranger's at once, so nothing writes there. The
    // worker's first write for a stranger on it gives them a store of their
    // own at the apply door, and from then on the worker is served
    // from that store, its reads after the write included.
    let theirs = app
    let grant = bearing(req) && !walls
      ? await host.grantedStore(req, env.SESSION_SECRET)
      : null
    // The store the grant must name: the app's own, or the one it revisits.
    let minted = store
    let sampleVisitor: Visitor | null = null
    let moving = false
    if (
      grant && grant.store != store &&
      revisited(storeName(space, app), app, grant.store)
    ) {
      let release = await releaseFor(dir, app, visitReads)
      app = revisited(storeName(space, app), app, grant.store, release)!
      store = minted = grant.store
      let visitor = onSample(app) ? grant!.visitor : null
      let own = visitor
        ? await visitOf(host.ledgerOf(env), visitor.via, theirs.eid)
        : null
      if (!own) sampleVisitor = visitor
      if (own && !own.adopted) {
        app = revisited(storeName(space, theirs), theirs, own.store, release)!
        store = own.store
        moving = true
      }
    }
    // The app acting as itself (`owning`) has no seat: its standing is its own.
    let itself = await host.granted(
      req,
      env.SESSION_SECRET,
      minted,
      app.policy,
      (p) => p == app!.eid ? Promise.resolve('editor') : seatOf(p),
    )
    if (bearing(req) && !itself) {
      return json(
        401,
        'not_a_reader',
        'This worker grant does not open this app',
      )
    }
    // On the sample the worker reads and writes nothing, as the app no more
    // than as its visitor; in the visitor's own store both are its editors.
    if (itself && onSample(app)) itself.role = 'viewer'
    if (itself && moving) itself.role = 'editor'
    if (itself?.person && !host.itsApp(itself, app)) itself.customer = true
    if (itself?.service) {
      if (
        itself.service.service != app.eid ||
        itself.person != itself.service.person ||
        !await host.verifyService(env, dir, itself.service)
      ) {
        return json(403, 'access', 'This service authority was revoked')
      }
      itself.role = null
    }
    // Machine clients use the same login bearer as the connector. Verify it
    // at the app door too, before the cookie/page-token path, and read the
    // caller's membership live. A narrowed CLI grant never crosses spaces;
    // an invalid credential never falls back to a public read or a cookie.
    let agent = await host.agentCaller(env, req, path, app, dir, seatOf)
    if (agent instanceof Response) return agent
    let bearer: Who | undefined = agent ?? undefined
    // A sandboxed app already accepts its one-app page bearer. Keep that
    // credential on its existing path rather than treating it as a CLI login.
    let pageBearer = walls && env.SESSION_SECRET && bearerOf(req)
      ? await host.paged(bearerOf(req)!, env, store, reaches)
      : null
    if (
      !itself && !bearer && !pageBearer && path.startsWith('/api/') &&
      req.headers.has('authorization')
    ) {
      let { who: caller } = authenticated ?? await host.asking(env, req)
      if (
        !caller ||
        (caller.spaceEid
          ? caller.spaceEid != space.eid
          : caller.space && caller.space != space.slug)
      ) {
        return json(
          401,
          'not_a_reader',
          'Sign in with yak auth yaks.app for this app',
        )
      }
      bearer = {
        person: caller.person,
        role: await seatOf(caller.person),
        until: caller.until,
        ...(caller.instrument ? { via: caller.instrument } : {}),
      }
    }
    let who = itself ?? bearer ??
      await c.time(
        'who',
        () =>
          walls || paper
            ? presented(
              req,
              env,
              seatOf,
              space!,
              store,
              paper?.token,
              path,
              dir,
              reaches,
            )
            : host.whoIs(req, env, seatOf, space!.eid, dir),
      )
    if (path == '/api/apply' && req.method == 'POST') {
      let changed = writeOwnerRefusal(req, who.person)
      if (changed) return changed
    }
    if (person && who.person == person) {
      who = { ...who, skin: routing.skin, sidecar: routing.sidecar }
    }
    if (path.startsWith('/api/') && !host.itsApp(who, app)) {
      if (person && who.person == person) who = { ...who, title: routing.title }
      let browsers = browserClaims(routing, person, who)
      who = browsers
        ? { ...who, browsers }
        : await browsersOf(host.ledgerOf(env), who)
    }
    // And the page's own address for its relative URLs: a sandboxed page's
    // carries a token for whoever loaded it, dying with their cookie.
    let at = paper
      ? `${bare}~${paper.token}/`
      : walls && !path.startsWith('/api/') && env.SESSION_SECRET
      ? `${bare}~${await paging(env.SESSION_SECRET, store, app.eid, {
        person: who.person,
        exp: lasting(who.until),
        via: who.via,
        session: who.session,
        render: who.render,
      })}/`
      : bare
    let earlier = app.access != 'friends' && !agent && !agentPage(req, path)
      ? await beforeGuest?.(req, path, who, paper)
      : null
    if (earlier) return earlier
    // App grants replace the seat on this app. A space owner keeps owner access.
    if (who.person && who.role != 'owner' && !host.itsApp(who, app)) {
      let { grants } = routing
      let names = who.person == person && grants
        ? grants.get(app.eid)
        : await c.time('guest', async () =>
          (await dir.appGrants(app!, who.person!)).map((g) =>
            g.access
          ))
      let standing = await host.appRoleStanding(
        env,
        space,
        app,
        who.role,
        names,
      )
      who = { ...who, ...standing, roles: standing.roles }
    }
    // A browser that holds nothing on the app stands by the passes it holds
    // that work now: a viewer, whose reads the store holds to what they open
    // and writes the store holds to what they name, and whose uploads each pass
    // counts (@yaks/member/pass-links). The app's worker comes back holding the
    // passes of the visitor it answers.
    // Somebody who holds a role keeps to it, and only the worker is told their
    // passes.
    if (
      !bearer && !paper && !walls && env.SESSION_SECRET &&
      (!who.role || !itself && !path.startsWith('/api/'))
    ) {
      let held = itself
        ? itself.passes ?? []
        : await passesHeld(req, env.SESSION_SECRET, app.eid)
      let rows = held.length
        ? await c.time(
          'passes',
          () => passRows(host.appRows(env, space, app), held),
        )
        : []
      let now = Date.now()
      let passes = working(rows, held, now)
      who = { ...who, passes: undefined }
      if (passes.length) {
        who = who.role ? { ...who, holds: passes } : {
          ...who,
          role: 'viewer',
          passes,
          passWrites: passesWrite(rows, now),
        }
      }
    }
    if (app.access == 'friends' && !appReads(app.access, who)) {
      if (who.person && await dir.friendOfOwner(space.eid, who.person)) {
        who = { ...who, friend: true }
      } else {
        let format = agentPage(req, path)
        if (format) return host.agentDenied(env, app, who, format)
        return path.startsWith('/api/')
          ? apiAsk(req, env, dir, space, app, path, who).refuse('not_a_reader')
          : who.person
          ? host.nothingHere(env)
          : redirect(appSignIn(req, env, app), 303)
      }
    }
    // A stranger at a private published app is served the app from its sample,
    // or from a store of their own once they have written (visit.ts, D-134327),
    // unless the owner already let them in: then their way through is the
    // click in the letter, as it was. So too for somebody the app's own rows
    // list (join.ts): theirs is the Join button, not a copy (T-153688). Never the app's own worker coming back,
    // nor a sandboxed app, whose page tokens each open one store, nor the form
    // door: a form is the app's own, shown and filled by anyone (./app-forms.ts), and
    // a sample or a copy holds none of the app's forms.
    let visit: Visiting | null = null
    if (!itself && !walls && visitable(app, who) && !formPath(path, req)) {
      let [own, release, invited] = await c.time('visit', () =>
        Promise.all([
          ownOf(
            host.ledgerOf(env),
            visitor,
            who.via!,
            app!.eid,
            host.newcomer(visitor, who.via!),
          ),
          releaseFor(dir, app!, visitReads),
          who.person
            ? Promise.all([
              waiting(dir, space!, app!, who.person, 'not_a_reader'),
              host.joinable(env, dir, space!, app!, who),
            ]).then(([letter, listed]) => !!letter || !!listed)
            : false,
        ]))
      if (!invited) {
        ;({ app, who, visit } = visiting(
          storeName(space, app),
          app,
          who,
          own,
          release,
        ))
      }
      if (own && due(own.seen)) {
        background(used(host.ledgerOf(env), who.via!, app.eid))
      }
      // Their store is an app of their own now: the page they open is there.
      let mine = visit == 'kept' && req.method == 'GET' &&
          req.headers.get('sec-fetch-mode') == 'navigate'
        ? await dir.appAt(own!.adopted!)
        : null
      if (mine && !mine.app.trashed && !mine.space.trashed) {
        return redirect(
          `${host.urlOf(mine.space, mine.app, env)}${
            path.slice(1)
          }${url.search}`,
          303,
        )
      }
    }
    return {
      req,
      url,
      path,
      app,
      who,
      itself,
      opened,
      at,
      visit,
      minted,
      appHandle,
      sampleVisitor,
    }
  }

  let queryAnswer = async (
    env: E,
    dir: Directory,
    c: Clock,
    { space, app: original }: AppRoute,
    { req, app, path, who, itself, at, opened }: Access,
    visitor: Request,
  ) => {
    let walls = sandboxed(original)
    // The browser still receives its new seal. Its first public read has no
    // standing on that instrument yet, so Store sees the same read as Site.
    let reader = !itself && !opened && app == original && !who.person &&
        who.via && host.newcomer(visitor, who.via) && publicData(app, req, path)
      ? { ...who, via: undefined }
      : who
    let answer = await apiAllowed(req, path, who.person, !!itself, env.API_RATE)
      ? await c.time('api', () =>
        host.queryStore(
          apiAsk(req, env, dir, space, app, '/query', reader),
          dir,
          c,
          !who.appToken && !itself && !opened?.attached && (!walls || !!opened),
        ))
      : tooMany()
    if (answer.ok && !who.administrative && recordsUse(req)) {
      host.used(env, who, app.eid)
    }
    let reported = reporting(answer, req, at, app)
    return walls ? walled(reported) : reported
  }

  return { routeApp, appAccess, queryAnswer }
}
