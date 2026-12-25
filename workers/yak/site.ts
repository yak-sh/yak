import { childrenOf } from './machine.ts'
import { checksum, validateListing } from '@yaks/serving/site-validation'
import { LANGUAGE, language } from '@yaks/copy'
import { integrationDirectory } from '@yaks/connections/connection-catalog'
import { EDGE_REGION, regionOf } from '@yaks/serving/regional-route'
import { copyOf } from '@yaks/directory/directory-copy'
// The pages the Site entrypoint keeps in Cloudflare's cache (wrangler.toml):
// the apex's pages drawn from directory listings (the gallery and the
// integration directory and the home page fresh for thirty seconds, then
// answered stale while they render again), the app pictures those listings
// show (gallery.ts `image`), each app's visitor counts (views.ts `counted`),
// and every public page an
// app serves (page-cache.ts, @yaks/serving/kept), keyed by the address it
// answers. The uncached gateway sends only canonical,
// uncredentialed requests here.
import { FEEDBACK_PILL, sidecarScript } from '@yaks/identity/skins'
import { ACCOUNT_SIDECAR_FOLD, HOME_APP } from '@yaks/platform/names'
import { sidecarFoldAttrs } from '@yaks/ux/sidecar-fold'
import { cornerAt, edged } from './apps.ts'
import {
  isGuide,
  isListing,
  isStatic,
  listing,
  LOGIN,
  STATICS,
} from '@yaks/serving/kept-page'
import {
  cardTag,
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
  SITE_TAG,
  siteLifetime,
  TAGS,
  visitor,
} from '@yaks/serving/kept'
import { packagePath } from '@yaks/platform/routes'
import { matches } from '@yaks/blob/serve'
import { caught } from '@yaks/workerd/defects'
import { compatibleDrawing } from '@yaks/serving/drawing'
import {
  aim,
  API_AT,
  foreign,
  handedOff,
  hostOf,
  ready,
} from '@yaks/platform/routes'
import { r2Objects } from '@yaks/platform/bucket'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import * as docs from './docs.ts'
import * as gallery from './gallery.ts'
import { INTEGRATIONS, page as integrations, rating } from './integrations.ts'
import { apex, type Host, url } from '@yaks/platform/host'
import { lost } from './pages.ts'
import { askEmail } from './signin-pages.ts'
import { assetFile, named, sheeted } from './sheets.ts'
import { priceAt } from './sell.ts'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { COUNTED, counted } from './views.ts'
import { textable } from './phones.ts'
import { OPERATOR, PATHS } from '@yaks/visits/variant'

// Said between the gateway's serving and Site (`fromHome`), never a browser's.
let COPIED = 'x-yak-directory-copy'

let uncached = (page: Response) => {
  let headers = new Headers(page.headers)
  for (let name of [KEEP, SEEN, COPIED]) headers.delete(name)
  headers.set('cache-control', 'private, no-store')
  return new Response(page.body, { status: page.status, headers })
}

export let at = (env: Host, path: string) => listingAt(apex(env), path)

// The gateway's anonymous subrequest; a credentialed request renders
// in-process and takes no copied listing. A page of the home app is the same
// for everyone, its writers too: their pencil is drawn once the page's
// sign-in check says so (`pencil`).
export let forward = (req: Request, env: Env, path: string) => {
  let anonymous = shareable(req)
  return listing(
    req,
    anonymous ? bound(env.SITE, fetch, env) : bound(undefined, fetch, env),
    apex(env),
    path,
    !anonymous,
  )
}

// A page at a custom domain's own address, as Site serves it (yak-front keys
// it by the hostname the browser asked, front.ts `kept`): the domain read as
// the gateway reads it (kernel.ts `domainRoute`), its
// request carried to its place's own address, and what it keeps tagged with
// the domain beside its app and space, so attaching, detaching or moving the
// domain takes it out (@yaks/directory/pages-graph). A domain that isn't serving
// its place, sends its visitors on or is nobody's is the gateway's: a pass.
let atDomain = async (
  asked: Request,
  env: Env,
  host: string,
  lang?: string,
) => {
  let asset = fixed(new URL(asked.url).pathname)
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    copy: copyOf(env),
    memory: env.STORE && childrenOf(env.STORE),
    copyFirst: asset,
    time: env.CLOCK,
    public: true,
  })
  let at = await dir.domain(host)
  if (
    !at?.target || at.host.trashed ||
    !ready({ ...at.target, host: at.host }) || at.host.to ||
    handedOff(host, new URL(asked.url).pathname, env)
  ) {
    return passed(dir.stale)
  }
  let page = await edged(
    aim(asked, host, at.target, env),
    env,
    dir,
    { lang },
  )
  if (dir.stale) page.headers.set(COPIED, '1')
  let tags = page.headers.get(KEEP)
  if (tags) page.headers.set(KEEP, `${tags},${hostTag(at.host.eid)}`)
  return page
}

/** yaks.app's own pages (site/mod.ts): the app `home` in the platform's own
 * space, answering at the apex the way an app answers at a custom domain's
 * root, carried to its own address and mounted at `/` (@yaks/platform/routes
 * `aim`). So its page wears the platform's scripts, whose doors are the
 * apex's own (its reporter's `/api/report` is page-report.ts), and the copy
 * its release holds. */
let HOME = { slug: HOME_APP }

export let homeTarget = async (dir: Pick<dirPart.Directory, 'platform'>) => {
  let space = await dir.platform()
  return space && { space, app: HOME }
}

/** Where the home app's own `api/` is at the apex, the address it has on its
 * space's hostname: its pages are mounted at `/`, where `/api/` is the
 * apex's (apex.ts), so the pencil's doors are here (@yaks/platform/routes
 * `API_AT`), carried to the app as any `<space>.yaks.app/<app>/api/` is. */
export let HOME_API = `/${HOME.slug}/`

/** The corner's tag (edit.js) for the person `req`'s session names. The
 * site's sign-in check supplies it to the otherwise shared home app. */
export let pencil = async (
  req: Request,
  env: Env,
): Promise<Record<string, string> | null> => {
  let { edit, chat, propose, operator, skin, person, sidecar } = await cornerAt(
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
  env: Env,
  path: string,
  dir: dirPart.Directory,
  lang?: string,
) => {
  let home = await homeTarget(dir)
  if (!home) return { page: null, kept: true, status: undefined }
  let headers = new Headers({ [API_AT]: HOME_API })
  let address = new URL(url(env, path))
  if (lang) address.searchParams.set(LANGUAGE, lang)
  let page = await edged(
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
  env: Env,
  path: string,
  req: Request,
  dir: dirPart.Directory,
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
  if (home.page) return compatibleDrawing(home.page, file)
  return home.kept ? file : uncached(file)
}

export let fetch = async (req: Request, env: Env): Promise<Response> => {
  let address = new URL(req.url)
  if (
    req.method == 'GET' && address.origin == 'https://files.invalid' &&
    packagePath(address.pathname)
  ) return (await import('./files.ts')).fetch(req, env)
  let asked = req.method == 'GET' ? visitor(req.url) : null
  if (asked) {
    // Older gateways can still ask for a session-specific key during rollout.
    if (personal(req.url)) return kept(passed(true))
    let host = hostOf(asked, env)
    let lang = language(address.searchParams.get(LANGUAGE))
    let page = foreign(host, env)
      ? await atDomain(asked, env, host, lang)
      : await edged(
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
    return counted(env, path)
  }
  if (
    req.method != 'GET' || !isListing(path.slice(root.length)) ||
    !path.startsWith(`${root}/`)
  ) return uncached(lost(env))
  path = path.slice(root.length)
  let c = clock()
  // Every round trip and bucket read it makes lands on its own count, which
  // Server-Timing reports as `site_hops` and `site_r2`.
  return c.counting(() => rendered(req, env, path, c))
}

// Keep this form on email until the toll-free filing names /operator (T-146796).
export let drawn = (_env: Env, path: string) =>
  path == OPERATOR ? `${OPERATOR}-email` : path

let unconditional = (req: Request) => {
  let headers = new Headers(req.headers)
  headers.delete('if-none-match')
  return new Request(req, { headers })
}

/** An apex path no door of the kernel's claims: the guide's pages (docs.ts,
 * T-37752) and the 301s the addresses it moved from answer, else this
 * deploy's files. The kernel answers every such path with it, and Site the
 * static pages it keeps (kept-page.ts `isStatic`). */
export let statics = async (
  req: Request,
  env: Env,
  path: string,
  dir: dirPart.Directory,
): Promise<Response> => {
  // Before the assets, which serve the same markdown as files at those pages'
  // `.md` addresses — the whole rule (T-37793).
  let read = await docs.answer(req, env, path)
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
    return was ? Response.redirect(url(env, was), 302) : lost(env)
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
    page = new Response(gallery.hostedPage(await page.text(), env), {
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
  env: Env,
  path: string,
  c: Clock,
): Promise<Response> => {
  let dir = directory(
    bound(env.DIRECTORY, dirPart.fetch, env),
    {
      copy: req.headers.has('x-yak-no-copy') ? undefined : copyOf(env),
      time: env.CLOCK,
      public: true,
    },
  )
  let localizedRequest = (at: string) => {
    let address = new URL(url(env, at))
    let lang = new URL(req.url).searchParams.get(LANGUAGE)
    if (lang) address.searchParams.set(LANGUAGE, lang)
    return new Request(address)
  }
  let page: Response
  if (path.startsWith(gallery.IMAGE)) {
    page = await c.time(
      'image',
      () => gallery.image(dir, r2Objects(env.BLOBS), path, env),
    )
  } else if (path == '/gallery') {
    let listed = await c.time('listed', () => gallery.listed(dir, env))
    page = gallery.page(gallery.pictures(listed, env), env)
  } else if (path == INTEGRATIONS.path) {
    page = await c.time('listed', () => integrationDirectory(env, dir))
      .then((all) => rating(dir, all))
      .then((all) => integrations(all, env))
  } else if (path == LOGIN) {
    // The card identity.ts shows someone not signed in, with nowhere to go back.
    page = await c.time(
      'login',
      async () => askEmail({ texts: await textable(env) }, env),
    )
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
      : await c.time('showcase', () => gallery.made(env, dir, file))
  }
  // A picture's address may answer where its picture is (gallery.ts `CARD`).
  if (
    ![200, 302].includes(page.status) || page.headers.has('set-cookie') ||
    page.headers.get('cache-control')?.includes('no-store')
  ) {
    return timed(uncached(page), c, 'site_')
  }
  if (dir.stale || page.headers.has(COPIED)) {
    c.include('copied;dur=1')
    return timed(uncached(page), c, 'site_')
  }
  if (path.startsWith(gallery.IMAGE)) {
    return timed(pictured(req, page, path), c, 'site_')
  }
  return timed(await validated(req, page, env, path), c, 'site_')
}

// A picture's etag is its sha. The picture and card redirect are purged
// with the listing, and revalidate after a short lifetime because the
// picture's visibility can change with the app's.
let pictured = (req: Request, page: Response, path: string) => {
  let headers = new Headers(page.headers)
  let [eid, sha] = path.slice(gallery.IMAGE.length).split('/')
  headers.set('cache-control', siteLifetime('app'))
  headers.set(
    TAGS,
    [SITE_TAG, ...sha == gallery.CARD ? [cardTag(eid)] : []].join(','),
  )
  return matches(req.headers.get('if-none-match'), headers.get('etag') ?? '')
    ? new Response(null, { status: 304, headers })
    : new Response(page.body, { status: page.status, headers })
}

// Validators include the deployment even when two releases render equal bytes.
// A static page as it leaves: its head's links swapped, and validated by the
// bytes it answers with.
export let worn = async (req: Request, page: Response, env: Host) => {
  let headers = new Headers(page.headers)
  headers.delete('content-length')
  // A HEAD has no bytes here to name; only a GET's etag means anything.
  headers.delete('etag')
  if (req.method == 'HEAD') return new Response(null, { headers })
  let { body, preload } = sheeted(await page.text(), env)
  if (preload) headers.append('link', preload)
  headers.set('etag', `W/"${await checksum(body)}"`)
  return matches(req.headers.get('if-none-match'), headers.get('etag') ?? '')
    ? new Response(null, { status: 304, headers })
    : new Response(body, { headers })
}

export let validated = (
  req: Request,
  page: Response,
  env: Pick<Env, 'CF_VERSION_METADATA'>,
  path: string,
) =>
  validateListing(
    req,
    page,
    PATHS.includes(path) ? env.CF_VERSION_METADATA?.id : undefined,
    isGuide(path) ? [] : undefined,
  )
