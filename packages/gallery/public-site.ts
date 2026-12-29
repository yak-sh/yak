/**
 * The platform's public pages as its cached entrypoint answers them: the
 * apex's pages drawn from directory listings (the gallery, the integration
 * directory and the home page, fresh for thirty seconds, then answered stale
 * while they render again), the app pictures those listings show
 * (./app-picture.ts), each app's visitor counts, and every public page an app
 * serves (@yaks/serving/kept), keyed by the address it answers. The uncached
 * gateway sends only canonical, uncredentialed requests here.
 *
 * @module
 */
import {
  etagged,
  pictured,
  unshared,
  validateListing,
} from '@yaks/serving/site-validation'
import { LANGUAGE, language } from '@yaks/copy'
import { integrationDirectory } from '@yaks/connections/connection-catalog'
import { EDGE_REGION, regionOf } from '@yaks/serving/regional-route'
import { FEEDBACK_PILL, sidecarScript } from '@yaks/identity/skins'
import { askedFor } from '@yaks/serving/public-files'
import {
  ACCOUNT_SIDECAR_FOLD,
  HOME_APP,
  PLATFORM_SPACE,
} from '@yaks/platform/names'
import { sidecarFoldAttrs } from '@yaks/ux/sidecar-fold'
import {
  isGuide,
  isListing,
  isStatic,
  listing,
  LOGIN,
  STATICS,
} from '@yaks/serving/kept-page'
import {
  appTag,
  COPIED,
  fixed,
  hostTag,
  KEEP,
  kept,
  listingAt,
  NOW,
  passed,
  personal,
  SEEN,
  shareable,
  visitor,
} from '@yaks/serving/kept'
import { caught } from '@yaks/workerd/defects'
import { compatibleDrawing } from '@yaks/serving/drawing'
import {
  aim,
  API_AT,
  foreign,
  handedOff,
  hostOf,
  packagePath,
  ready,
} from '@yaks/platform/routes'
import { r2Objects } from '@yaks/platform/bucket'
import { CARD, IMAGE, image, pictures } from './app-picture.ts'
import { listed as listings } from './gallery-listings.ts'
import { hostedPage, made } from './home-examples.ts'
import { blogLinked } from './blog-link.ts'
import { INTEGRATIONS } from '@yaks/site/listed-pages'
import { rating } from './integrations-page.ts'
import { apex, appUrl, type Host, url } from '@yaks/platform/host'
import { lost } from '@yaks/site/status-pages'
import { sheeted } from '@yaks/site/sheets'
import { assetFile, named } from '@yaks/serving/web-page'
import { priceAt } from '@yaks/selling/sell'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { COUNTED, counted, type ViewsEnv } from '@yaks/visits/page-views'
import { OPERATOR, PATHS } from '@yaks/visits/variant'
import type { CatalogEnv } from '@yaks/connections/connection-catalog'
import type { Directory } from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import type { AppServing } from '@yaks/serving/app-serving'
import type { cornersAt } from '@yaks/serving/page-corner'
import type { galleryPage } from './gallery-page.ts'
import type { integrationsPage } from './integrations-page.ts'

/** What the public pages read of their host's settings. */
export type SiteEnv = Host & CatalogEnv & ViewsEnv & {
  /** the cached entrypoint, where the gateway reaches one */
  SITE?: Parameters<typeof listing>[1]
  /** the deploy's own files */
  ASSETS: Parameters<typeof assetFile>[1]
  CF_VERSION_METADATA?: { id: string }
}

/** What a host lends the public pages. */
export type SiteHost<E extends Host> = Pick<AppServing<E>, 'edged'> & {
  /** the directory as anyone reads it: `remembered` keeps a domain's route,
   * `uncopied` reads past the copy, `copyFirst` answers from it first */
  directory: (env: E, how: {
    remembered?: boolean
    uncopied?: boolean
    copyFirst?: boolean
  }) => Directory
  cornerAt: ReturnType<typeof cornersAt<E>>
  /** the guide's page at a path, or null */
  guide: (req: Request, env: E, path: string) => Promise<Response | null>
  /** the package files' door */
  files: (req: Request, env: E) => Promise<Response>
  /** the sign-in card someone not signed in is shown */
  login: (env: E) => Promise<Response>
  galleryPage: ReturnType<typeof galleryPage>
  integrationsPage: ReturnType<typeof integrationsPage>
}

/** The public pages' doors. */
export type PublicSite<E> = {
  forward: (req: Request, env: E, path: string) => Promise<Response>
  pencil: (req: Request, env: E) => Promise<Record<string, string> | null>
  fetch: (req: Request, env: E) => Promise<Response>
  statics: (
    req: Request,
    env: E,
    path: string,
    dir: Directory,
    publicFile?: (req: Request) => Promise<Response>,
  ) => Promise<Response>
}

/** The address a listing at `path` is kept under. */
export let at = (env: Host, path: string): string => listingAt(apex(env), path)

/** yaks.app's own pages (site/mod.ts): the app `home` in the platform's own
 * space, answering at the apex the way an app answers at a custom domain's
 * root, carried to its own address and mounted at `/` (@yaks/platform/routes
 * `aim`). So its page wears the platform's scripts, whose doors are the
 * apex's own (its reporter's `/api/report` is page-report.ts), and the copy
 * its release holds. */
let HOME = { slug: HOME_APP }

/** The home app publishes at the apex, not beneath its API mount. */
export let publicRoot = (env: Host, space: Space, app: App): string =>
  space.store == PLATFORM_SPACE && app.slug == HOME_APP
    ? url(env, '/')
    : appUrl(space, app, env)

/** Only paths the home app published reach its file serving. All other apex
 * requests keep their existing routes, without running the home app. */
let homePublic = async (
  dir: Directory,
  path: string,
): Promise<boolean> => {
  let asked = askedFor(path)
  return !!asked && (await homePublishing(dir)).includes(asked)
}

/** The paths the home app has published files at. */
let homePublishing = async (dir: Directory): Promise<string[]> => {
  let target = await homeTarget(dir)
  let app = target && await dir.app(target.space, target.app.slug)
  return app?.publishing ?? []
}

/** A site page with its blog link only while there is a blog to read. The
 * page carries the home app's tag, so a change to what it publishes purges it. */
let withBlog = async (page: Response, dir: Directory): Promise<Response> => {
  if (!page.ok || !page.headers.get('content-type')?.includes('text/html')) {
    return page
  }
  let failed = false
  let publishing = await homePublishing(dir).catch((error) => {
    failed = true
    caught(error, { request: 'home blog link' })
    return []
  })
  let headers = new Headers(page.headers)
  headers.delete('content-length')
  headers.delete('etag')
  let answer = new Response(blogLinked(await page.text(), publishing), {
    status: page.status,
    headers,
  })
  return failed ? unshared(answer) : answer
}

/** The home app in the platform's own space, or null where there is none. */
export let homeTarget = async (
  dir: Pick<Directory, 'platform'>,
): Promise<{ space: Space; app: { slug: string } } | null> => {
  let space = await dir.platform()
  return space && { space, app: HOME }
}

/** Where the home app's own `api/` is at the apex, the address it has on its
 * space's hostname: its pages are mounted at `/`, where `/api/` is the
 * apex's (apex.ts), so the pencil's doors are here (@yaks/platform/routes
 * `API_AT`), carried to the app as any `<space>.yaks.app/<app>/api/` is. */
export let HOME_API: string = `/${HOME.slug}/`

/** The file drawn at `path`. The /operator form stays on email until the
 * toll-free filing names it (T-146796). */
export let drawn = (_env: Host, path: string): string =>
  path == OPERATOR ? `${OPERATOR}-email` : path

let unconditional = (req: Request) => {
  let headers = new Headers(req.headers)
  headers.delete('if-none-match')
  return new Request(req, { headers })
}

/** A static page as it leaves: its head's links swapped, and validated by the
 * bytes it answers with. */
export let worn = async (
  req: Request,
  page: Response,
  env: Host,
): Promise<Response> => {
  let headers = new Headers(page.headers)
  if (req.method == 'HEAD') return etagged(req, '', headers)
  let { body, preload } = sheeted(await page.text(), env)
  if (preload) headers.append('link', preload)
  return etagged(req, body, headers)
}

/** A page with its validators, which include the deployment even when two
 * releases render equal bytes. */
export let validated = (
  req: Request,
  page: Response,
  env: Pick<SiteEnv, 'CF_VERSION_METADATA'>,
  path: string,
): ReturnType<typeof validateListing> =>
  validateListing(
    req,
    page,
    PATHS.includes(path) ? env.CF_VERSION_METADATA?.id : undefined,
    isGuide(path) ? [] : undefined,
  )

/** The public pages over a host. */
export let publicSite = <E extends SiteEnv>(
  host: SiteHost<E>,
): PublicSite<E> => {
  // The gateway's anonymous subrequest; a credentialed request renders
  // in-process and takes no copied listing. A page of the home app is the same
  // for everyone, its writers too: their pencil is drawn once the page's
  // sign-in check says so (`pencil`).
  let forward = (req: Request, env: E, path: string) => {
    let anonymous = shareable(req)
    return listing(
      req,
      anonymous && env.SITE || { fetch: (req: Request) => fetch(req, env) },
      apex(env),
      path,
      !anonymous,
    )
  }

  // A page at a custom domain's own address, as Site serves it (yak-front keys
  // it by the hostname the browser asked, front.ts `kept`): the domain read as
  // the gateway reads it (@yaks/serving/hostnames `domainRoute`), its
  // request carried to its place's own address, and what it keeps tagged with
  // the domain beside its app and space, so attaching, detaching or moving the
  // domain takes it out (@yaks/directory/pages-graph). A domain that isn't serving
  // its place, sends its visitors on or is nobody's is the gateway's: a pass.
  let atDomain = async (
    asked: Request,
    env: E,
    name: string,
    lang?: string,
  ) => {
    let asset = fixed(new URL(asked.url).pathname)
    let dir = host.directory(env, { remembered: true, copyFirst: asset })
    let at = await dir.domain(name)
    if (
      !at?.target || at.host.trashed ||
      !ready({ ...at.target, host: at.host }) || at.host.to ||
      handedOff(name, new URL(asked.url).pathname, env)
    ) {
      return passed(dir.stale)
    }
    let page = await host.edged(
      aim(asked, name, at.target, env),
      env,
      dir,
      { lang },
    )
    if (dir.stale) page.headers.set(COPIED, '1')
    let tags = page.headers.get(KEEP)
    if (tags) page.headers.set(KEEP, `${tags},${hostTag(at.host.eid)}`)
    return page
  }

  /** The corner's tag (edit.js) for the person `req`'s session names. The
   * site's sign-in check supplies it to the otherwise shared home app. */
  let pencil = async (
    req: Request,
    env: E,
  ): Promise<Record<string, string> | null> => {
    let { edit, chat, propose, operator, skin, person, sidecar } = await host
      .cornerAt(
        req,
        env,
        homeTarget,
      )
    let fold = person
      ? sidecarFoldAttrs(person, sidecar, ACCOUNT_SIDECAR_FOLD)
      : null
    return edit || chat
      ? {
        ...fold,
        'data-yak-at': '/',
        ...edit ? { 'data-yak-edit': edit } : { 'data-yak-chat': chat! },
        ...propose ? { 'data-yak-propose': '' } : {},
        ...operator && { 'data-operator-name': operator },
        'data-yak-sidecar': sidecarScript(skin),
        'data-yak-api': HOME_API,
        'data-yak-interaction': INTERACTION_PATH,
      }
      : fold
      ? { ...fold, 'data-yak-sidecar': FEEDBACK_PILL }
      : null
  }

  // The home app's page at `path` as anyone is served it, with the tags a
  // release of it purges (`KEEP`), or none where it has none to give: the
  // platform's own space holds no `home` yet (a 404 that names no app, as on
  // a box or staging with no such app), a release of it is under way (a pass
  // for now, `NOW`), or anything else, its `status`, which `sitePage` judges.
  let fromHome = async (
    env: E,
    path: string,
    dir: Directory,
    lang?: string,
  ) => {
    let home = await homeTarget(dir)
    if (!home) return { page: null, kept: true, status: undefined }
    let headers = new Headers({ [API_AT]: HOME_API })
    let address = new URL(url(env, path))
    if (lang) address.searchParams.set(LANGUAGE, lang)
    let page = await host.edged(
      aim(new Request(address, { headers }), apex(env), home, env),
      env,
      dir,
    )
    let seen = JSON.parse(page.headers.get(SEEN) ?? '{}') as { app?: string }
    if (page.status == 200 && page.headers.has(KEEP)) {
      // The browser's own reports are an app's door's (apps.ts `reporting`);
      // the apex's takes the reporter's alone (page-report.ts).
      for (let name of [SEEN, 'nel', 'reporting-endpoints']) {
        page.headers.delete(name)
      }
      return { page }
    }
    await page.body?.cancel()
    let absent = page.status == 404 && !seen.app
    let status = absent || page.headers.has(NOW) ? undefined : page.status
    return { page: null, kept: absent, status }
  }

  /** A page of the site: the home app's, else this deploy's own file
   * (site/mod.ts `deployed`), which answers until the app does, whenever it
   * can't, and while its page is another drawing. A compatible built-in page
   * can be kept when the directory confirmed the home release. The app answering
   * a page this deploy has a file for
   * with 404 is a page new in this deploy, which the app's release after it
   * carries (packages/admin service.ts `RELEASED`), as a
   * changed page is another drawing until then; any other answer of the
   * app's that is no page is a failure. */
  let sitePage = async (
    env: E,
    path: string,
    req: Request,
    dir: Directory,
  ) => {
    let [home, file] = await Promise.all([
      fromHome(
        env,
        path,
        dir,
        new URL(req.url).searchParams.get(LANGUAGE) ?? undefined,
      ).catch((error) => {
        caught(error, { request: 'home page', path })
        return { page: null, kept: false, status: undefined }
      }),
      env.ASSETS.fetch(req),
    ])
    if (home.status && !(home.status == 404 && file.ok)) {
      caught(new Error(`the home app answered ${home.status} for ${path}`), {
        request: 'home page',
      })
    }
    let page = home.page
      ? await compatibleDrawing(home.page, file)
      : home.kept
      ? file
      : unshared(file)
    return withBlog(page, dir)
  }

  let fetch = async (req: Request, env: E): Promise<Response> => {
    let address = new URL(req.url)
    if (
      req.method == 'GET' && address.origin == 'https://files.invalid' &&
      packagePath(address.pathname)
    ) return host.files(req, env)
    let asked = req.method == 'GET' ? visitor(req.url) : null
    if (asked) {
      // Older gateways can still ask for a session-specific key during rollout.
      if (personal(req.url)) return kept(passed(true))
      let name = hostOf(asked, env)
      let lang = language(address.searchParams.get(LANGUAGE))
      let page = foreign(name, env)
        ? await atDomain(asked, env, name, lang)
        : await host.edged(
          asked,
          env,
          undefined,
          { region: regionOf(req.headers.get(EDGE_REGION)), lang },
        )
      let copied = page.headers.has(COPIED)
      page.headers.delete(COPIED)
      return kept(
        page,
        false,
        new URL(asked.url).pathname,
        !copied,
      )
    }
    let root = `/${encodeURIComponent(apex(env))}`
    let path = new URL(req.url).pathname
    if (req.method == 'GET' && path.startsWith(COUNTED)) {
      return counted(env, path, appTag)
    }
    if (
      req.method != 'GET' || !isListing(path.slice(root.length)) ||
      !path.startsWith(`${root}/`)
    ) return unshared(lost(env))
    path = path.slice(root.length)
    let c = clock()
    // Every round trip and bucket read it makes lands on its own count, which
    // Server-Timing reports as `site_hops` and `site_r2`.
    return c.counting(() => rendered(req, env, path, c))
  }

  /** An apex path no door of the kernel's claims: the guide's pages (docs.ts,
   * T-37752) and the 301s the addresses it moved from answer, else this
   * deploy's files. The kernel answers every such path with it, and Site the
   * static pages it keeps (kept-page.ts `isStatic`). */
  let statics = async (
    req: Request,
    env: E,
    path: string,
    dir: Directory,
    publicFile?: (req: Request) => Promise<Response>,
  ): Promise<Response> => {
    // Before the assets, which serve the same markdown as files at those pages'
    // `.md` addresses — the whole rule (T-37793).
    let read = await host.guide(req, env, path)
    if (read) return read
    // A page's bytes are this file's with the head's links swapped (sheets.ts), so
    // the file's etag says nothing about them: `worn` below answers for a page.
    let page = STATICS.includes(path)
      ? await sitePage(env, path, unconditional(req), dir)
      : await assetFile(
        /\.\w+$/.test(path) ? req : unconditional(req),
        env.ASSETS,
      )
    if (page.status == 404) {
      // A page held from before a deploy names the sheet that deploy replaced.
      let was = named(path)
      if (was) return Response.redirect(url(env, was), 302)
      if (
        publicFile && (req.method == 'GET' || req.method == 'HEAD') &&
        await homePublic(dir, path)
      ) {
        await page.body?.cancel()
        let answer = await publicFile(req)
        let headers = new Headers(answer.headers)
        // Public documents at the apex cannot act as a signed-in platform page.
        headers.append('content-security-policy', 'sandbox')
        return new Response(answer.body, { status: answer.status, headers })
      }
      return lost(env)
    }
    let type = page.headers.get('content-type')?.split(';')[0].trim() ?? ''
    if (
      apex(env) != apex() && page.status == 200 && page.body &&
      ['text/html', 'text/plain', 'text/markdown', 'text/x-markdown'].includes(
        type,
      )
    ) {
      let headers = new Headers(page.headers)
      headers.delete('content-length')
      headers.delete('etag')
      page = new Response(hostedPage(await page.text(), env), {
        status: page.status,
        headers,
      })
    }
    // Setup is also served on space hosts, where the download attribute alone
    // cannot download this cross-origin icon.
    if (path == '/yaks-app.png') {
      let headers = new Headers(page.headers)
      headers.set('content-disposition', 'attachment; filename="yaks-app.png"')
      return new Response(page.body, { status: page.status, headers })
    }
    // Pricing is the other static page with a dynamic splice.
    if (path == '/pricing') page = await priceAt(dir, page)
    return type == 'text/html' && page.status == 200
      ? await worn(req, page, env)
      : page
  }

  let rendered = async (
    req: Request,
    env: E,
    path: string,
    c: Clock,
  ): Promise<Response> => {
    let dir = host.directory(env, {
      uncopied: req.headers.has('x-yak-no-copy'),
    })
    let localizedRequest = (at: string) => {
      let address = new URL(url(env, at))
      let lang = new URL(req.url).searchParams.get(LANGUAGE)
      if (lang) address.searchParams.set(LANGUAGE, lang)
      return new Request(address)
    }
    let page: Response
    if (path.startsWith(IMAGE)) {
      page = await c.time(
        'image',
        () => image(dir, r2Objects(env.BLOBS), path, env),
      )
    } else if (path == '/gallery') {
      let listed = await c.time('listed', () => listings(dir, env))
      page = host.galleryPage(pictures(listed, env), env)
    } else if (path == INTEGRATIONS.path) {
      page = await c.time('listed', () => integrationDirectory(env, dir))
        .then((all) => rating(dir, all))
        .then((all) => host.integrationsPage(all, env))
    } else if (path == LOGIN) {
      // The card identity.ts shows someone not signed in, with nowhere to go back.
      page = await c.time('login', () => host.login(env))
    } else if (isStatic(path)) {
      page = await c.time(
        'static',
        () => statics(localizedRequest(path), env, path, dir),
      )
    } else {
      // A home page variant (variant.ts): its own file, with the showcase.
      let file = await c.time('page', async () => {
        let at = await drawn(env, path)
        return sitePage(env, at, localizedRequest(at), dir)
      })
      page = file.status == 404
        ? lost(env)
        : await c.time('showcase', () => made(env, dir, file))
    }
    // A picture's address may answer where its picture is (@yaks/gallery/app-picture `CARD`).
    if (
      ![200, 302].includes(page.status) || page.headers.has('set-cookie') ||
      page.headers.get('cache-control')?.includes('no-store')
    ) {
      return timed(unshared(page), c, 'site_')
    }
    if (dir.stale || page.headers.has(COPIED)) {
      c.include('copied;dur=1')
      return timed(unshared(page), c, 'site_')
    }
    if (path.startsWith(IMAGE)) {
      let [eid, sha] = path.slice(IMAGE.length).split('/')
      let card = sha == CARD ? eid : undefined
      return timed(pictured(req, page, card), c, 'site_')
    }
    return timed(await validated(req, page, env, path), c, 'site_')
  }

  return { forward, pencil, fetch, statics }
}
