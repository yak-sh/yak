// An app served at its address: its published files, its worker, its own files
// and the doors under `/api/`, in the order @yaks/serving/ladder gives them.
import type { SpaceHome } from '@yaks/dashboard/space-home'
import { listsAny } from '@yaks/identity/space-name'
import { spaceIcon, spaceManifest } from './space-manifest.ts'
import * as fileRules from '@yaks/platform/file-rules'
import * as files from './file-reads.ts'
import * as fence from './files.ts'
import { agentPage, companion, MARKDOWN_GUIDE } from './agent-page.ts'
import { apiAllowed, apiAsk, redirect, waiting } from './api-answers.ts'
import {
  type AccessEnv,
  type AccessHost,
  type AppAccess,
  type AppRoute,
  browserClaims,
  checking,
  publicData,
  seatOn,
  type Visitor,
} from './app-access.ts'
import { moduleNamed, moduleServed, reporting } from './app-file.ts'
import { iconAsked } from './app-icons.ts'
import {
  type AppPages,
  fromAppGuide,
  mutable,
  type PageEnv,
  pageWithPartials,
  platformFile,
} from './app-pages.ts'
import {
  copyFor,
  declaredOf,
  held,
  pageLinksAt,
  partialsFor,
  releaseAssets,
  sharedFiles,
} from './app-release.ts'
import { warmable } from './app-warm.ts'
import { covered } from './home-router.ts'
import { appPreview, local } from './hosted-page.ts'
import {
  iconPath,
  installFile,
  installVersion,
  isInstallPath,
} from './install-icons.ts'
import { type IconEnv as InstallEnv, installOut } from './installed-icons.ts'
import { SITE_CHECKED } from './kept-page.ts'
import {
  type Alone,
  COPIED,
  fixed,
  keepable,
  loadsAsset,
  moduleAt,
  passed,
  publicRead,
  recordsUse,
  uploaded,
  workerMaxAge,
} from './kept.ts'
import { behind, door, indexes, kernels, last, webPath } from './ladder.ts'
import {
  type CacheHost,
  keep,
  type PageCache,
  seen,
  told,
  unkept,
} from './page-cache.ts'
import { copyPage } from './page-copy.ts'
import {
  aloneOf,
  appSignIn,
  cornerOf,
  seenBadge,
  sidecarOf,
  wearing,
} from './page-corner.ts'
import { included } from './partials.ts'
import { served as publicFile } from './public-files.ts'
import { type Region } from './regional-route.ts'
import { assetRedirect, releaseAsset, releasedAlias } from './release-asset.ts'
import {
  type FirstWrite,
  type StoreApi,
  type StoreApiEnv,
  type StoreApiHost,
} from './store-api.ts'
import { leaves, leaving } from './handover.ts'
import { dataAsset, webAsset, webPage } from './web-page.ts'
import { badged, installStart, paintedManifest, pinnedPage } from './woven.ts'
import { languageAt, LANGUAGES } from '@yaks/copy'
import { FORM } from '@yaks/forms/routes'
import { browserOf, SESSION } from '@yaks/identity/browser-cookie'
import { serves, stamped } from '@yaks/identity/site-data'
import { mode, reads, writes } from '@yaks/member'
import { appReads } from '@yaks/member/app-authority'
import { spaceReferralLink } from '@yaks/member/app-referral'
import { r2RawObjects } from '@yaks/platform/bucket'
import { nobody, type Who } from '@yaks/platform/caller'
import { type Directory } from '@yaks/platform/directory-client'
import { type App, type Role, type Space } from '@yaks/platform/directory-types'
import { url as hostUrl } from '@yaks/platform/host'
import { sandboxed, walled } from '@yaks/platform/installs'
import { APP } from '@yaks/platform/link-preview'
import {
  APP_SIDECAR_FOLD,
  HOME_APP,
  platformSpace,
  storeName,
} from '@yaks/platform/names'
import { readView, type ServingIndex } from '@yaks/platform/release-index'
import {
  ADDRESS,
  APP_WARM,
  appWarmAt,
  bearing,
  chatPath,
  dashboardPath,
  domainOf,
  MANIFEST,
  MOUNT,
  paged as pagePath,
  QUERY_PASS,
  queryPath,
  shownRoot,
  SIGNIN_PAGE,
  signInAppAt,
  signInAt,
} from '@yaks/platform/routes'
import { asset as siteAsset } from '@yaks/platform/site-assets'
import { addressed as pinnedAsset } from '@yaks/platform/versions'
import { KERNEL } from '@yaks/store/meta'
import { goesOn } from '@yaks/store/trash-expiry'
import { MOVED } from '@yaks/sync'
import { json, SAYS } from '@yaks/tracker/refused'
import { pageRan } from '@yaks/visits/page-views'
import { tellBorn, toldStores } from '@yaks/visits/visit-serving'
import { atApp, crowded, type Visit, visitOf } from '@yaks/visits/visits'
import { background, caught, failing } from '@yaks/workerd/defects'
import { type Limiter, source, tooMany, within } from '@yaks/workerd/rate'
import { type Clock, clock, timed } from '@yaks/workerd/timing'

// The runtime's streaming HTML rewriter, the slice this file asks for, so
// `deno check` reads the Worker without @cloudflare/workers-types (env.ts).
type Html = { html: boolean }

type Rewriter = {
  on(
    selector: string,
    handlers: {
      element(el: {
        getAttribute(name: string): string | null
        setAttribute(name: string, value: string): void
        remove(): void
        prepend(s: string, o: Html): void
        before(s: string, o: Html): void
        onEndTag(fn: (end: { before(s: string, o: Html): void }) => void): void
      }): void
    },
  ): Rewriter
  onDocument(
    handlers: { end(end: { append(s: string, o: Html): void }): void },
  ): Rewriter
  transform(res: Response): Response
}

declare let HTMLRewriter: { new (): Rewriter }

/** The deployment an app is served in. */
export type ServingEnv = PageEnv & StoreApiEnv & AccessEnv & InstallEnv & {
  BIRTH_RATE?: Limiter
}

/** A space's listing, as its page is drawn. */
export type Listing = {
  space: string
  title: string
  unlisted: boolean
  apps: {
    eid: string
    slug: string
    title: string
    home: boolean
    access: App['access']
    gallery: string
  }[]
  warm: string[]
  role: Role | null
  person: boolean
  build: string
  signIn: string
}

type Format = NonNullable<ReturnType<typeof agentPage>>

/** What only the host serving an app can do: its own pages, its apps' workers
 * and the doors under `/api/`. */
export type ServingHost<E extends ServingEnv> =
  & AppAccess<E>
  & Pick<
    AccessHost<E>,
    | 'whoIs'
    | 'appRoleStanding'
    | 'ledgerOf'
    | 'urlOf'
    | 'used'
    | 'nothingHere'
  >
  & Pick<AppPages<E>, 'nothingAt' | 'reported' | 'asset' | 'kept'>
  & PageCache<E>
  & Pick<CacheHost<E>, 'wake'>
  & Pick<StoreApi<E>, 'queryStore'>
  & Pick<StoreApiHost<E>, 'store'>
  & {
    /** The directory itself, never a copy of it. */
    fresh: (env: E) => Directory
    /** Everything under an app's `/api/`: `source` is the app and the
     * standing its own doors are asked by. */
    api: (
      req: Request,
      env: E,
      dir: Directory,
      space: Space,
      served: { app: App; who: Who },
      source: { app: App; who: Who },
      path: string,
      c: Clock,
      mount: string,
      friendPage: boolean,
      visitor: Request,
      first?: FirstWrite,
    ) => Promise<Response>
    /** What the app's worker answers, or null where it has none. */
    ran: (
      env: E,
      space: Space,
      app: App,
      req: Request,
      who: Who,
      options?: { browsers?: string[]; shared?: boolean },
    ) => Promise<Response | null>
    /** What the front page's worker answers ahead of the app. */
    ahead: (
      env: E,
      space: Space,
      home: App,
      req: Request,
      who: Who,
    ) => Promise<Response | null>
    warmApp: (env: E, space: Space, app: App) => void
    /** Keeps who wrote to the app through its worker as its customer. */
    usedBy: (env: E, app: App, who: Who) => Promise<void>
    /** A store of a stranger's own, from their first write. */
    born: (
      env: E,
      space: Space,
      app: App,
      via: string,
      person: string | null,
    ) => Promise<Visit>
    /** The tags that give a walled page its storage. */
    storing: (
      env: E,
      space: Space,
      app: App,
      who: Who,
      at: string,
    ) => Promise<string>
    /** Serves a request under a verified browser instrument. */
    browsing: (
      req: Request,
      env: E,
      serve: (req: Request) => Promise<Response>,
      remember?: boolean,
    ) => Promise<Response>
    joinable: (
      env: E,
      dir: Pick<Directory, 'emailAt' | 'phoneAt'>,
      space: Space,
      app: App,
      who: { person: string | null; role: Role | null; guest?: boolean },
    ) => Promise<Role | null>
    isMcp: (path: string) => boolean
    mcp: (
      req: Request,
      env: E,
      space: Space,
      app: App,
      path: string,
      base: string,
    ) => Promise<Response>
    manage: (req: Request, env: E, c: Clock) => Promise<Response>
    build: (
      req: Request,
      env: E,
      space: Space,
      who: Who,
    ) => Promise<Response> | Response
    sidecarFold: (
      req: Request,
      env: E,
      dir: Directory,
      person: string | null,
    ) => Promise<Response>
    appSignInPage: (
      req: Request,
      env: E,
      at: { space: Space; app?: App; mount: string },
    ) => Promise<Response>
    interactions: (req: Request, env: E, app?: string) => Promise<Response>
    /** The app as an agent reads it, or null where `path` is no guide. */
    guide: (req: Request, env: E, path: string, format: Format, at: {
      space: Space
      app: App
      who: Who
      mount: string
      query: () => Promise<Response>
    }) => Promise<Response | null>
    /** The app's data editor. */
    editor: (
      env: E,
      space: Space,
      app: App,
      at: string,
      skin?: string,
    ) => Promise<Response>
    untrashSpace: (
      env: E,
      dir: Directory,
      space: Space,
      who: Who,
    ) => Promise<unknown>
    spaceRobots: (origin: string, listed: boolean) => Promise<string>
    /** What an app's listing says of the gallery. */
    pill: (app: App) => string
    spaceIndex: (at: Listing, env: E) => Response
    /** The Dashboard of a space with no home app, at its own address. */
    spaceHome: (at: SpaceHome, env: E) => Response
    spaceBinned: (
      at: { slug: string; title: string; goes: string | null },
      env: E,
    ) => Response
    binned: (
      at: { space: string; title: string; goes: string | null },
      env: E,
    ) => Response
    invitedTo: (title: string, env: E) => Response
    joinPage: (
      at: { title: string; role: Role; action: string },
      env: E,
    ) => Response
  }

/** Serving an app, as {@link appServing} answers it. */
export type AppServing<E> = {
  fetch: (req: Request, env: E) => Promise<Response>
  query: (req: Request, env: E) => Promise<Response>
  /** The answer a shared cache may keep. */
  edged: (
    req: Request,
    env: E,
    view?: Directory,
    options?: { region?: Region; lang?: string },
  ) => Promise<Response>
  index: (
    req: Request,
    env: E,
    space: Space,
    apps: App[],
    seatOf: (person: string) => Promise<Role | null>,
    dir?: Directory,
  ) => Promise<{ page: Response; alone: Alone | null }>
  closed: (
    req: Request,
    env: E,
    dir: Directory,
    space: Space,
  ) => Promise<Response>
  shut: (
    env: E,
    dir: Pick<Directory, 'invite' | 'emailAt' | 'phoneAt'>,
    space: Space,
    app: App,
    who: { person: string; role: Role | null; guest?: boolean },
    at: string,
  ) => Promise<Response>
}

// The space's own address, listed: every app this person may open, and how
// many they may not. What a stranger must never learn is the name of a
// private app, so the filter is per app and it is `reads` — the same question
// the file door asks before it serves a page (T-33040).
//
// For its owner this is also where a fresh sign-in lands (T-34233), so it
// carries the two things the sign-in card stopped asking — what to call them
// and where their apps live — and the connect instructions, open until an
// agent has ever been let in as them (T-34236).
// A space's apps, the ones in the trash left in (only its owner is shown
// those), and the ones whoever is asking may open. An app before its first
// release answers nothing at its address (@yaks/directory/pages-graph), so only
// those who may write it are shown it.
export let shelf = (
  apps: App[],
  who: Who,
): { here: App[]; all: App[]; mine: App[] } => {
  let here = apps.filter((a) => !kernels(a))
  let all = here.filter((a) =>
    !a.trashed && (writes(who.role) || !!a.version || !!a.publishing?.length)
  )
  let mine = all.filter((a) => appReads(a.access, who))
  return { here, all, mine }
}

// Rung 1½ (D-34197): the home app is the space's router, and `home.first`
// names the paths its worker sees before the app whose slug owns them. Null is
// "the order is unchanged" — no home app, no glob over this path, or a router
// that passed, threw or hung (dispatch.ts `ahead`, which fails open).
//
// The kernel's own paths are never routed, whatever the property holds
// (router.ts PLATFORM_PATHS): `app_set` refuses a glob that names one, and
// this is that same rule again at the door, since the graph tier writes the
// property too and a `/garden/*` an owner wrote in good faith already covers
// `/garden/api/query`.
//
// `home` is the app wearing `home`, globs and all, as routing read it beside
// the addressed app (directory.ts `routing`), and null for the spaces that
// have no front page at all.
// Whether the home app's router asked to see this path first (`home.first`),
// which it never may for a platform path.
let claims = (home: App | null, path: string): home is App =>
  covered(home, path)

export let queryPass = (): Response =>
  new Response(null, { status: 204, headers: { [QUERY_PASS]: '1' } })

/** An app served at its address, with what `host` lends. */
export let appServing = <E extends ServingEnv>(
  host: ServingHost<E>,
): AppServing<E> => {
  /** The page for a signed-in person an app's pages are shut to: that their
   * invitation waits, if the owner let them in, else Join where the app's own
   * rows list them (join.ts), else that nothing is here. `at` is the app's
   * address as served, where its join door is. */
  let shut = async (
    env: E,
    dir: Pick<Directory, 'invite' | 'emailAt' | 'phoneAt'>,
    space: Space,
    app: App,
    who: { person: string; role: Role | null; guest?: boolean },
    at: string,
  ) => {
    if (await waiting(dir, space, app, who.person, 'not_a_reader')) {
      return host.invitedTo(app.title || app.slug, env)
    }
    let role = await host.joinable(env, dir, space, app, who)
    return role
      ? host.joinPage(
        { title: app.title || app.slug, role, action: `${at}api/join` },
        env,
      )
      : host.nothingHere(env)
  }

  // A worker can open its storefront while keeping its files private.
  let storefront = async (
    start: Request,
    env: E,
    space: Space,
    app: App,
    who: Who,
  ) => {
    let page = await host.ran(env, space, app, start, who)
    await page?.body?.cancel()
    return page?.status == 200 &&
      !!page.headers.get('content-type')?.startsWith('text/html')
  }

  // A space's front door at `/`, when no app answers there (rung 4): its apps,
  // as whoever is asking may see them, and to its owner the way to its
  // dashboard. The apps and the asker's seat are the route's own read
  // (directory.ts `page`), so the listing waits on no directory read of its own.
  // A stranger's view can be kept at the edge. A member who may change the
  // space is shown its Dashboard: here where the space's root is its own
  // (`root`, no home app, T-12002), so a home screen keeps it and its apps in
  // one window, else at the apex, yaks.app/<space>.
  let index = async (
    req: Request,
    env: E,
    space: Space,
    apps: App[],
    seatOf: (person: string) => Promise<Role | null>,
    dir?: Directory,
    root = false,
  ): Promise<{ page: Response; alone: Alone | null }> => {
    let who = await host.whoIs(req, env, seatOf, space.eid, dir)
    if (
      who.person && writes(who.role) && !space.trashed &&
      (req.method == 'GET' || req.method == 'HEAD')
    ) {
      return {
        page: root
          ? host.spaceHome({
            space: {
              slug: space.slug,
              title: space.title,
              operator: space.operator,
            },
            icon: spaceIcon(space, env),
            apps: shelf(apps, who).all.map((a) => ({
              eid: a.eid,
              slug: a.slug,
              title: a.title,
              source: a.source,
              generatedIcon: a.generatedIcon,
              installed: !!a.installed,
              visits: a.meter?.visits,
            })),
          }, env)
          : redirect(hostUrl(env, dashboardPath(space.slug))),
        alone: null,
      }
    }
    if (
      who.person && !who.role && apps.some((app) => app.access == 'friends')
    ) {
      who = { ...who, friend: await dir?.friendOfOwner(space.eid, who.person) }
    }
    let { mine } = shelf(apps, who)
    let unlisted = !listsAny(apps)
    let warming = warmable(mine).filter((app) => app.worker !== '')
    if (req.method == 'GET') {
      for (let app of warming) {
        host.warmApp(env, space, app)
      }
    }
    let alone = aloneOf(who)
    let page = host.spaceIndex({
      space: space.slug,
      title: !unlisted || who.role || space.publicName
        ? space.title
        : 'Sign in',
      unlisted,
      // What the pill says about the gallery (@yaks/gallery/gallery-review, T-34476): listed,
      // said to anybody, since it is a public page. Waiting is news for its
      // owner alone, who is sent to the Dashboard.
      apps: mine.map((a) => ({
        eid: a.eid,
        slug: a.slug,
        title: a.title,
        home: a.home,
        access: a.access,
        gallery: host.pill(a),
      })),
      warm: warming.map((app) => appWarmAt(`/${app.slug}`)),
      role: who.role,
      person: !!who.person,
      build: spaceReferralLink('/', space.eid, hostUrl(env)),
      signIn: root
        ? signInAppAt(shownRoot(req, '/'), env, shownRoot(req, '/').href)
        : spaceReferralLink(
          signInAt(req.url, env),
          space.eid,
          hostUrl(env),
        ),
    }, env)
    return { page, alone }
  }

  // The platform's icon, for a browser's request for `/favicon.ico` on a space
  // (ladder `last`): the file every page wears, which a page need not name.
  let platformIcon = (env: E) => redirect(siteAsset(env, 'favicon-32.png'))

  let crawlerFile = async (
    req: Request,
    word: 'robots' | 'sitemap',
    env: E,
    space: Space,
    { home, roster }: Pick<AppRoute['read'], 'home' | 'roster'>,
  ) => {
    let root = shownRoot(req, '/')
    let reply = (body: string, type: string) =>
      new Response(req.method == 'HEAD' ? null : body, {
        headers: { 'content-type': `${type}; charset=utf-8` },
      })
    let visible = shelf(roster ?? [], nobody).mine
    if (word == 'robots') {
      return reply(
        await host.spaceRobots(root.origin, !!visible.length),
        'text/plain',
      )
    }
    // Use the same public releases as the signed-out space directory.
    if (!visible.length) return host.nothingAt(new URL(req.url).pathname, env)
    let urls = visible.flatMap((app) => {
      let href =
        new URL(new URL(host.urlOf(space, app, env)).pathname, root).href
      return app.version ? [href, href + MARKDOWN_GUIDE] : [href]
    })
    if (!home || kernels(home)) urls.unshift(root.href)
    return reply(fence.sitemap(root.origin, urls), 'application/xml')
  }

  // A space in the trash, at any of its addresses (erase.ts, T-34431). Nothing
  // under it serves — not an app, not a file, not a store door — so this stands
  // ahead of every rung of `served` below, and what it answers is what a wrong
  // address answers. Its owner is the exception: they are told where their
  // space went and given the button back, because they are the only person the
  // news belongs to.
  //
  // The restore button lands on a new chat in the space, at the apex: a custom
  // domain of a space that was in the trash a second ago is a hostname that has
  // to warm up again.
  let closed = async (
    req: Request,
    env: E,
    dir: Directory,
    space: Space,
  ): Promise<Response> => {
    let who = await host.whoIs(
      req,
      env,
      (p) => dir.role(space, p),
      space.eid,
      dir,
    )
    if (who.role != 'owner' || !who.person) return host.nothingHere(env)
    if (req.method != 'POST') {
      return host.spaceBinned({
        slug: space.slug,
        title: space.title,
        goes: goesOn(space.trashed),
      }, env)
    }
    let form = await req.formData().catch(() => new FormData())
    if (String(form.get('restore-space') ?? '').trim() == space.slug) {
      await host.untrashSpace(env, dir, space, who)
    }
    return redirect(hostUrl(env, chatPath(space.slug)), 303)
  }

  let firstly = async (
    env: E,
    space: Space,
    home: App | null,
    req: Request,
    who: Who,
    c: Clock,
  ) => {
    if (!claims(home, new URL(req.url).pathname)) return null
    // The app comes back beside the answer because the answer is the HOME app's
    // and the address is another app's: a page view is counted against whoever
    // actually served it (views.ts).
    let page = await c.time(
      'first',
      () => host.ahead(env, space, home, req, who),
    )
    if (page && page.status < 400) host.used(env, who, home.eid)
    return page && { page, app: home }
  }

  /** An address as Site keeps it (page-cache.ts): served to nobody, fresh.
   * A page Site draws around it reads the directory through its own `view`,
   * so the two share one trip and one stall's deadline, and its staleness. */
  let edged = async (
    req: Request,
    env: E,
    view?: Directory,
    options?: { region?: Region; lang?: string },
  ) => {
    let copied = false
    let c = clock()
    let answer = await c.counting(async () =>
      timed(
        await served(
          req,
          env,
          c,
          true,
          () => {
            copied = true
          },
          req,
          view,
          options,
        ),
        c,
        'site_',
      )
    )
    if (copied) answer.headers.set(COPIED, '1')
    return answer
  }

  let appFetch = (
    req: Request,
    env: E,
    answer: (
      req: Request,
      c: Clock,
      visitor: Request,
      siteChecked: boolean,
    ) => Promise<Response>,
  ): Promise<Response> => {
    let c = clock()
    // Inside `counting`, so every store hop and bucket op the chain below makes
    // is counted on this request's own tally (hops.ts) and reported beside the
    // stages it took.
    return c.counting(async () => {
      let siteChecked = req.headers.has(SITE_CHECKED)
      if (siteChecked) {
        let headers = new Headers(req.headers)
        headers.delete(SITE_CHECKED)
        req = new Request(req, { headers })
      }
      // Every request gets a verified browser instrument before any app code
      // runs. Page tokens and machine credentials have their own instrument
      // and may arrive with the ambient cookie stripped: never replace that
      // unseen cookie with a signed-out one, even on a failed token or redirect.
      // Bytes the same for everyone (@yaks/serving/kept `fixed`) set none
      // either: a cookie would keep them out of every cache, and no door of
      // theirs uses the instrument.
      // Nor does a release check (`checking`).
      // The browser's own cookies are kept, and told which stores it holds
      // (visit.ts `ownOf`), only where it is the browser asking.
      let path = new URL(req.url).pathname
      let remember = !pagePath(path) && !bearing(req) &&
        !req.headers.has('authorization') && !fixed(path) && !uploaded(path) &&
        !checking(path) && !path.endsWith(APP_WARM) &&
        !isInstallPath(path)
      let res = await host.browsing(
        req,
        env,
        (r) =>
          siteChecked
            ? answer(r, c, req, true)
            : host.data(r, env, c, (r) => answer(r, c, req, false)),
        remember,
      )
      return timed(
        told(
          stamped(
            req,
            remember ? toldStores(req, res, domainOf(req, env), SESSION) : res,
          ),
          c,
        ),
        c,
      )
    })
  }

  let fetch = (req: Request, env: E): Promise<Response> =>
    appFetch(
      req,
      env,
      (r, c, visitor, siteChecked) =>
        served(r, env, c, false, undefined, visitor, undefined, {
          siteChecked,
        }),
    )

  /** Serve the query from the same route, standing and Store as the kernel.
   * An ambiguous address can resolve to a different door, such as a file in
   * an app named "api". Send that address on before opening the Store. */
  let query = (req: Request, env: E): Promise<Response> =>
    appFetch(req, env, async (request, c, visitor) => {
      let routed = host.routeApp(request, env, c, false, () => {}, visitor)
      let { dir, identity, url } = routed
      let step = await routed.step
      if (step.to == 'nothing') return host.nothingAt(url.pathname, env)
      if (step.to == 'sent') return redirect(step.href, step.status)
      if (step.to != 'app' || !queryPath(step.path)) return queryPass()
      if (
        !keepable(step.app) &&
        !keepable(step.app, undefined, await declaredOf(env, step.app))
      ) unkept(request, env, step.bare, c)
      let access = await host.appAccess(
        request,
        env,
        c,
        dir,
        visitor,
        step,
        await identity(),
      )
      return access instanceof Response
        ? access
        : host.queryAnswer(env, dir, c, step, access, visitor)
    })

  // A store of a stranger's own, born for their first write,
  // or null where it costs too much now: a store costs the platform until it is
  // installed, so a source makes only so many a minute, and an app's strangers
  // hold only so many.
  let birth = async (
    env: E,
    req: Request,
    space: Space,
    app: App,
    { via, person }: Visitor,
  ): Promise<Visit | null> =>
    await within(env.BIRTH_RATE, source(req), failing('rate limit')) &&
      !await crowded(host.ledgerOf(env), app.eid)
      ? await host.born(env, space, app, via, person)
      : null

  let aheadOfApp = async (
    env: E,
    dir: Directory,
    { space, read: { home } }: AppRoute,
    req: Request,
    who: Who,
    c: Clock,
    edge: boolean,
  ) => {
    let url = new URL(req.url)
    if (edge && claims(home, url.pathname)) return passed()
    if (home && claims(home, url.pathname)) {
      if (who.person && who.role != 'owner') {
        let held = await dir.appGrants(home, who.person)
        who = {
          ...who,
          ...await host.appRoleStanding(
            env,
            space,
            home,
            who.role,
            held.map((g) => g.access),
          ),
        }
      }
      if (home.access == 'friends' && !appReads(home.access, who)) {
        if (!who.person || !await dir.friendOfOwner(space.eid, who.person)) {
          return null
        }
        who = { ...who, friend: true }
      }
    }
    let early = await firstly(env, space, home, req, who, c)
    // The answer is the home app's, so it reports as the home app — and is
    // counted as the home app's page view — at the bare hostname, which is
    // where the home app is mounted.
    if (early) {
      let page = host.shown(
        env,
        req,
        early.page,
        seen(space, early.app),
        !!who.person,
      )
      if (
        page.body &&
        page.headers.get('content-type')?.startsWith('text/html')
      ) {
        page = await host.reported(
          env,
          '/',
          copyPage(
            included(page, partialsFor(env, space, early.app)),
            await copyFor(env, space, early.app, req, '/'),
            req.headers.get(ADDRESS) ?? req.url,
            early.app.version ?? undefined,
          ),
          early.app.version ?? 0,
          {
            ...seenBadge(
              badged(space, early.app, env, req.headers.get(ADDRESS)),
              who,
            ),
            ...cornerOf(space, early.app, env, who),
            eid: early.app.eid,
          },
          appPreview(early.app, '/'),
          req.headers.get(ADDRESS) ?? req.url,
        )
      }
      let res = reporting(page, req, '/', early.app)
      return sandboxed(early.app) ? walled(res) : res
    }
    return null
  }

  // Serving an app, with the stopwatch running (@yaks/workerd/timing): every stage below
  // that waits is named, so `Server-Timing` on the answer says where the time
  // went — the directory, the app's own worker, the bytes — instead of leaving
  // a second to guess at (T-33176).
  //
  // The order is a rule rather than an accident (@yaks/serving/ladder, which
  // decides where an address stops from what this reads for it). One rung is
  // opted into, between 1 and 2: the paths the home app named in `home.first`
  // are its worker's before they are the owning app's (`firstly` above). Empty
  // for almost every space, and it can only ever move a path from the app that
  // owns it to the home app — never off the platform's own (rung 1), and never
  // onto a space that asked for nothing.
  //
  // `edge` is the same order served for Site's cache (page-cache.ts): an
  // anonymous visitor, the directory read fresh, nothing counted, and every
  // answer that is not the same page for everyone passed back unfinished,
  // before any app's own code runs for it.
  let served = async (
    req: Request,
    env: E,
    c: Clock,
    edge = false,
    copied: () => void = () => {},
    visitor = req,
    view?: Directory,
    { siteChecked, region, lang }: {
      siteChecked?: boolean
      region?: Region
      lang?: string
    } = {},
  ): Promise<Response> => {
    let routed = host.routeApp(
      req,
      env,
      c,
      edge,
      copied,
      visitor,
      view,
      siteChecked ? undefined : host.asked,
      region,
    )
    let { url, dir, identity } = routed
    // A Site variant changes only copy selection. The app receives its own
    // request URL and query unchanged.
    let copyReq = lang ? new Request(languageAt(req.url, lang), req) : req
    let step = await routed.step
    // What Site keeps from a directory copy says so, and is kept for now only
    // (@yaks/gallery/public-site).
    let marked = (answer: Response) => {
      if (dir.stale) answer.headers.set(COPIED, '1')
      return answer
    }
    if (step.to == 'manage') {
      return host.manage(req, env, c)
    }
    if (step.to == 'kept') return step.page
    // Its pages tell the browser whose this hostname's storage is now
    // (site-data.ts), on their way out of `fetch` below.
    if (step.space && !edge) serves(visitor, step.space.store)
    if (step.to == 'nothing') {
      let none = host.nothingAt(url.pathname, env)
      return edge && step.kept ? keep(none, step.space ?? null, null) : none
    }
    if (step.to == 'sent') {
      // Sent on with no space here is a space's old name: what this browser
      // kept there goes with it.
      if (!edge && !step.space && leaves(visitor, new URL(step.href).host)) {
        return leaving(visitor.url, step.href)
      }
      return redirect(step.href, step.status)
    }
    let { space, read: routing } = step
    if (routing.releaseViews?.length) {
      let views = new Map<string, ServingIndex>()
      await Promise.all(routing.releaseViews.map(async (view) => {
        try {
          views.set(view.source, await readView(view))
        } catch (error) {
          caught(error, { request: 'read release view', source: view.source })
        }
      }))
      env = { ...env, RELEASE_VIEWS: views }
    }
    let identified = await identity()
    let { person } = identified
    let seatOf = seatOn(dir, step, person)
    // Site keeps what is the same for everyone (@yaks/serving/kept
    // `keepable`): the own files of an app anyone may read (public or open),
    // and the release
    // files of one anyone may install. From a directory copy a moment old it
    // keeps only a public app's.
    let keeps = (app: App, path: string, assets?: fileRules.Assets) =>
      keepable(app, path, assets) && !(dir.stale && app.access != 'public')
    if (step.to == 'closed') return closed(req, env, dir, space)
    // The space's old builder door, still posted to by a page drawn before
    // the New app screen asked the Operator (M-37853): its line is forwarded
    // into the person's conversation (@yaks/operator/operator-old-door).
    if (step.to == 'build') {
      let who = await c.time(
        'who',
        () => host.whoIs(req, env, seatOf, space.eid, dir),
      )
      return host.build(req, env, space, who)
    }
    // Only the space's own people are told where a trashed app went, since a
    // stranger learning that an app was deleted here learns something that is
    // not theirs.
    if (step.to == 'binned') {
      let who = await c.time(
        'who',
        () => host.whoIs(req, env, seatOf, space.eid, dir),
      )
      return who.role == 'owner'
        ? host.binned({
          space: space.slug,
          title: step.app.title || step.app.slug,
          goes: goesOn(step.app.trashed),
        }, env)
        : host.nothingHere(env)
    }
    if (step.to == 'favicon') return edge ? passed() : platformIcon(env)
    let crawler = last(url.pathname)
    if (
      step.to == 'robots' || step.to == 'sitemap' ||
      step.to == 'app' && !req.headers.has(MOUNT) &&
        (crawler == 'robots' || crawler == 'sitemap') &&
        !shelf(routing.roster ?? [], nobody).mine.length
    ) {
      let word = step.to == 'app' ? crawler as 'robots' | 'sitemap' : step.to
      return edge ? passed() : await crawlerFile(req, word, env, space, routing)
    }
    if (step.to == 'signin') {
      if (edge) return passed()
      return host.appSignInPage(req, env, { space, mount: '/' })
    }
    if (step.to == 'manifest') {
      if (edge) return passed()
      let who = await host.whoIs(req, env, seatOf, space.eid, dir)
      return who.person && writes(who.role)
        ? spaceManifest(space, env)
        : host.nothingHere(env)
    }
    if (step.to == 'index') {
      // Site keeps the stranger's view. Signed-in visitors go through the
      // kernel's access check (kept-page.ts `asked`).
      let { page, alone } = await index(
        req,
        env,
        space,
        routing.roster!,
        seatOf,
        dir,
        true,
      )
      if (!edge) return page
      return alone ? marked(keep(page, space, null, [200], alone)) : passed()
    }
    if (step.to == 'slash') {
      // Site keeps the forward as it keeps the page behind it, so a visitor
      // following one waits on no directory read and is given no cookie, and
      // the visitor's query is put back on as it is served (kept-page.ts
      // `asked`).
      // The forward may come from nobody's reading (@yaks/serving/ladder
      // `anyone`), so the person's seat is read behind it where only a seat
      // reads the app.
      let slash = redirect(step.href)
      if (person && req.method == 'GET' && step.app.worker !== '') {
        let { app } = step
        let warming = (role: Role | null) =>
          reads(mode(app.access), role) && (host.warmApp(env, space, app), true)
        if (!warming(null)) {
          background(
            dir.role(space, person).then(
              (role) => void warming(role),
              (error) => caught(error, { request: 'warm app', app: app.slug }),
            ),
          )
        }
      }
      if (!edge) return slash
      return keeps(step.app, '')
        ? marked(keep(slash, space, step.app, [302]))
        : passed()
    }
    let { front, bare } = step
    let app = step.app
    let path = step.path
    if (path == '/api/' + APP_SIDECAR_FOLD) {
      if (edge) return passed()
      let who = await host.whoIs(
        req,
        env,
        () => Promise.resolve(null),
        space.eid,
        dir,
      )
      return host.sidecarFold(req, env, dir, who.session ? who.person : null)
    }
    // The app's own MCP server (app-mcp.ts), ahead of its worker and its
    // access: its caller signs in through OAuth for this app, and is admitted
    // command by command (@yaks/connector/app-command `admits`).
    if (host.isMcp(path)) {
      if (edge) return passed()
      // Under the address the client asked, which is the one it signs in to: a
      // home app's pages are mounted at `/`, where its `/<app>/mcp` is not.
      let asked = new URL(req.headers.get(ADDRESS) ?? req.url)
      let at = new URL(asked.pathname.slice(0, 1 - path.length), asked.origin)
      return host.mcp(req, env, space, app, path, at.href)
    }
    // The app's own sign-in page (@yaks/identity/signin-page), ahead of the
    // walls a signed-out visitor meets and of the app's files and worker.
    if (path == SIGNIN_PAGE) {
      if (edge) return passed()
      // Sign-in uses the platform icon, not private release artwork.
      if (url.searchParams.has('icon')) {
        return installOut(req, env, space, app, bare, 'icon-192.png')
      }
      return host.appSignInPage(req, env, { space, app, mount: bare })
    }
    let accessFor = () =>
      host.appAccess(
        req,
        env,
        c,
        dir,
        visitor,
        step,
        identified,
        (request, path, who, paper) =>
          !front && !bearing(request) && !paper && !webPath(path)
            ? aheadOfApp(env, dir, step, request, who, c, edge)
            : Promise.resolve(null),
      )
    if (edge && app.access == 'friends') return passed()
    let restricted = app.access == 'friends' ? await accessFor() : null
    if (restricted instanceof Response) return restricted
    let install = installFile(path)
    if (install && (req.method == 'GET' || req.method == 'HEAD')) {
      if (
        edge && (install == MANIFEST ||
          url.searchParams.get('v') != installVersion(app))
      ) return passed()
      let access = restricted ?? (sharedFiles(app) ? null : await accessFor())
      if (access instanceof Response) return access
      let answer = await installOut(
        req,
        env,
        space,
        app,
        bare,
        install,
        access ? appReads(app.access, access.who) : sharedFiles(app),
      )
      return edge && answer.headers.get('cache-control')?.includes('immutable')
        ? marked(keep(answer, space, app))
        : edge
        ? passed()
        : restricted
        ? reporting(answer, req, bare, app)
        : answer
    }
    if (path == APP_WARM && (req.method == 'HEAD' || req.method == 'GET')) {
      if (edge) return passed()
      let { role } = await host.appRoleStanding(
        env,
        space,
        app,
        routing.role,
        person ? routing.grants?.get(app.eid) : undefined,
      )
      if (app.worker !== '' && (restricted || reads(mode(app.access), role))) {
        host.warmApp(env, space, app)
      }
      return new Response(null, {
        status: 204,
        headers: { 'cache-control': 'no-store' },
      })
    }
    // The app's own worker, coming back through its service binding for its
    // store or its files (dispatch.ts): the grant says who it is acting as, so
    // there is no cookie to read — and a request holding one is never sent back
    // to the worker, which is what keeps `env.FILES.fetch('/index.html')` from
    // being a loop.
    // A sandboxed app (installed.ts): its page's own requests arrive with its
    // page token leading the path, `/<app>/~<token>/…`. The segment is taken
    // off here, so everything below — the app's worker included — sees the
    // clean address. A top-level navigation to one (a link the page followed,
    // its own address copied) goes to the clean address instead, which loads
    // the page afresh and never shows a token in the address bar. On an app
    // that is not sandboxed the segment names nothing.
    let walls = sandboxed(app)
    // A file the app published (@yaks/serving/public-files) answers its address before
    // anything of the app's own runs: the home router, the worker, the private
    // gate. The app's row, read above, lists the paths it published at, so a
    // request anywhere else asks nothing more. One at a listed path asks for
    // its row straight from the directory, so a walk over many addresses
    // leaves its serving copy alone. The file's own row is read fresh. Only
    // HTML varies by sign-in, for its badge and feedback pill.
    let open = walls || !app.publishing?.length || !!agentPage(req, path) ||
        (!sharedFiles(app) && iconPath(fileRules.decoded(path) ?? ''))
      ? null
      : await c.time('public', () =>
        publicFile(
          {
            req,
            env,
            dir: host.fresh(env),
            space: space!,
            app: app!,
            at: bare,
          },
          path,
          dir.stale,
        ))
    if (open) {
      let html = open.headers.get('content-type')?.startsWith('text/html')
      if (html) {
        let signed = person && !edge
          ? await host.whoIs(
            req,
            env,
            () => Promise.resolve(null),
            space.eid,
            dir,
          )
          : nobody
        open = pinnedPage(
          pageWithPartials(open, partialsFor(env, space, app)),
          bare,
          app,
          '',
          !local(app),
          new HTMLRewriter(),
          { at: bare, version: installVersion(app) },
        )
        open = await host.reported(
          env,
          bare,
          copyPage(
            open,
            await copyFor(env, space!, app, copyReq, bare),
            req.headers.get(ADDRESS) ?? req.url,
            app.version ?? undefined,
          ),
          app.version ?? 0,
          {
            ...seenBadge(
              badged(space, app, env, req.headers.get(ADDRESS)),
              signed,
            ),
            ...sidecarOf({ ...signed, sidecar: routing.sidecar }),
            eid: app.eid,
          },
          APP,
          req.headers.get(ADDRESS) ?? req.url,
        )
      }
      let page = reporting(open, req, bare, app)
      if (edge) {
        return keep(page, space, app, undefined, html ? 'stranger' : undefined)
      }
      return host.shown(env, req, page, seen(space, app), !!person)
    }
    // The legacy root base applies to worker-backed apps too. A crawler can
    // otherwise receive the same shell at each nested address and load its
    // uploads and data again from every one.
    if (
      app.rooted && !walls && !person && !bearing(req) &&
      (req.method == 'GET' || req.method == 'HEAD') &&
      fence.loopedFromRoot(path)
    ) {
      let none = new Response(null, { status: 404 })
      return edge ? marked(keep(none, space, app, [404])) : none
    }
    // Nor does the gateway ask Site about the addresses of an app it keeps
    // nothing of for a while. An app with a worker may declare the paths it is
    // asked about (its release's `assets`), and every other path is its files'.
    // Fixed assets and uploads have their own door, including any release
    // settings it needs to check access. Site can classify them from the path.
    let fixedBytes = fixed(path) || uploaded(path)
    let data = edge && publicRead(path)
    if (
      data && (person || app.fence || dir.stale || !publicData(app, req, path))
    ) {
      return passed(true)
    }
    let assets = fixedBytes || data ? undefined : await declaredOf(env, app)
    let sharedWorker = app.worker !== '' && mode(app.access) == 'public' &&
      !!app.version && !walls && !fixedBytes &&
      assets?.cache_worker !== false && assets?.cache_worker?.length !== 0
    let edgeWorker = edge && sharedWorker && !person && !dir.stale &&
      !app.fence && fence.cacheWorker(assets, path)
    if (edge && !data && !edgeWorker && !keeps(app, path, assets)) {
      return passed()
    }
    if (
      !edge && !fixedBytes && !sharedWorker &&
      !keepable(app, undefined, assets)
    ) {
      unkept(req, env, bare, c)
    }
    let calendarToken = /^\/calendar\/([a-zA-Z0-9_-]+)\.ics$/.exec(path)?.[1]
    if (path == '/calendar.ics' || calendarToken) {
      if (edge) return passed()
      // The app's own worker answers its feed first, as it answers every other
      // address of its own (rung 2): the township's adds its meetings. Its 404
      // passes to the platform's feed of the app's `event` rows, as a page's
      // passes to its files. Never the worker's own request coming back, which
      // would ask it again, and a sandboxed app's worker hears no cookie's
      // person: its page tokens are what open it.
      let own = bearing(req)
        ? null
        : await c.time('worker', async () =>
          host.ran(
            env,
            space!,
            app!,
            req,
            restricted?.who ?? (walls
              ? { person: null, role: null }
              : await host.whoIs(req, env, seatOf, space!.eid, dir)),
          ))
      if (own && own.status != 404) {
        return restricted ? reporting(own, req, bare, app) : own
      }
      await own?.body?.cancel()
      let { calendarOut } = await import('./app-calendar.ts')
      return reporting(
        await calendarOut(
          req,
          host.store(env, space, app),
          app,
          calendarToken,
          !!restricted,
        ),
        req,
        bare,
        app,
      )
    }
    let access = restricted ?? await accessFor()
    if (access instanceof Response) return access
    ;({ req, url, path, app } = access)
    let {
      who: visitorWho,
      itself,
      opened,
      at,
      visit: stayed,
      minted,
      appHandle,
      sampleVisitor,
    } = access
    let who = visitorWho
    let format = !itself && agentPage(req, path)
    let guide = () =>
      format
        ? host.guide(req, env, path, format, {
          space,
          app,
          who,
          mount: bare,
          query: () => host.queryAnswer(env, dir, c, step, access, visitor),
        })
        : null
    // An app worker can serve its own JSON at an extensionless address.
    // Only negotiate its HTML. A scoped credential never reaches that worker.
    let negotiate = format && !companion(path) && !who.appToken &&
      app.worker !== '' && fence.workerFirst(assets, path)
    if (format && !negotiate) {
      let answer = await guide()
      if (answer) return answer
    }
    let visit = stayed
    let theirs = step.app
    let to = door({
      path,
      method: req.method,
      who,
      access: app.access,
      itself: !!itself,
      worker: app.worker !== '',
    })
    if (to.to == 'refused') {
      return json(
        to.status,
        to.code,
        to.says ?? SAYS[to.code],
        to.signIn ? appSignIn(req, env, app) : undefined,
      )
    }
    if (to.to == 'seen') {
      if (edge) return passed()
      return await pageRan(
        env,
        req,
        { app: app.eid, space: space.slug, slug: app.slug },
        () => browserOf(req, env.SESSION_SECRET, env),
      )
    }
    if (to.to == 'data') {
      if (edge) return passed()
      if (to.part == 'interaction') {
        return host.interactions(
          req,
          env,
          `${space.slug}/${app.slug}`,
        )
      }
      if (to.part == 'sign-in') return redirect(appSignIn(req, env, app), 303)
      if (to.part == 'nothing') return host.nothingHere(env)
      if (to.part == 'script') return platformFile(req, env, '/data.js')
      if (to.part == 'asset') return dataAsset(req, env, to.name)
      let at = bare.replace(/\/$/, '')
      return await host.reported(
        env,
        at || '/',
        await host.editor(env, space, app, at, who.skin),
        app.version ?? 0,
        { badge: null },
      )
    }
    if (to.to == 'web') {
      return to.asset
        ? webAsset(req, env, to.asset)
        : webPage(req, env, url.pathname.slice(0, -path.length), who.person!)
    }
    // A sandboxed app's answers, every one, are walled (installed.ts).
    let wall = (res: Response) => walls ? walled(res) : res
    if (to.to == 'api') {
      let apiPath = to.door
      // The home app's pages at its own address count the funnel's steps as they
      // do at the apex (apex.ts).
      if (
        ['/api/click', '/api/loaded', '/api/typed', '/api/played'].includes(
          path,
        ) &&
        platformSpace(space) && app.slug == HOME_APP
      ) {
        if (edge) return passed()
        let funnel = await import('@yaks/visits/funnel-step')
        let { takerOf } = await import('@yaks/visits/own-network')
        let count = path == funnel.CLICKED
          ? funnel.clicked
          : path == funnel.TYPED
          ? funnel.typed
          : path == funnel.PLAYED
          ? funnel.played
          : funnel.loaded
        return count(req, {
          env,
          taker: (req) =>
            takerOf(req, who.person ?? null, {
              dir,
              secret: env.SESSION_SECRET,
            }),
          mount: bare,
        })
      }
      if (apiPath == '/query') {
        if (!edge) return host.queryAnswer(env, dir, c, step, access, visitor)
        if (!data) return passed(true)
        let answer = await host.queryStore(
          apiAsk(req, env, dir, space, app, apiPath, who),
          dir,
          c,
          true,
        )
        return marked(
          keep(
            reporting(answer, req, at, app),
            space,
            app,
            [200],
            undefined,
            data,
          ),
        )
      }
      // A worker coming back with a grant for a visit's store holds no app
      // role, just like the browser it answered.
      let writing = apiPath == '/apply' && req.method == 'POST'
      let first = writing && !edge
        ? sampleVisitor ??
          (visit == 'sample' ? { via: who.via!, person: who.person } : null)
        : null
      let answerApi = () =>
        host.api(
          req,
          env,
          dir,
          space!,
          { app: app!, who },
          {
            app: theirs,
            who: minted == appHandle ? atApp(who) : { ...who, role: null },
          },
          apiPath,
          c,
          at,
          !who.appToken && !itself && !opened?.attached && (!walls || !!opened),
          visitor,
          first
            ? (request) =>
              c.time('birth', () => birth(env, request, space!, theirs, first))
            : undefined,
        )
      // Upload representations get a short keep revalidated against their rows;
      // release assets and platform modules are kept as pages are.
      if (edge) {
        if (!data && !fixed(path) && !uploaded(path)) return passed()
        return marked(
          keep(
            reporting(
              await answerApi(),
              req,
              at,
              app,
            ),
            space,
            app,
            data || uploaded(path) ? [200] : [200, 302, 404],
            undefined,
            data || undefined,
          ),
        )
      }
      // A stranger's reads are held to a rate per source (@yaks/workerd/rate), here and
      // before the store, so a refused one is never a store request the space's
      // meter counts. Not the space's people, and not the app's own worker,
      // which is already somebody's request.
      //
      // A file read by its address, an upload or a release's asset, is a static
      // file, like the app's own pages, which the rate never counted: a page of
      // three hundred thumbnails is one stranger's ordinary visit, and a refused
      // image is a broken page.
      if (
        !await apiAllowed(req, path, who.person, !!itself, env.API_RATE)
      ) {
        return wall(reporting(tooMany(), req, at, app))
      }
      let answer = await c.time('api', answerApi)
      if (
        (answer.ok || answer.status == 101) && !who.administrative &&
        recordsUse(req) &&
        ([
          '/query',
          '/apply',
          '/command',
          '/ws',
          '/storage',
          '/choose',
          '/pay/checkout',
          '/pay/give',
          '/pay/fundraiser',
        ].includes(apiPath) ||
          apiPath.startsWith('/blob') || apiPath.startsWith('/files/') ||
          apiPath.startsWith('/save'))
      ) host.used(env, who, app.eid)
      return wall(reporting(answer, req, at, app))
    }
    if (to.form != null) {
      if (edge) return passed()
      // The store shows a form it holds, and only that it holds one matters
      // here. The form is the app's own, whatever store a stranger's visit
      // serves the page from.
      let found = await host.store(env, space, theirs).consume(
        `${FORM}${encodeURIComponent(to.form)}`,
        async (r) => {
          await r.body?.cancel()
          return r.ok ? null : r.status
        },
        {},
        KERNEL,
      )
      if (found) return json(found, 'not_found')
    }
    let mayRead = to.seen == 'page'
    // `/icon.png` and `/favicon.ico` are the platform's to answer a visitor who
    // may not read the app. Another icon file is a release file like any: the
    // app's worker or `assets.public` may give it.
    let named = fileRules.decoded(path) ?? ''
    if (!mayRead && named == '/favicon.ico') return platformIcon(env)
    if (!mayRead && named == '/icon.png') return host.nothingAt(path, env)
    // A compiled module or a page's pack, named by its content (`?v=`), is the
    // same bytes at every app's address (@yaks/serving/kept `moduleAt`), so
    // neither the app's access nor its worker has anything to decide about it:
    // a page a private app's worker hands a guest loads its scripts. A name
    // nothing is kept under goes on to the worker and the files, as does every
    // one Site's cache asks about.
    let script = !edge && moduleNamed(req, path)
    if (script) {
      let got = await c.time(
        'module',
        () => files.door(env).fetch(new Request(moduleAt(script))),
      )
      let module = await moduleServed(req, got, sharedFiles(app))
      if (module) return wall(module)
    }
    // An icon loaded by an address that names no version, or an old one (an
    // older page, a manifest, a list drawn from a row without its release),
    // moves to the address the browser keeps, whoever wrote the link, before
    // any worker is asked.
    let icon = !itself && path == '/icon.png' && loadsAsset(req) &&
        ['GET', 'HEAD'].includes(req.method)
      ? await iconAsked(req, env, space, app)
      : null
    if (icon && !icon.named) {
      if (who.person && mayRead && app.worker !== '') {
        host.warmApp(env, space, app)
      }
      let page = reporting(redirect(icon.at(at), 307), req, at, app)
      return edge ? marked(keep(page, space, app, [307])) : wall(page)
    }
    // A release can give its static files to everyone while its worker and
    // store keep their own access rules. Old page links move to the same bytes,
    // where the worker would be asked for them or the visitor refused; the
    // files door serves them as they are to everyone else.
    if (
      !itself && path != '/icon.png' && !fileRules.page(path) &&
      (!mayRead || path != `/${MANIFEST}` || !url.search) &&
      ['GET', 'HEAD'].includes(req.method) && (app.worker !== '' || !mayRead)
    ) {
      let assets = await releaseAssets(env, app.source)
      let asset = releaseAsset(assets, path)
      if (asset?.public) {
        let page = reporting(
          assetRedirect(req, at, path, asset, assets),
          req,
          at,
          app,
        )
        return edge ? marked(keep(page, space, app, [307])) : wall(page)
      }
    }
    // Both at once, because they are two halves of one answer and neither
    // needs the other's result (T-33176). The app's own worker answers first
    // where it has one and the file is what it falls back to, so asking the
    // dispatch namespace and only then the bucket cost two round trips end to
    // end — and almost every app has no worker at all, so almost every page
    // paid the first one purely to be told so. Started together, a page costs
    // the longer of the two rather than their sum.
    //
    // The wasted read is the rare case — an app whose worker answers — and it
    // is one small GET. The `catch` is there because a promise nobody awaits
    // must not surface as an unhandled rejection.
    // The page's copy, read once for whichever answers it: the files' page, or
    // the worker's, while it runs. A page the worker asked for is filled with
    // the worker's answer, so it is read none.
    let copy = !itself && fileRules.page(path)
      ? copyFor(env, space, app, copyReq, bare)
      : null
    let readFile = () =>
      mayRead
        ? host.asset(
          req,
          env,
          space,
          app,
          who,
          path,
          at,
          c,
          copy,
          bare,
          walls ? () => host.storing(env, space!, app!, who, at) : undefined,
          itself || dir.stale || !who.person
            ? undefined
            : () => host.wake(env, storeName(space!, app!)),
        )
        : null
    let file = edgeWorker ? null : readFile()
    file?.catch(() => {})
    // The worker runs ahead of the page's gate (@yaks/serving/ladder `behind`).
    // What it may do as the app is `env.APP` and nothing else; its `env.STORE`
    // is still the visitor, so a worker that only passes a store read on
    // refuses exactly what the page would have.
    let working = app.worker !== '' && !fromAppGuide(req, path) &&
      fence.workerFirst(assets, path)
    if (
      who.person && mayRead && !itself && app.worker && working &&
      req.method == 'GET' &&
      fileRules.page(path)
    ) {
      // The worker can query its store before the page is sent.
      host.wake(env, storeName(space, app))
    }
    let own = itself || !working
      ? null
      : await c.time('worker', () =>
        host.ran(env, space!, app!, req, who, {
          browsers: browserClaims(routing, person, who),
          shared: edgeWorker,
        }))
    // A write the app's worker took from somebody with no seat: its customer. A
    // command run at `./api/command` is kept where it runs.
    if (
      own && own.status < 400 && !path.startsWith('/api/') &&
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
    ) await host.usedBy(env, app, who)
    if (
      negotiate && (!own || own.status == 404 ||
        own.headers.get('content-type')?.startsWith('text/html'))
    ) {
      let answer = await guide()
      if (answer) {
        await own?.body?.cancel()
        await (await file)?.body?.cancel()
        return answer
      }
    }
    let workerAge = edgeWorker && own && own.status != 404
      ? workerMaxAge(own)
      : 0
    if (edgeWorker && own && own.status != 404 && !workerAge) {
      await own?.body?.cancel()
      return passed()
    }
    // A write the worker made for a stranger on the sample gave them a store of
    // their own: their browser is told it holds one, and the page that
    // asked that its store moved, as the page's own write tells them.
    if (own && visit == 'sample' && !['GET', 'HEAD'].includes(req.method)) {
      let mine = await visitOf(host.ledgerOf(env), who.via!, theirs.eid)
      if (mine && !mine.adopted) {
        tellBorn(visitor, who.via!, theirs.eid)
        own = new Response(own.body, own)
        own.headers.set(MOVED, '1')
      }
    }
    // A visitor who can open the storefront can install it with a generated
    // manifest. Its artwork still needs app access.
    let start = !mayRead && own?.status == 404 && path == `/${MANIFEST}`
      ? installStart(req, path)
      : null
    if (start && await storefront(start, env, space, app, who)) {
      await own?.body?.cancel()
      return wall(reporting(
        await installOut(req, env, space, app, bare, MANIFEST),
        req,
        at,
        app,
      ))
    }
    // The worker's 404 is its pass, and the files answer behind it.
    let answering = await behind({
      worker: !own ? 'none' : own.status == 404 ? 'pass' : 'answer',
      seen: to.seen,
      held: () => held(env, space, app, path),
    })
    if (answering == 'sign-in' || answering == 'shut') {
      await own?.body?.cancel()
      if (
        front && url.pathname == '/' && !req.headers.has(MOUNT) && !who.role &&
        routing.roster
      ) {
        return (await index(req, env, space, routing.roster, seatOf, dir)).page
      }
      // A sign-in page is no icon.
      if (iconPath(named)) return host.nothingAt(path, env)
      if (!itself && (req.method == 'GET' || req.method == 'HEAD')) {
        if (path == `/${MANIFEST}`) {
          return installOut(req, env, space, app, bare, MANIFEST)
        }
      }
      if (answering == 'sign-in') {
        return redirect(appSignIn(req, env, app), 303)
      }
      return await shut(
        env,
        dir,
        space,
        app,
        { person: who.person!, role: who.role, guest: who.guest },
        bare,
      )
    }
    let page = answering == 'files'
      ? await (edgeWorker ? readFile() : file) ?? own ??
        host.nothingHere(env)
      : own!
    if (page != own) await own?.body?.cancel()
    // File pages already pass through woven(). Worker pages use the same
    // reporter, streamed, with what they load of the release's files moved to
    // the release (`kept`); a worker's stylesheet and its other files are
    // kept the same way.
    let worker = page == own
    // A worker handing over the release's own icon at its named address gives
    // the bytes that name stands for, kept as the platform keeps its own.
    if (
      worker && icon?.named && page.status == 200 &&
      page.headers.get('etag') == icon.etag
    ) {
      page = new Response(page.body, page)
      page.headers.set('cache-control', icon.cache)
    }
    // The Files validator identifies the release's original bytes before
    // host.kept() rewrites CSS and gives it a validator of its own.
    if (!itself) {
      page = await releasedAlias(
        req,
        () => releaseAssets(env, app.source),
        (sha) => r2RawObjects(env.BLOBS).open(pinnedAsset(sha)),
        at,
        path,
        page,
      )
    }
    if (
      worker && iconPath(fileRules.decoded(path) ?? '') && !sharedFiles(app)
    ) {
      page = new Response(page.body, page)
      page.headers.set('cache-control', 'private, no-store')
    }
    if (worker) {
      if (fence.sitemapPath(path)) {
        let links = await pageLinksAt(
          env,
          app,
          at,
          req.headers.get(ADDRESS) ?? req.url,
        )
        page = fence.sitemapResponse(path, page, links)
      }
      if (!itself) page = pageWithPartials(page, partialsFor(env, space, app))
      page = await host.kept(req, env, app, at, bare, page)
      if (!itself && path == `/${MANIFEST}` && req.method == 'GET') {
        page = await paintedManifest(req, page, app)
      }
    }
    if (
      worker && page.body &&
      page.headers.get('content-type')?.startsWith('text/html')
    ) {
      let words = await (copy ?? copyFor(env, space, app, copyReq, bare))
      page = await host.reported(
        env,
        at,
        copyPage(
          !itself && page.status == 200
            ? pinnedPage(
              page,
              at,
              app,
              '',
              !local(app),
              new HTMLRewriter(),
              { at: bare, version: installVersion(app) },
            )
            : page,
          words,
          req.headers.get(ADDRESS) ?? req.url,
          app.version ?? undefined,
        ),
        app.version ?? 0,
        { ...wearing(req, space, app, env, who), eid: app.eid },
        appPreview(app, bare),
        req.headers.get(ADDRESS) ?? req.url,
        await pageLinksAt(env, app, at, req.headers.get(ADDRESS) ?? req.url),
      )
    }
    mutable(req, app, page)
    // Rung 4, and it is last rather than fourth in the code because rungs 3 and
    // 5 are the one call above.
    let word = indexes(url.pathname, page.status)
    if (word) {
      await page.body?.cancel()
      return edge
        ? passed()
        : word == 'index'
        ? (await index(req, env, space, routing.roster!, seatOf, dir)).page
        : word == 'favicon'
        ? platformIcon(env)
        : await crawlerFile(req, word, env, space, routing)
    }
    // Site's page is counted by the gateway that sends it (page-cache.ts). A
    // member's is never kept: it is woven for them (`wearing`).
    if (edge) {
      // A worker can answer even where its anonymous 404 let the file serve.
      // The signed-in request must still run it with that person's standing.
      if (edgeWorker && !worker) workerAge = 300
      return marked(
        keep(
          reporting(page, req, at, app),
          space,
          app,
          !worker && page.status == 308 ? [308] : undefined,
          aloneOf(who) ?? undefined,
          undefined,
          workerAge || undefined,
        ),
      )
    }
    // Count the page served (views.ts, T-34496). Last, once, and only for
    // what an app answered: the `/api/` doors returned above, a file that is not
    // HTML is not a page, and the platform's own pages — the space index, the
    // trash, a wrong address — never come back through here.
    page = host.shown(env, req, page, seen(space, app), !!who.person)
    // An icon drawn on a roster is no use of its app: counted, every app a
    // side lists was posted to the platform store each time it was drawn.
    if (page.status < 400 && path != '/icon.png') {
      host.used(env, who, app.eid)
    }
    if (page.headers.has(LANGUAGES)) {
      page = new Response(page.body, page)
      page.headers.delete(LANGUAGES)
      page.headers.append('vary', 'Accept-Language, Cookie')
    }
    return wall(reporting(page, req, at, app))
  }

  return { fetch, query, edged, index, closed, shut }
}
